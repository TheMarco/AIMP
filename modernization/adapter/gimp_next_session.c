/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "config.h"

#include <errno.h>
#include <math.h>
#include <string.h>
#include <cairo.h>
#include <gdk-pixbuf/gdk-pixbuf.h>

#include "gimp_next_session.h"

#include "core/gimp.h"
#include "core/gimp-data-factories.h"
#include "core/gimpbrush-header.h"
#include "core/gimpbrushgenerated.h"
#include "core/gimpcontainer.h"
#include "core/gimpcontext.h"
#include "core/gimpdrawable-filters.h"
#include "core/gimpdrawablefilter.h"
#include "core/gimpdynamics.h"
#include "core/gimpimage.h"
#include "core/gimpimage-duplicate.h"
#include "core/gimpimage-merge.h"
#include "core/gimpimage-undo.h"
#include "core/gimpimage-undo-push.h"
#include "core/gimplayer.h"
#include "core/gimppaintinfo.h"
#include "core/gimppickable.h"
#include "file/file-open.h"
#include "file/file-save.h"
#include "gegl/gimp-gegl.h"
#include "gegl/gimp-gegl-utils.h"
#include "paint/gimppaintbrush.h"
#include "paint/gimppaintoptions.h"
#include "pdb/gimppdb.h"
#include "plug-in/gimppluginprocedure.h"
#include "gimp-log.h"

struct _GimpNextSession
{
  Gimp      *gimp;
  GPtrArray *warnings;
  gchar     *previous_dir;
  gboolean   isolated;
};

struct _GimpNextOpacity
{
  GimpLayer *layer;
  gdouble    baseline;
};

struct _GimpNextPaint
{
  GimpPaintCore    *core;
  GimpPaintOptions *options;
  GList            *drawables;
  guint32           time;
};

G_DEFINE_QUARK (gimp-next-error-quark, gimp_next_error)

static void
ignore_status (const gchar *text1,
               const gchar *text2,
               gdouble      percentage)
{
}

static void
capture_message (Gimp                *gimp,
                 GObject             *handler,
                 GimpMessageSeverity  severity,
                 const gchar         *domain,
                 const gchar         *message)
{
  GimpNextSession *session = g_object_get_data (G_OBJECT (gimp), "next-session");

  if (severity != GIMP_MESSAGE_INFO)
    g_ptr_array_add (session->warnings, g_strdup (message));
}

GimpNextSession *
gimp_next_session_new (const gchar  *temp_gimpdir,
                       GError      **error)
{
  GimpNextSession *session;
  Gimp            *gimp;
  GError          *warning = NULL;

  session = g_new0 (GimpNextSession, 1);
  if (temp_gimpdir)
    {
      gchar *path = g_canonicalize_filename (temp_gimpdir, NULL);

      session->previous_dir = g_strdup (g_getenv ("GIMP3_DIRECTORY"));
      if (g_mkdir_with_parents (path, 0700) < 0 ||
          ! g_setenv ("GIMP3_DIRECTORY", path, TRUE))
        {
          g_set_error (error, G_FILE_ERROR, g_file_error_from_errno (errno),
                       "Cannot isolate GIMP in %s: %s", path, g_strerror (errno));
          g_free (path);
          g_free (session->previous_dir);
          g_free (session);
          return NULL;
        }
      g_free (path);
      session->isolated = TRUE;
    }

  gimp_log_init ();
  g_object_set (gegl_config (), "use-opencl", FALSE,
                "application-license", "GPL3", NULL);
  gegl_init (NULL, NULL);

  /* Skip external brushes etc., but load fonts for the XCF text layer.
   * console_messages must be FALSE for gimp_show_message() to call us.
   */
  gimp = gimp_new ("GIMP-next", NULL, NULL, FALSE, TRUE, FALSE, TRUE,
                   FALSE, TRUE, FALSE, FALSE, FALSE,
                   GIMP_STACK_TRACE_NEVER, GIMP_PDB_COMPAT_OFF);
  session->gimp = gimp;
  session->warnings = g_ptr_array_new_with_free_func (g_free);
  g_object_set_data (G_OBJECT (gimp), "next-session", session);
  gimp->gui.show_message = capture_message;

  gimp_load_config (gimp, NULL, NULL);
  g_object_set (gimp->config, "use-opencl", FALSE, NULL);
  gimp_gegl_init (gimp);
  gimp_initialize (gimp, ignore_status);
  gimp_restore (gimp, ignore_status, &warning);
  if (warning)
    {
      g_ptr_array_add (session->warnings, g_strdup (warning->message));
      g_error_free (warning);
    }
  if (! gimp_data_factories_wait (gimp))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                           "GIMP data factories did not finish loading");
      gimp_next_session_free (session);
      return NULL;
    }

  return session;
}

