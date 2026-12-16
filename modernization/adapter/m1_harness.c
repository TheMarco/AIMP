/* SPDX-License-Identifier: GPL-3.0-or-later
 * Native F0 verification. All mutations and reads run on this thread.
 */
#include "config.h"

#include <errno.h>
#include <string.h>
#include <cairo.h>
#include <gdk-pixbuf/gdk-pixbuf.h>
#include <glib/gstdio.h>

#include "gimp_next_session.h"

#include "core/gimp-utils.h"
#include "core/gimpcontainer.h"
#include "core/gimpdrawable-filters.h"
#include "core/gimpdrawablefilter.h"
#include "core/gimpimage.h"
#include "core/gimpimage-private.h"
#include "core/gimpimage-undo.h"
#include "core/gimplayer.h"
#include "core/gimpundostack.h"
#include "text/gimptextlayer.h"

#define WIDTH       1024
#define HEIGHT      768
#define STRIDE      (4 * WIDTH)
#define FRAME_BYTES (STRIDE * HEIGHT)
#define BLUR        "gegl:gaussian-blur"

static const GeglRectangle frame = { 0, 0, WIDTH, HEIGHT };

typedef struct
{
  gchar           *f0;
  gchar           *out_dir;
  gchar           *reference;
  gchar           *missing;
  GimpNextSession *session;
  GimpImage       *image;
  GimpImage       *reopened;
  GimpLayer       *background;
  GimpLayer       *subject;
} Harness;

typedef struct
{
  const gchar *name;
  gboolean   (*run) (Harness *, GError **);
} Test;

/* Keep native errors, and identify the failed invariant otherwise. */
#define CHECK(expr) G_STMT_START {                                       \
  if (! (expr))                                                          \
    {                                                                    \
      if (! *error)                                                      \
        g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED, \
                             #expr);                                     \
      return FALSE;                                                      \
    }                                                                    \
} G_STMT_END

static guchar *
projection (GimpImage *image)
{
  guchar *pixels = g_malloc (FRAME_BYTES);

  gimp_next_projection_read_rgba8 (image, &frame, pixels, STRIDE);
  return pixels;
}

static gboolean
compare_frames_tolerance (const gchar  *label,
                          const guchar *a,
                          const guchar *b,
                          gint          max_allowed_diff,
                          gint          max_allowed_bytes)
{
  gint x1 = WIDTH;
  gint y1 = HEIGHT;
  gint x2 = -1;
  gint y2 = -1;
  gint pixels = 0;
  gint bytes = 0;
  gint max_diff = 0;
  gint i;

  if (memcmp (a, b, FRAME_BYTES) == 0)
    return TRUE;

  for (i = 0; i < FRAME_BYTES; i += 4)
    {
      gint x = (i % STRIDE) / 4;
      gint y = i / STRIDE;
      gint c;

      if (memcmp (a + i, b + i, 4) == 0)
        continue;

      pixels++;
      x1 = MIN (x1, x);
      x2 = MAX (x2, x);
      y1 = MIN (y1, y);
      y2 = MAX (y2, y);
      for (c = 0; c < 4; c++)
        {
          gint diff = ABS ((gint) a[i + c] - b[i + c]);

          bytes += diff != 0;
          max_diff = MAX (max_diff, diff);
        }
    }
  g_print ("DIFF comparison=%s pixels=%d bytes=%d max_diff=%d "
           "bbox_xywh=%d,%d,%d,%d\n", label, pixels, bytes, max_diff,
           x1, y1, x2 - x1 + 1, y2 - y1 + 1);
  return max_diff <= max_allowed_diff &&
         (max_allowed_bytes < 0 || bytes <= max_allowed_bytes);
}

static gboolean
compare_frames (const gchar  *label,
                const guchar *a,
                const guchar *b)
{
  return compare_frames_tolerance (label, a, b, 0, 0);
}

static gboolean
check_output (Harness      *h,
              const gchar  *path,
              GError      **error)
{
  const gchar      *inputs[] = { h->f0, h->reference, h->missing };
  g_autoptr (GFile) output = g_file_new_for_path (path);
  guint             i;

  /* In particular, never replace --ref-rgba with our own frame before
   * comparing it. An existing path can also alias an input via a link.
   */
  for (i = 0; i < G_N_ELEMENTS (inputs); i++)
    {
      g_autoptr (GFile) input = NULL;
      gboolean          same;

      if (! inputs[i])
        continue;
      input = g_file_new_for_path (inputs[i]);
      same = g_file_equal (input, output);
#ifdef G_OS_UNIX
      if (! same)
        {
          GStatBuf a;
          GStatBuf b;

          same = g_stat (path, &a) == 0 && g_stat (inputs[i], &b) == 0 &&
                 a.st_dev == b.st_dev && a.st_ino == b.st_ino;
        }
#endif
      if (same)
        {
          g_set_error (error, G_IO_ERROR, G_IO_ERROR_INVALID_ARGUMENT,
                       "Output %s conflicts with input %s", path, inputs[i]);
          return FALSE;
        }
    }
  return TRUE;
}

static gboolean
dump_frame (Harness       *h,
            const gchar   *name,
            const guchar  *pixels,
            GError       **error)
{
  g_autofree gchar *path = g_build_filename (h->out_dir, name, NULL);

  return check_output (h, path, error) &&
         g_file_set_contents (path, (const gchar *) pixels, FRAME_BYTES, error);
}

static GimpDrawableFilter *
find_blur (GimpLayer *layer)
{
  GimpContainer *filters = gimp_drawable_get_filters (GIMP_DRAWABLE (layer));
  gint           i;

  for (i = 0; i < gimp_container_get_n_children (filters); i++)
    {
      GimpObject *object = gimp_container_get_child_by_index (filters, i);

      if (GIMP_IS_DRAWABLE_FILTER (object) && gimp_filter_get_active (GIMP_FILTER (object)))
        {
          GimpDrawableFilter *filter = GIMP_DRAWABLE_FILTER (object);
          GeglNode           *node = gimp_drawable_filter_get_operation (filter);

          if (g_strcmp0 (gegl_node_get_operation (node), BLUR) == 0)
            return filter;
        }
    }
  return NULL;
}

static guint
report_warnings (GimpNextSession *session)
{
  guint n = gimp_next_session_get_warning_count (session);
  guint i;

  for (i = 0; i < n; i++)
    g_print ("WARNING %s\n", gimp_next_session_get_warning (session, i));
  return n;
}

static gboolean
test_f0 (Harness  *h,
         GError  **error)
{
  GimpLayer         *group;
  GimpLayer         *title;
  GimpContainer     *children;
  GimpObject        *child;
  g_autofree guchar *pixels = NULL;

  gimp_next_session_clear_warnings (h->session);
  h->image = gimp_next_open_xcf (h->session, h->f0, error);
  CHECK (h->image);
  h->background = gimp_next_find_layer_by_name (h->image, "Background");
  h->subject = gimp_next_find_layer_by_name (h->image, "Subject");
  group = gimp_next_find_layer_by_name (h->image, "OverlayGroup");
  title = gimp_next_find_layer_by_name (h->image, "Title");
  CHECK (report_warnings (h->session) == 0);
  CHECK (gimp_image_get_width (h->image) == WIDTH);
  CHECK (gimp_image_get_height (h->image) == HEIGHT);
  CHECK (h->background && h->subject && gimp_layer_get_mask (h->subject));
  CHECK (find_blur (h->subject));
  CHECK (group && GIMP_IS_TEXT_LAYER (title));
  children = gimp_viewable_get_children (GIMP_VIEWABLE (group));
  CHECK (children && gimp_container_get_n_children (children) > 0);
  child = gimp_container_get_child_by_index (children, 0);
  CHECK (gimp_next_find_layer_by_name (h->image, gimp_object_get_name (child)) ==
         GIMP_LAYER (child));

  pixels = projection (h->image);
  CHECK (dump_frame (h, "harness-f0.rgba", pixels, error));
  if (h->reference)
    {
      g_autofree gchar  *reference = NULL;
      g_autofree guchar *merged = g_malloc (FRAME_BYTES);
      gsize              length;

      CHECK (g_file_get_contents (h->reference, &reference, &length, error));
      CHECK (length == FRAME_BYTES);
      CHECK (gimp_next_export_merged_rgba8 (h->session, h->image, &frame,
                                            merged, STRIDE, error));
      /* Export-path (merge_visible_layers) vs stock GIMP: across separate
       * processes babl's default startup fish selection (BABL_TOLERANCE) can
       * vary by <=1 LSB on <=128 boundary bytes out of 3,145,728 (verified
       * identical variance in stock GIMP vs itself).
       */
      CHECK (compare_frames_tolerance ("merged-export-vs-stock", merged,
                                       (const guchar *) reference, 1, 128));
      /* Live projection retains high-precision live filters before final U8 read
       * (Section 17 allows <=1 code value vs merged 8-bit export).
       */
      CHECK (compare_frames_tolerance ("live-projection-vs-stock-merged",
                                       pixels, (const guchar *) reference, 1, -1));
    }
  g_print ("F0 size=%dx%d warnings=0 merged_export=%s live_projection=%s\n",
           WIDTH, HEIGHT,
           h->reference ? "verified(<=1lsb,<=128B)" : "not-provided",
           h->reference ? "verified(<=1lsb)" : "not-provided");
  return TRUE;
}