void
gimp_next_session_free (GimpNextSession *session)
{
  gimp_exit (session->gimp, TRUE);
  gimp_gegl_exit (session->gimp);
  g_object_unref (session->gimp);
  gegl_exit ();
  g_ptr_array_unref (session->warnings);

  if (session->isolated)
    {
      if (session->previous_dir)
        g_setenv ("GIMP3_DIRECTORY", session->previous_dir, TRUE);
      else
        g_unsetenv ("GIMP3_DIRECTORY");
      g_free (session->previous_dir);
    }
  g_free (session);
}

void
gimp_next_session_clear_warnings (GimpNextSession *session)
{
  g_ptr_array_set_size (session->warnings, 0);
}

guint
gimp_next_session_get_warning_count (GimpNextSession *session)
{
  return session->warnings->len;
}

const gchar *
gimp_next_session_get_warning (GimpNextSession *session,
                               guint            index)
{
  if (index >= session->warnings->len)
    return NULL;
  return g_ptr_array_index (session->warnings, index);
}

static GimpPlugInProcedure *
xcf_procedure (Gimp         *gimp,
               const gchar  *name,
               GError      **error)
{
  GimpProcedure *proc = gimp_pdb_lookup_procedure (gimp->pdb, name);

  if (! GIMP_IS_PLUG_IN_PROCEDURE (proc))
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                   "Missing XCF procedure: %s", name);
      return NULL;
    }
  return GIMP_PLUG_IN_PROCEDURE (proc);
}

GimpImage *
gimp_next_open_xcf (GimpNextSession  *session,
                    const gchar      *path,
                    GError          **error)
{
  Gimp                 *gimp = session->gimp;
  GimpPlugInProcedure  *proc = xcf_procedure (gimp, "gimp-xcf-load", error);
  GimpPDBStatusType     status;
  GFile                *file;
  GimpImage            *image;

  if (! proc)
    return NULL;

  file = g_file_new_for_path (path);
  image = file_open_image (gimp, gimp_get_user_context (gimp), NULL, file,
                           0, 0, FALSE, FALSE, proc, GIMP_RUN_NONINTERACTIVE,
                           NULL, &status, NULL, error);
  g_object_unref (file);
  if (! image && error && ! *error)
    g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                 "Opening %s failed (status %d)", path, status);
  return image;
}

gboolean
gimp_next_save_xcf_copy (GimpNextSession  *session,
                         GimpImage        *image,
                         const gchar      *dest_path,
                         GError          **error)
{
  GimpPlugInProcedure *proc = xcf_procedure (session->gimp, "gimp-xcf-save", error);
  GimpPDBStatusType    status;
  GFile               *file;

  if (! proc)
    return FALSE;

  file = g_file_new_for_path (dest_path);
  if (gimp_image_get_file (image) && g_file_equal (file, gimp_image_get_file (image)))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Save Copy requires a different destination");
      g_object_unref (file);
      return FALSE;
    }
  status = file_save (session->gimp, image, NULL, file, proc,
                      GIMP_RUN_NONINTERACTIVE, FALSE, FALSE, FALSE, error);
  g_object_unref (file);
  if (status != GIMP_PDB_SUCCESS && error && ! *error)
    g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                 "Saving %s failed (status %d)", dest_path, status);
  return status == GIMP_PDB_SUCCESS;
}

GimpLayer *
gimp_next_find_layer_by_name (GimpImage   *image,
                              const gchar *name)
{
  /* GimpItemTree indexes all descendants recursively when adding a group. */
  return gimp_image_get_layer_by_name (image, name);
}

GimpNextOpacity *
gimp_next_opacity_begin (GimpLayer *layer)
{
  GimpNextOpacity *gesture = g_new (GimpNextOpacity, 1);

  gesture->layer = g_object_ref (layer);
  gesture->baseline = gimp_layer_get_opacity (layer);
  return gesture;
}