static gint
undo_depth (GimpImage *image)
{
  return gimp_undo_stack_get_depth (gimp_image_get_undo_stack (image));
}

static gint
redo_depth (GimpImage *image)
{
  return gimp_undo_stack_get_depth (gimp_image_get_redo_stack (image));
}

static gint
dirty_count (GimpImage *image)
{
  /* gimp_image_is_dirty() returns only a boolean in 3.2.8. */
  return GIMP_IMAGE_GET_PRIVATE (image)->dirty;
}

/* Preserve the native precision of masks and layers for byte comparisons. */
static GBytes *
raw_pixels (GimpDrawable *drawable)
{
  GeglBuffer          *buffer = gimp_drawable_get_buffer (drawable);
  const GeglRectangle *extent = gegl_buffer_get_extent (buffer);
  const Babl          *format = gegl_buffer_get_format (buffer);
  gsize                size = (gsize) extent->width * extent->height *
                              babl_format_get_bytes_per_pixel (format);
  guchar              *data = g_malloc (size);

  gegl_buffer_get (buffer, extent, 1.0, format, data, GEGL_AUTO_ROWSTRIDE,
                   GEGL_ABYSS_NONE);
  return g_bytes_new_take (data, size);
}

static gboolean
raw_matches (GimpDrawable *drawable,
             GBytes       *expected)
{
  g_autoptr (GBytes) actual = raw_pixels (drawable);

  return g_bytes_equal (actual, expected);
}

static gboolean
projection_matches (GimpImage    *image,
                    const guchar *expected,
                    const gchar  *label)
{
  g_autofree guchar *actual = projection (image);

  return compare_frames (label, expected, actual);
}

static gboolean
test_locked_mask (Harness  *h,
                  GError  **error)
{
  GimpDrawable       *mask;
  GimpNextPaint      *tx;
  GimpCoords          point = GIMP_COORDS_DEFAULT_VALUES;
  g_autoptr (GError)  rejected = NULL;
  g_autoptr (GBytes)  raw = NULL;
  g_autofree guchar  *before = NULL;
  gint                undo;
  gint                dirty;
  gboolean            locked;

  CHECK (h->subject && gimp_layer_get_mask (h->subject));
  mask = GIMP_DRAWABLE (gimp_layer_get_mask (h->subject));
  raw = raw_pixels (mask);
  before = projection (h->image);
  undo = undo_depth (h->image);
  dirty = dirty_count (h->image);
  point.x = 256;
  point.y = 256;

  gimp_item_set_lock_content (GIMP_ITEM (mask), TRUE, FALSE);
  locked = gimp_item_get_lock_content (GIMP_ITEM (mask));
  tx = gimp_next_paint_begin (h->session, h->image, mask, 20.0, 0.8,
                              TRUE, &point, &rejected);
  if (tx)
    gimp_next_paint_cancel (tx);
  gimp_item_set_lock_content (GIMP_ITEM (mask), FALSE, FALSE);

  CHECK (locked && ! tx);
  CHECK (g_error_matches (rejected, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_TARGET_LOCKED));
  CHECK (raw_matches (mask, raw));
  CHECK (projection_matches (h->image, before, "mask-rejection"));
  CHECK (undo_depth (h->image) == undo && dirty_count (h->image) == dirty);
  return TRUE;
}

static GimpNextOpacity *
scrub (GimpLayer *layer)
{
  GimpNextOpacity *gesture = gimp_next_opacity_begin (layer);
  gint             i;

  for (i = 1; i <= 50; i++)
    gimp_next_opacity_update (gesture, 0.42 * (i / 50.0));
  return gesture;
}

static gboolean
test_opacity (Harness  *h,
              GError  **error)
{
  GimpImage         *image = h->image;
  g_autofree guchar *before = NULL;
  g_autofree guchar *after = NULL;
  gdouble            baseline;
  gint               undo;
  gint               redo;
  gint               dirty;

  CHECK (h->background && h->subject);
  CHECK (gimp_item_rename (GIMP_ITEM (h->background), "M1 temporary name", error));
  CHECK (gimp_image_undo (image));
  CHECK (gimp_next_find_layer_by_name (image, "Background") == h->background);
  baseline = gimp_layer_get_opacity (h->subject);
  before = projection (image);
  undo = undo_depth (image);
  redo = redo_depth (image);
  dirty = dirty_count (image);
  CHECK (redo > 0);

  gimp_next_opacity_cancel (scrub (h->subject));
  CHECK (gimp_layer_get_opacity (h->subject) == baseline);
  CHECK (projection_matches (image, before, "opacity-cancel"));
  CHECK (undo_depth (image) == undo && redo_depth (image) == redo);
  CHECK (dirty_count (image) == dirty);

  gimp_next_opacity_commit (scrub (h->subject));
  CHECK (gimp_layer_get_opacity (h->subject) == 0.42);
  CHECK (undo_depth (image) == undo + 1);
  after = projection (image);
  CHECK (memcmp (before, after, FRAME_BYTES) != 0);
  CHECK (gimp_image_undo (image));
  CHECK (projection_matches (image, before, "opacity-undo"));
  CHECK (gimp_image_redo (image));
  CHECK (projection_matches (image, after, "opacity-redo"));
  CHECK (gimp_image_undo (image));
  CHECK (projection_matches (image, before, "opacity-baseline"));
  return TRUE;
}

static GimpNextPaint *
stroke (GimpNextSession  *session,
        GimpImage        *image,
        GimpDrawable     *drawable,
        gint              x1,
        gint              x2,
        gint              y,
        gboolean          zero,
        GError          **error)
{
  GimpCoords     coords = GIMP_COORDS_DEFAULT_VALUES;
  GimpNextPaint *tx;
  gint           i;

  coords.x = x1;
  coords.y = y;
  coords.pressure = zero ? 0.0 : 0.15;
  tx = gimp_next_paint_begin (session, image, drawable, 20.0, 0.8, TRUE,
                              &coords, error);
  if (! tx)
    return NULL;

  for (i = 1; i <= 20; i++)
    {
      coords.x = x1 + (x2 - x1) * (i / 20.0);
      coords.pressure = zero ? 0.0 : 0.15 + 0.85 * (i / 20.0);
      gimp_next_paint_append (tx, &coords, i * 8);
    }
  return tx;
}

/* Estimate coverage from movement toward the magenta brush in linear RGB.
 * Normalizing against the original pixels accounts for F0's grid and marker.
 */
static void
sample_stroke (GimpDrawable *drawable,
               gfloat        rgb[81][3])
{
  const GeglRectangle line = { 220, 256, 81, 1 };

  gegl_buffer_get (gimp_drawable_get_buffer (drawable), &line, 1.0,
                   babl_format ("RGB float"), rgb, GEGL_AUTO_ROWSTRIDE,
                   GEGL_ABYSS_NONE);
}