void
gimp_next_opacity_update (GimpNextOpacity *gesture,
                          gdouble          opacity)
{
  gimp_layer_set_opacity (gesture->layer, opacity, FALSE);
  gimp_image_flush (gimp_item_get_image (GIMP_ITEM (gesture->layer)));
}

static void
opacity_end (GimpNextOpacity *gesture,
             gboolean         commit)
{
  GimpLayer *layer = gesture->layer;
  gdouble    final = gimp_layer_get_opacity (layer);

  gimp_layer_set_opacity (layer, gesture->baseline, FALSE);
  if (commit && final != gesture->baseline)
    gimp_layer_set_opacity (layer, final, TRUE);
  gimp_image_flush (gimp_item_get_image (GIMP_ITEM (layer)));
  g_object_unref (layer);
  g_free (gesture);
}

void
gimp_next_opacity_cancel (GimpNextOpacity *gesture)
{
  opacity_end (gesture, FALSE);
}

void
gimp_next_opacity_commit (GimpNextOpacity *gesture)
{
  opacity_end (gesture, TRUE);
}

static void
paint_free (GimpNextPaint *tx)
{
  g_object_unref (tx->core);
  g_object_unref (tx->options);
  g_list_free_full (tx->drawables, g_object_unref);
  g_free (tx);
}

GimpNextPaint *
gimp_next_paint_begin (GimpNextSession   *session,
                       GimpImage         *image,
                       GimpDrawable      *drawable,
                       gdouble            brush_size,
                       gdouble            hardness,
                       gboolean           pressure_to_opacity,
                       const GimpCoords  *first_coords,
                       GError           **error)
{
  return gimp_next_paint_begin_with_color (session, image, drawable,
                                           brush_size, hardness, pressure_to_opacity,
                                           "#ff00ff", first_coords, error);
}

GimpNextPaint *
gimp_next_paint_begin_with_color (GimpNextSession   *session,
                                  GimpImage         *image,
                                  GimpDrawable      *drawable,
                                  gdouble            brush_size,
                                  gdouble            hardness,
                                  gboolean           pressure_to_opacity,
                                  const gchar       *color_hex,
                                  const GimpCoords  *first_coords,
                                  GError           **error)
{
  GimpNextPaint *tx;
  GimpPaintInfo *info;
  GimpContext   *context;
  GimpData      *brush;
  GimpDynamics  *dynamics;
  GeglColor     *color;

  /* GimpLayerMask's virtual check delegates to its owner. Also honor a
   * lock set directly on the mask, before allocating any stroke state.
   */
  if (gimp_item_is_content_locked (GIMP_ITEM (drawable), NULL) ||
      gimp_item_get_lock_content (GIMP_ITEM (drawable)))
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_TARGET_LOCKED,
                   "Content locked: %s", gimp_object_get_name (drawable));
      return NULL;
    }

  if (! gimp_item_is_attached (GIMP_ITEM (drawable)) ||
      gimp_item_get_image (GIMP_ITEM (drawable)) != image ||
      image->gimp != session->gimp || ! first_coords ||
      ! (brush_size >= 1.0 && brush_size <= GIMP_BRUSH_MAX_SIZE) ||
      ! (hardness >= 0.0 && hardness <= 1.0))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Invalid paint target, coordinates or brush geometry");
      return NULL;
    }

  if (! color_hex || color_hex[0] != '#' || strlen (color_hex) != 7 ||
      strspn (color_hex + 1, "0123456789abcdefABCDEF") != 6)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Expected a #RRGGBB brush color");
      return NULL;
    }

  info = GIMP_PAINT_INFO (gimp_container_get_child_by_name (session->gimp->paint_info_list,
                                                            "gimp-paintbrush"));
  if (! info)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                           "Paintbrush is not registered");
      return NULL;
    }

  tx = g_new0 (GimpNextPaint, 1);
  tx->drawables = g_list_prepend (NULL, g_object_ref (drawable));
  tx->core = g_object_new (GIMP_TYPE_PAINTBRUSH, "undo-desc", "Pressure stroke", NULL);
  tx->options = gimp_paint_options_new (info);
  context = GIMP_CONTEXT (tx->options);

  brush = gimp_brush_generated_new ("M1 circle", GIMP_BRUSH_GENERATED_CIRCLE,
                                    MIN (brush_size / 2, GIMP_BRUSH_GENERATED_MAX_RADIUS),
                                    2, hardness, 1.0, 0.0);
  dynamics = GIMP_DYNAMICS (gimp_dynamics_new (context, "M1 pressure"));
  g_object_set (gimp_dynamics_get_output (dynamics, GIMP_DYNAMICS_OUTPUT_OPACITY),
                "use-pressure", pressure_to_opacity, "use-random", FALSE, NULL);
  color = gegl_color_new (color_hex);
  gimp_context_set_foreground (context, color);
  gimp_context_set_opacity (context, 1.0);
  gimp_context_set_paint_mode (context, GIMP_LAYER_MODE_NORMAL);
  gimp_context_set_brush (context, GIMP_BRUSH (brush));
  gimp_context_set_dynamics (context, dynamics);
  g_object_set (tx->options,
                "brush-size",       brush_size,
                "brush-hardness",   hardness,
                "brush-spacing",    0.1,
                "application-mode", GIMP_PAINT_CONSTANT,
                "dynamics-enabled", TRUE,
                "use-jitter",       FALSE,
                "use-smoothing",    FALSE,
                "expand-use",       FALSE,
                NULL);
  g_object_unref (color);
  g_object_unref (brush);
  g_object_unref (dynamics);

  if (! gimp_paint_core_start (tx->core, tx->drawables, tx->options,
                               first_coords, error))
    {
      paint_free (tx);
      return NULL;
    }

  tx->core->last_coords = *first_coords;
  tx->core->distance = 0.0;
  tx->core->pixel_dist = 0.0;
  gimp_paint_core_paint (tx->core, tx->drawables, tx->options, GIMP_PAINT_STATE_INIT, 0);
  gimp_paint_core_paint (tx->core, tx->drawables, tx->options, GIMP_PAINT_STATE_MOTION, 0);
  return tx;
}