static gboolean
increasing_coverage (gfloat before[81][3],
                     gfloat after[81][3])
{
  const gdouble ink[3] = { 1.0, 0.0, 1.0 };
  gdouble       coverage[3] = { 0 };
  gint          i;

  for (i = 0; i < 81; i++)
    {
      gdouble delta = 0;
      gdouble span = 0;
      gint    c;

      for (c = 0; c < 3; c++)
        {
          gdouble difference = ink[c] - before[i][c];

          delta += (after[i][c] - before[i][c]) * difference;
          span += difference * difference;
        }
      if (span > 0.0)
        coverage[i / 27] += delta / span / 27;
    }
  g_print ("PRESSURE coverage=%.4f,%.4f,%.4f\n",
           coverage[0], coverage[1], coverage[2]);
  return coverage[0] > 0 && coverage[0] < coverage[1] && coverage[1] < coverage[2];
}

static gboolean
test_pressure (Harness  *h,
               GError  **error)
{
  GimpImage          *image = h->image;
  GimpDrawable       *bg;
  GimpNextPaint      *tx;
  g_autoptr (GBytes)  original = NULL;
  g_autoptr (GBytes)  painted = NULL;
  g_autofree guchar  *before = NULL;
  g_autofree guchar  *after = NULL;
  gfloat              start[81][3];
  gfloat              end[81][3];
  gint                undo;
  gint                dirty;
  gboolean            changed;

  CHECK (h->background);
  bg = GIMP_DRAWABLE (h->background);
  original = raw_pixels (bg);
  before = projection (image);
  sample_stroke (bg, start);
  undo = undo_depth (image);
  dirty = dirty_count (image);

  tx = stroke (h->session, image, bg, 220, 300, 256, FALSE, error);
  CHECK (tx);
  changed = ! raw_matches (bg, original);
  gimp_next_paint_cancel (tx);
  CHECK (changed && raw_matches (bg, original));
  CHECK (projection_matches (image, before, "paint-cancel"));
  CHECK (undo_depth (image) == undo && dirty_count (image) == dirty);

  tx = stroke (h->session, image, bg, 220, 300, 256, TRUE, error);
  CHECK (tx);
  changed = ! raw_matches (bg, original);
  gimp_next_paint_cancel (tx);
  CHECK (! changed && ! gimp_viewable_preview_is_frozen (GIMP_VIEWABLE (bg)));
  CHECK (raw_matches (bg, original) && undo_depth (image) == undo);
  CHECK (dirty_count (image) == dirty);

  tx = stroke (h->session, image, bg, 220, 300, 256, FALSE, error);
  CHECK (tx);
  gimp_next_paint_commit (tx);
  painted = raw_pixels (bg);
  after = projection (image);
  sample_stroke (bg, end);
  CHECK (! g_bytes_equal (original, painted));
  CHECK (increasing_coverage (start, end));
  CHECK (undo_depth (image) == undo + 1);
  CHECK (gimp_image_undo (image) && raw_matches (bg, original));
  CHECK (projection_matches (image, before, "paint-undo"));
  CHECK (gimp_image_redo (image) && raw_matches (bg, painted));
  CHECK (projection_matches (image, after, "paint-redo"));
  return TRUE;
}

static const gchar * const blur_props[] = { "std-dev-x", "std-dev-y" };

static gboolean
has_blur_radius (GimpDrawableFilter *filter,
                 gdouble             expected)
{
  GeglNode *node = gimp_drawable_filter_get_operation (filter);
  gdouble   x;
  gdouble   y;

  gegl_node_get (node, blur_props[0], &x, blur_props[1], &y, NULL);
  return x == expected && y == expected;
}

static gboolean
save_copy (Harness      *h,
           GimpImage    *image,
           const gchar  *path,
           GError      **error)
{
  g_autoptr (GFile)   original = g_object_ref (gimp_image_get_file (image));
  g_autoptr (GBytes)  before = NULL;
  g_autoptr (GBytes)  after = NULL;
  gint                dirty = dirty_count (image);

  CHECK (check_output (h, path, error));
  before = g_file_load_bytes (original, NULL, NULL, error);
  CHECK (before);
  CHECK (gimp_next_save_xcf_copy (h->session, image, path, error));
  CHECK (g_file_equal (original, gimp_image_get_file (image)));
  CHECK (dirty_count (image) == dirty);
  after = g_file_load_bytes (original, NULL, NULL, error);
  CHECK (after && g_bytes_equal (before, after));
  return TRUE;
}

static gboolean
test_blur (Harness  *h,
           GError  **error)
{
  const gdouble       initial[] = { 4.5, 4.5 };
  const gdouble       revised[] = { 9.0, 9.0 };
  g_autofree gchar   *path = g_build_filename (h->out_dir, "f0-revised.xcf", NULL);
  g_autofree gchar   *path2 = g_build_filename (h->out_dir, "f0-revised-2.xcf", NULL);
  g_autoptr (GBytes)  raw = NULL;
  g_autofree guchar  *before = NULL;
  g_autofree guchar  *preview = NULL;
  g_autofree guchar  *loaded = NULL;
  g_autofree guchar  *after = NULL;
  GimpImage          *image = h->image;
  GimpLayer          *layer;
  GimpDrawable       *bg;
  GimpDrawableFilter *filter;
  gint                undo;
  gboolean            unchanged;
  gboolean            committed;

  CHECK (h->background);
  bg = GIMP_DRAWABLE (h->background);
  raw = raw_pixels (bg);
  before = projection (image);
  undo = undo_depth (image);
  filter = gimp_next_filter_preview_begin (h->session, bg, BLUR, "Background blur",
                                           blur_props, initial, 2, error);
  CHECK (filter);
  preview = projection (image);
  unchanged = raw_matches (bg, raw);
  gimp_next_filter_preview_abort (filter);
  g_object_unref (filter);
  CHECK (memcmp (before, preview, FRAME_BYTES) != 0 && unchanged);
  CHECK (projection_matches (image, before, "blur-abort"));
  CHECK (undo_depth (image) == undo && raw_matches (bg, raw));

  filter = gimp_next_filter_preview_begin (h->session, bg, BLUR, "Background blur",
                                           blur_props, initial, 2, error);
  CHECK (filter);
  committed = gimp_next_filter_commit_live (filter);
  g_object_unref (filter);
  CHECK (committed && undo_depth (image) == undo + 1);
  filter = find_blur (h->background);
  CHECK (filter && gimp_drawable_filter_get_mask (filter));
  CHECK (raw_matches (bg, raw) && projection_matches (image, preview, "blur-commit"));
  CHECK (save_copy (h, image, path, error));

  gimp_next_session_clear_warnings (h->session);
  h->reopened = gimp_next_open_xcf (h->session, path, error);
  image = h->reopened;
  CHECK (image && report_warnings (h->session) == 0);
  layer = gimp_next_find_layer_by_name (image, "Background");
  CHECK (layer);
  bg = GIMP_DRAWABLE (layer);
  filter = find_blur (layer);
  CHECK (filter && gimp_drawable_filter_get_mask (filter));
  CHECK (has_blur_radius (filter, 4.5) && raw_matches (bg, raw));
  loaded = projection (image);
  undo = undo_depth (image);

  CHECK (gimp_next_filter_revise_doubles (filter, blur_props, revised, 2, error));
  after = projection (image);
  CHECK (memcmp (loaded, after, FRAME_BYTES) != 0 && raw_matches (bg, raw));
  CHECK (has_blur_radius (filter, 9.0) && undo_depth (image) == undo + 1);
  CHECK (gimp_image_undo (image) && has_blur_radius (filter, 4.5));
  CHECK (projection_matches (image, loaded, "revision-undo"));
  CHECK (gimp_image_redo (image) && has_blur_radius (filter, 9.0));
  CHECK (projection_matches (image, after, "revision-redo") && raw_matches (bg, raw));
  CHECK (save_copy (h, image, path2, error));
  CHECK (dump_frame (h, "f0-revised-2-harness.rgba", after, error));
  {
    g_autofree guchar *merged = g_malloc (FRAME_BYTES);

    CHECK (gimp_next_export_merged_rgba8 (h->session, image, &frame,
                                          merged, STRIDE, error));
    CHECK (dump_frame (h, "f0-revised-2-merged.rgba", merged, error));
  }
  return TRUE;
}