void
gimp_next_paint_append (GimpNextPaint    *tx,
                        const GimpCoords *coords,
                        guint32           time_ms)
{
  tx->time = time_ms;
  gimp_paint_core_interpolate (tx->core, tx->drawables, tx->options, coords, time_ms);
}

static void
paint_end (GimpNextPaint *tx,
           gboolean       commit)
{
  GimpPaintCore *core = tx->core;
  GimpDrawable  *drawable = tx->drawables->data;

  gimp_paint_core_paint (core, tx->drawables, tx->options,
                         GIMP_PAINT_STATE_FINISH, tx->time);
  if (commit)
    gimp_paint_core_finish (core, tx->drawables, TRUE);
  else
    {
      gboolean empty = core->x1 == core->x2 || core->y1 == core->y2;

      gimp_paint_core_cancel (core, tx->drawables);
      /* 3.2.8 returns before balancing start's freeze on empty strokes.
       * Never thaw someone else's freeze after a normal cancellation.
       */
      if (empty && gimp_viewable_preview_is_frozen (GIMP_VIEWABLE (drawable)))
        gimp_viewable_preview_thaw (GIMP_VIEWABLE (drawable));
    }

  gimp_paint_core_cleanup (core);
  gimp_image_flush (gimp_item_get_image (GIMP_ITEM (drawable)));
  paint_free (tx);
}

void
gimp_next_paint_cancel (GimpNextPaint *tx)
{
  paint_end (tx, FALSE);
}

void
gimp_next_paint_commit (GimpNextPaint *tx)
{
  paint_end (tx, TRUE);
}

/* Validate the entire edit before pushing undo or changing any property. */
static gboolean
validate_doubles (GeglNode            *node,
                  const gchar * const *names,
                  const gdouble       *values,
                  guint                count,
                  GError             **error)
{
  guint i;

  for (i = 0; i < count; i++)
    {
      GParamSpec *pspec = names && names[i] ? gegl_node_find_property (node, names[i]) : NULL;

      if (! pspec || ! G_IS_PARAM_SPEC_DOUBLE (pspec) ||
          ! (pspec->flags & G_PARAM_WRITABLE) || ! values ||
          ! isfinite (values[i]) ||
          values[i] < G_PARAM_SPEC_DOUBLE (pspec)->minimum ||
          values[i] > G_PARAM_SPEC_DOUBLE (pspec)->maximum)
        {
          g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                       "Invalid double property %s on %s",
                       names && names[i] ? names[i] : "(null)",
                       gegl_node_get_operation (node));
          return FALSE;
        }
    }
  return TRUE;
}