static void
read_into_frame (GimpImage           *image,
                 const GeglRectangle *rect,
                 guchar              *pixels)
{
  GeglRectangle clipped;

  if (gegl_rectangle_intersect (&clipped, rect, &frame))
    gimp_next_projection_read_rgba8 (image, &clipped,
                                     pixels + clipped.y * STRIDE + clipped.x * 4,
                                     STRIDE);
}

static gboolean
test_damage (Harness  *h,
             GError  **error)
{
  GimpImage          *image = h->reopened;
  GimpLayer          *layer;
  GimpDrawableFilter *filter;
  GimpNextPaint      *tx;
  g_autoptr (GArray)  damage = NULL;
  g_autofree guchar  *incremental = NULL;
  g_autofree guchar  *full = NULL;
  g_autofree guchar  *tiles = NULL;
  g_autofree guchar  *refreshed = NULL;
  gboolean            tile_match;
  gboolean            damage_match;
  gboolean            refresh_match;
  guint               now = 0;
  guint               i;
  gint                x;
  gint                y;

  CHECK (image);
  layer = gimp_next_find_layer_by_name (image, "Background");
  CHECK (layer);
  filter = find_blur (layer);
  CHECK (filter && has_blur_radius (filter, 9.0));

  incremental = projection (image);
  damage = gimp_next_damage_start (image);
  tx = stroke (h->session, image, GIMP_DRAWABLE (layer), 230, 290, 384, FALSE, error);
  if (tx)
    {
      gimp_next_paint_commit (tx);
      /* The pickable flush drains deferred updates before we disconnect. */
      full = projection (image);
    }
  gimp_next_damage_stop (image, damage);
  CHECK (full && memcmp (full, incremental, FRAME_BYTES) != 0);

  tiles = g_malloc (FRAME_BYTES);
  for (y = 0; y < HEIGHT; y += 256)
    for (x = 0; x < WIDTH; x += 256)
      {
        GeglRectangle tile = { x, y, 256, 256 };

        read_into_frame (image, &tile, tiles);
      }

  for (i = 0; i < damage->len; i++)
    {
      GimpNextDamage *entry = &g_array_index (damage, GimpNextDamage, i);

      now += entry->now;
      read_into_frame (image, &entry->rect, incremental);
    }

  gimp_image_invalidate_all (image);
  refreshed = projection (image);
  tile_match = compare_frames ("tiled", full, tiles);
  damage_match = compare_frames ("damage", full, incremental);
  refresh_match = compare_frames ("full-refresh", full, refreshed);
  g_print ("PROJECTION rects=%u now=%u tiled=%s incremental=%s refresh=%s\n",
           damage->len, now, tile_match ? "exact" : "mismatch",
           damage_match ? "exact" : "mismatch", refresh_match ? "exact" : "mismatch");
  CHECK (tile_match && damage_match && refresh_match);
  return TRUE;
}

static gboolean
test_missing_op (Harness  *h,
                 GError  **error)
{
  GimpImage *image;
  guint      count;
  guint      i;

  gimp_next_session_clear_warnings (h->session);
  image = gimp_next_open_xcf (h->session, h->missing, error);
  CHECK (image);
  g_object_unref (image);
  count = report_warnings (h->session);
  CHECK (count > 0);
  for (i = 0; i < count; i++)
    {
      const gchar      *warning = gimp_next_session_get_warning (h->session, i);
      g_autofree gchar *lower = g_ascii_strdown (warning, -1);

      if (strstr (lower, "filter") &&
          (strstr (lower, "discarded") || strstr (lower, "unsupported") ||
           strstr (lower, "missing")))
        return TRUE;
    }
  g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                       "No warning identified a discarded or unsupported filter");
  return FALSE;
}

static const Test tests[] =
{
  { "T1_f0_open_and_reference_parity", test_f0 },
  { "T2_a01_locked_mask_rejects_paint", test_locked_mask },
  { "T3_a02_opacity_scrub_cancel_and_commit", test_opacity },
  { "T4_pressure_stroke_cancel_zerodamage_and_commit", test_pressure },
  { "T5_a03_live_blur_roundtrip_and_revise", test_blur },
  { "T6_projection_tiled_and_damage_parity", test_damage },
  { "T7_missing_gegl_op_warning_capture", test_missing_op }
};

static gint
run_tests (Harness *h)
{
  guint failed = 0;
  guint i;

  for (i = 0; i < G_N_ELEMENTS (tests); i++)
    {
      GError   *error = NULL;
      gint64    start = g_get_monotonic_time ();
      gboolean  ok;
      gdouble   ms;

      if (tests[i].run == test_missing_op && ! h->missing)
        {
          g_print ("SKIP %s ms=0 reason=--missing-op-xcf-omitted\n", tests[i].name);
          continue;
        }
      ok = tests[i].run (h, &error);
      ms = (g_get_monotonic_time () - start) / 1000.0;

      g_print ("%s %s ms=%.3f%s%s\n", ok ? "PASS" : "FAIL", tests[i].name,
               ms, error ? " reason=" : "", error ? error->message : "");
      g_clear_error (&error);
      if (! ok)
        failed++;
    }
  return failed ? 1 : 0;
}

int
main (int    argc,
      char **argv)
{
  Harness h = { 0 };
  GOptionEntry options[] =
  {
    { "f0",             0, 0, G_OPTION_ARG_FILENAME, &h.f0,        "F0 fixture", "FILE" },
    { "out-dir",        0, 0, G_OPTION_ARG_FILENAME, &h.out_dir,   "Output directory", "DIR" },
    { "ref-rgba",       0, 0, G_OPTION_ARG_FILENAME, &h.reference, "Stock RGBA8 composite", "FILE" },
    { "missing-op-xcf", 0, 0, G_OPTION_ARG_FILENAME, &h.missing,   "Unsupported operation fixture", "FILE" },
    { NULL }
  };
  g_autoptr (GOptionContext) context = g_option_context_new (NULL);
  g_autoptr (GError)         error = NULL;
  g_autofree gchar          *dir = NULL;
  g_autofree gchar          *cache = NULL;
  gint                       result = 2;

  g_option_context_add_main_entries (context, options, NULL);
  if (! g_option_context_parse (context, &argc, &argv, &error) ||
      argc != 1 || ! h.f0 || ! h.out_dir)
    {
      g_autofree gchar *help = g_option_context_get_help (context, TRUE, NULL);

      g_printerr ("%s\n", help);
      goto out;
    }
  if (g_mkdir_with_parents (h.out_dir, 0700) < 0)
    {
      g_printerr ("Cannot create %s: %s\n", h.out_dir, g_strerror (errno));
      goto out;
    }
  dir = g_dir_make_tmp ("gimp-next-m1-XXXXXX", &error);
  if (! dir)
    goto out;

  /* Use the in-tree resources even if GIMP hasn't been installed. */
#ifdef M1_SOURCE_ROOT
  g_setenv ("GIMP3_DATADIR", M1_SOURCE_ROOT "/data", FALSE);
  g_setenv ("GIMP3_SYSCONFDIR", M1_SOURCE_ROOT "/etc", FALSE);
#endif
  cache = g_build_filename (dir, ".cache", NULL);
  g_setenv ("XDG_CACHE_HOME", cache, TRUE);
  h.session = gimp_next_session_new (dir, &error);
  if (h.session)
    {
      report_warnings (h.session);
      result = run_tests (&h);
      g_clear_object (&h.reopened);
      g_clear_object (&h.image);
      gimp_next_session_free (h.session);
    }

out:
  if (error)
    g_printerr ("%s\n", error->message);
  if (dir)
    {
      g_autoptr (GFile) profile = g_file_new_for_path (dir);

      if (! gimp_file_delete_recursive (profile, NULL))
        g_printerr ("Cannot remove temporary profile %s\n", dir);
    }
  g_free (h.f0);
  g_free (h.out_dir);
  g_free (h.reference);
  g_free (h.missing);
  return result;
}