static void
set_doubles (GeglNode            *node,
             const gchar * const *names,
             const gdouble       *values,
             guint                count)
{
  GValue value = G_VALUE_INIT;
  guint  i;

  g_value_init (&value, G_TYPE_DOUBLE);
  for (i = 0; i < count; i++)
    {
      g_value_set_double (&value, values[i]);
      gegl_node_set_property (node, names[i], &value);
    }
  g_value_unset (&value);
}

GimpDrawableFilter *
gimp_next_filter_preview_begin (GimpNextSession     *session,
                                GimpDrawable        *drawable,
                                const gchar         *op_name,
                                const gchar         *undo_desc,
                                const gchar * const *prop_names,
                                const gdouble       *prop_doubles,
                                guint                n_props,
                                GError             **error)
{
  GimpImage          *image = gimp_item_get_image (GIMP_ITEM (drawable));
  GimpDrawableFilter *filter;
  GeglNode           *node;
  GError             *op_error = NULL;

  if (! image || image->gimp != session->gimp || ! op_name ||
      ! gimp_item_is_attached (GIMP_ITEM (drawable)))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Invalid filter target or operation");
      return NULL;
    }
  /* The native check requires a non-NULL error location. */
  if (! gimp_gegl_op_nde_allowed (op_name, &op_error))
    {
      g_propagate_error (error, op_error);
      return NULL;
    }

  node = gegl_node_new ();
  gegl_node_set (node, "operation", op_name, NULL);
  if (! validate_doubles (node, prop_names, prop_doubles, n_props, error))
    {
      g_object_unref (node);
      return NULL;
    }
  set_doubles (node, prop_names, prop_doubles, n_props);
  filter = gimp_drawable_filter_new (drawable, undo_desc, node, NULL);
  g_object_unref (node);
  if (! filter)
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                   "Cannot create filter for %s", op_name);
      return NULL;
    }

  gimp_drawable_filter_apply (filter, NULL);
  gimp_image_flush (image);
  return filter;
}

gboolean
gimp_next_filter_preview_update_doubles (GimpDrawableFilter  *filter,
                                         const gchar * const *prop_names,
                                         const gdouble       *prop_doubles,
                                         guint                n_props,
                                         GError             **error)
{
  GimpDrawable *drawable = gimp_drawable_filter_get_drawable (filter);
  GeglNode     *node = gimp_drawable_filter_get_operation (filter);

  if (! validate_doubles (node, prop_names, prop_doubles, n_props, error))
    return FALSE;

  set_doubles (node, prop_names, prop_doubles, n_props);
  gimp_drawable_filter_apply (filter, NULL);
  gimp_image_flush (gimp_item_get_image (GIMP_ITEM (drawable)));
  return TRUE;
}

void
gimp_next_filter_preview_abort (GimpDrawableFilter *filter)
{
  GimpDrawable *drawable = gimp_drawable_filter_get_drawable (filter);

  gimp_drawable_filter_abort (filter);
  gimp_image_flush (gimp_item_get_image (GIMP_ITEM (drawable)));
}

gboolean
gimp_next_filter_commit_live (GimpDrawableFilter *filter)
{
  GimpDrawable *drawable = gimp_drawable_filter_get_drawable (filter);
  GimpImage    *image = gimp_item_get_image (GIMP_ITEM (drawable));

  /* A push while undo is frozen dirties the image even though it fails. */
  if (! gimp_image_undo_is_enabled (image) ||
      ! gimp_image_undo_push_filter_add (image, gimp_object_get_name (filter),
                                         drawable, filter))
    {
      gimp_next_filter_preview_abort (filter);
      return FALSE;
    }
  if (! gimp_drawable_has_filter (drawable, GIMP_FILTER (filter)))
    gimp_drawable_filter_apply (filter, NULL);

  /* Non-destructive commit never merges. XCF skips effects with no mask. */
  if (! gimp_drawable_filter_commit (filter, TRUE, NULL, FALSE))
    return FALSE;
  gimp_drawable_filter_layer_mask_freeze (filter);
  gimp_image_flush (image);
  return TRUE;
}

gboolean
gimp_next_filter_revise_doubles (GimpDrawableFilter  *filter,
                                 const gchar * const *prop_names,
                                 const gdouble       *prop_doubles,
                                 guint                n_props,
                                 GError             **error)
{
  GimpDrawable *drawable = gimp_drawable_filter_get_drawable (filter);
  GimpImage    *image = gimp_item_get_image (GIMP_ITEM (drawable));
  GeglNode     *node = gimp_drawable_filter_get_operation (filter);

  if (! validate_doubles (node, prop_names, prop_doubles, n_props, error))
    return FALSE;
  if (! n_props)
    return TRUE;
  if (! gimp_image_undo_is_enabled (image) ||
      ! gimp_drawable_has_filter (drawable, GIMP_FILTER (filter)) ||
      ! gimp_image_undo_push_filter_modified (image, gimp_object_get_name (filter),
                                              drawable, filter))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                           "Cannot record a live filter revision");
      return FALSE;
    }
  set_doubles (node, prop_names, prop_doubles, n_props);
  gimp_drawable_filter_apply (filter, NULL);
  gimp_image_flush (image);
  return TRUE;
}

void
gimp_next_projection_read_rgba8 (GimpImage           *image,
                                 const GeglRectangle *rect,
                                 guchar              *out_buf,
                                 gint                 out_stride)
{
  gimp_next_projection_read_rgba8_scaled (image, rect, 1.0, out_buf, out_stride);
}

void
gimp_next_projection_read_rgba8_scaled (GimpImage           *image,
                                        const GeglRectangle *rect,
                                        gdouble              scale,
                                        guchar              *out_buf,
                                        gint                 out_stride)
{
  GimpPickable *projection = GIMP_PICKABLE (gimp_image_get_projection (image));
  GeglBuffer   *buffer;
  const Babl   *format = babl_format ("R'G'B'A u8");

  gimp_image_flush (image);
  gimp_pickable_flush (projection);
  buffer = gimp_pickable_get_buffer (projection);

  /* GEGL's single-pixel fast path can reuse a stale projection tile after
   * painting. Use a normal region read and return only the requested pixel.
   */
  if (rect && rect->width == 1 && rect->height == 1)
    {
      GeglRectangle pair = { rect->x, rect->y, 2, 1 };
      guchar        pixels[8];

      gegl_buffer_get (buffer, &pair, scale, format, pixels, 8, GEGL_ABYSS_NONE);
      memcpy (out_buf, pixels, 4);
    }
  else
    gegl_buffer_get (buffer, rect, scale, format, out_buf, out_stride, GEGL_ABYSS_NONE);
}

gboolean
gimp_next_export_merged_rgba8 (GimpNextSession      *session,
                               GimpImage            *image,
                               const GeglRectangle  *rect,
                               guchar               *out_buf,
                               gint                  out_stride,
                               GError              **error)
{
  GimpImage *dup;
  GList     *layers;
  GimpLayer *merged;

  dup = gimp_image_duplicate (image);
  if (! dup)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                           "Failed to duplicate image for merged export");
      return FALSE;
    }

  layers = gimp_image_merge_visible_layers (dup,
                                            gimp_get_user_context (session->gimp),
                                            GIMP_CLIP_TO_IMAGE,
                                            FALSE, FALSE, NULL);
  if (! layers || ! GIMP_IS_LAYER (layers->data))
    {
      g_object_unref (dup);
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                           "Merged export produced no layer");
      return FALSE;
    }

  merged = GIMP_LAYER (layers->data);
  gegl_buffer_get (gimp_drawable_get_buffer (GIMP_DRAWABLE (merged)),
                   rect, 1.0, babl_format ("R'G'B'A u8"),
                   out_buf, out_stride, GEGL_ABYSS_NONE);
  g_object_unref (dup);
  return TRUE;
}

static void
record_damage (GimpProjection *projection,
               gboolean        now,
               gint            x,
               gint            y,
               gint            width,
               gint            height,
               GArray         *damage)
{
  GimpNextDamage entry = { now, { x, y, width, height } };

  g_array_append_val (damage, entry);
}

GArray *
gimp_next_damage_start (GimpImage *image)
{
  GArray *damage = g_array_new (FALSE, FALSE, sizeof (GimpNextDamage));

  g_signal_connect (gimp_image_get_projection (image), "update",
                    G_CALLBACK (record_damage), damage);
  return damage;
}

void
gimp_next_damage_stop (GimpImage *image,
                       GArray    *damage)
{
  g_signal_handlers_disconnect_by_func (gimp_image_get_projection (image),
                                        record_damage, damage);
}
