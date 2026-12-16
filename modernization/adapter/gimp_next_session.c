/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "config.h"

#include <errno.h>
#include <math.h>
#include <string.h>
#include <cairo.h>
#include <gdk-pixbuf/gdk-pixbuf.h>

#include "gimp_next_session.h"
#include <gegl-metadatahash.h>

#ifdef G_OS_UNIX
#include <gio/gfiledescriptorbased.h>
#include <unistd.h>
#endif

#include "libgimpcolor/gimpcolor.h"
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
#include "core/gimpimage-color-profile.h"
#include "core/gimpimage-duplicate.h"
#include "core/gimpimage-merge.h"
#include "core/gimpimage-undo.h"
#include "core/gimpimage-undo-push.h"
#include "core/gimplayer.h"
#include "core/gimplayer-new.h"
#include "core/gimppaintinfo.h"
#include "core/gimppickable.h"
#include "core/gimpprojectable.h"
#include "file/file-open.h"
#include "gegl/gimp-gegl.h"
#include "gegl/gimp-gegl-utils.h"
#include "paint/gimperaser.h"
#include "paint/gimppaintbrush.h"
#include "paint/gimppaintoptions.h"
#include "paint/gimppencil.h"
#include "pdb/gimppdb.h"
#include "plug-in/gimppluginprocedure.h"
#include "xcf/xcf-private.h"
#include "xcf/xcf-save.h"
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
                "mipmap-rendering", TRUE,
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

GimpLayer *
gimp_next_new_layer (GimpImage   *image,
                     const gchar *name,
                     const gchar *fill)
{
  GimpLayer *layer;

  layer = gimp_layer_new (image, gimp_image_get_width (image), gimp_image_get_height (image),
                          gimp_image_get_layer_format (image, TRUE), name, 1.0,
                          gimp_image_get_default_new_layer_mode (image));
  /* Fill before insertion so the add undo owns the complete layer. */
  if (layer && ! g_str_equal (fill, "transparent"))
    {
      GeglColor *color = gegl_color_new (fill);

      gegl_buffer_set_color (gimp_drawable_get_buffer (GIMP_DRAWABLE (layer)), NULL, color);
      g_object_unref (color);
    }
  return layer;
}

/* Detaching a layer during undo drops its live filters. Record their
 * additions after the layer so redo reattaches them in stack order.
 */
static void
push_duplicated_filters (GimpImage *image,
                         GimpLayer *layer)
{
  GimpDrawable  *drawable = GIMP_DRAWABLE (layer);
  GimpContainer *filters = gimp_drawable_get_filters (drawable);
  GimpContainer *children = gimp_viewable_get_children (GIMP_VIEWABLE (layer));
  gint           i;

  for (i = 0; i < gimp_container_get_n_children (filters); i++)
    {
      GimpObject *object = gimp_container_get_child_by_index (filters, i);

      if (GIMP_IS_DRAWABLE_FILTER (object) &&
          ! gimp_drawable_filter_get_temporary (GIMP_DRAWABLE_FILTER (object)))
        gimp_image_undo_push_filter_add (image, NULL, drawable, GIMP_DRAWABLE_FILTER (object));
    }
  for (i = 0; children && i < gimp_container_get_n_children (children); i++)
    push_duplicated_filters (image, GIMP_LAYER (gimp_container_get_child_by_index (children, i)));
}

GimpLayer *
gimp_next_duplicate_layer (GimpLayer *original)
{
  GimpItem  *item = GIMP_ITEM (original);
  GimpImage *image = gimp_item_get_image (item);
  GimpLayer *copy;

  copy = GIMP_LAYER (gimp_item_duplicate (item, G_TYPE_FROM_INSTANCE (original)));
  if (! copy)
    return NULL;

  gimp_image_undo_group_start (image, GIMP_UNDO_GROUP_LAYER_ADD, "Duplicate layer");
  if (gimp_image_add_layer (image, copy, gimp_layer_get_parent (original),
                            gimp_item_get_index (item), TRUE))
    {
      gimp_drawable_enable_resize_undo (GIMP_DRAWABLE (copy));
      push_duplicated_filters (image, copy);
    }
  else
    g_clear_object (&copy);
  gimp_image_undo_group_end (image);
  return copy;
}

GimpImage *
gimp_next_create_image (GimpNextSession *session,
                        gint             width,
                        gint             height,
                        GimpPrecision    precision,
                        gdouble          resolution_x,
                        gdouble          resolution_y,
                        const gchar     *background)
{
  GimpImage *image;
  GimpLayer *layer;

  image = gimp_create_image (session->gimp, width, height, GIMP_RGB, precision, FALSE);
  if (! image)
    return NULL;

  /* Setting resolution pushes undo even on a brand new image. */
  gimp_image_undo_disable (image);
  gimp_image_set_resolution (image, resolution_x, resolution_y);
  layer = gimp_next_new_layer (image, "Background", background);
  if (! layer || ! gimp_image_add_layer (image, layer, NULL, 0, FALSE))
    {
      g_clear_object (&layer);
      g_object_unref (image);
      return NULL;
    }
  gimp_image_undo_enable (image);
  gimp_image_clean_all (image);
  return image;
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

/* GEGL file operations don't return an I/O status. Reject obvious bad inputs
 * before invoking a decoder, and never publish incomplete encoder output.
 */
static gboolean
check_raster (GFile        *file,
              const gchar  *format,
              goffset      *bytes,
              GError      **error)
{
  g_autoptr (GMappedFile) map = g_mapped_file_new (g_file_peek_path (file), FALSE, error);
  const guchar            *data;
  gsize                    size;
  gboolean                 valid;

  if (! map)
    return FALSE;
  data = (const guchar *) g_mapped_file_get_contents (map);
  size = g_mapped_file_get_length (map);
  if (g_str_equal (format, "png"))
    valid = size >= 45 && ! memcmp (data, "\211PNG\r\n\032\n\0\0\0\015IHDR", 16) &&
            ! memcmp (data + size - 12, "\0\0\0\0IEND\256B\140\202", 12);
  else if (g_str_equal (format, "jpeg"))
    valid = size >= 4 && data[0] == 0xff && data[1] == 0xd8 &&
            data[size - 2] == 0xff && data[size - 1] == 0xd9;
  else
    {
      guint32 length;

      if (size >= 20)
        memcpy (&length, data + 4, 4);
      valid = size >= 20 && ! memcmp (data, "RIFF", 4) && ! memcmp (data + 8, "WEBPVP8", 7) &&
              GUINT32_FROM_LE (length) == size - 8;
    }
  if (! valid)
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                   "Invalid or incomplete %s file", format);
      return FALSE;
    }
  if (bytes)
    *bytes = size;
  return TRUE;
}

GimpImage *
gimp_next_import_image (GimpNextSession  *session,
                        const gchar      *path,
                        GError          **error)
{
  g_autoptr (GFile)      file = g_file_new_for_path (path);
  g_autofree gchar      *name = g_file_get_basename (file);
  gchar                 *ext = strrchr (name, '.');
  const gchar           *op;
  const gchar           *format;
  g_autoptr (GeglNode)   graph = gegl_node_new ();
  g_autoptr (GeglBuffer) buffer = NULL;
  GeglNode              *load, *sink;
  GeglRectangle          bounds;
  GimpPrecision          precision = GIMP_PRECISION_U8_NON_LINEAR;
  GimpImage             *image;
  GimpLayer             *layer;

  if (ext && ! g_ascii_strcasecmp (ext, ".png"))
    {
      op = "gegl:png-load";
      format = "png";
    }
  else if (ext && (! g_ascii_strcasecmp (ext, ".jpg") || ! g_ascii_strcasecmp (ext, ".jpeg")))
    {
      op = "gegl:jpg-load";
      format = "jpeg";
    }
  else if (ext && ! g_ascii_strcasecmp (ext, ".webp"))
    {
      op = "gegl:webp-load";
      format = "webp";
    }
  else
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Expected a PNG, JPEG or WebP path");
      return NULL;
    }
  *ext = '\0';
  if (! gegl_has_operation (op) || ! g_file_test (path, G_FILE_TEST_IS_REGULAR))
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                   "Cannot open %s with %s", path, op);
      return NULL;
    }
  if (! check_raster (file, format, NULL, error))
    return NULL;

  load = gegl_node_new_child (graph, "operation", op, "path", g_file_peek_path (file), NULL);
  bounds = gegl_node_get_bounding_box (load);
  if (bounds.width < 1 || bounds.height < 1 ||
      bounds.width > 32768 || bounds.height > 32768)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Invalid image dimensions");
      return NULL;
    }
  sink = gegl_node_new_child (graph, "operation", "gegl:buffer-sink", "buffer", &buffer, NULL);
  gegl_node_link (load, sink);
  gegl_node_process (sink);
  if (! buffer)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED, "Cannot decode image");
      return NULL;
    }
  if (g_str_equal (format, "png") &&
      babl_format_get_type (gegl_buffer_get_format (buffer), 0) == babl_type ("u16"))
    precision = GIMP_PRECISION_U16_NON_LINEAR;

  image = gimp_create_image (session->gimp, bounds.width, bounds.height, GIMP_RGB, precision, FALSE);
  if (! image)
    return NULL;
  gimp_image_undo_disable (image);
  gimp_image_set_imported_file (image, file);
  /* Preserve the decoder's alpha model, including RGB-only imports. */
  layer = gimp_layer_new (image, bounds.width, bounds.height,
                          gimp_image_get_layer_format (image,
                            babl_format_has_alpha (gegl_buffer_get_format (buffer))),
                          *name ? name : "Illustration", 1.0,
                          gimp_image_get_default_new_layer_mode (image));
  if (layer)
    gegl_buffer_copy (buffer, &bounds, GEGL_ABYSS_NONE,
                      gimp_drawable_get_buffer (GIMP_DRAWABLE (layer)), NULL);
  if (! layer || ! gimp_image_add_layer (image, layer, NULL, 0, FALSE))
    {
      g_clear_object (&layer);
      g_object_unref (image);
      return NULL;
    }
  gimp_image_undo_enable (image);
  gimp_image_clean_all (image);
  return image;
}

static gboolean
check_copy_path (GFile      *file,
                 GFileType   type,
                 GFile      *source,
                 GError    **error)
{
  g_autoptr (GFileInfo) info = NULL;
  g_autoptr (GError)    local_error = NULL;
  gboolean              target = type == G_FILE_TYPE_REGULAR;

  info = g_file_query_info (file,
                            G_FILE_ATTRIBUTE_STANDARD_TYPE ","
                            G_FILE_ATTRIBUTE_ACCESS_CAN_WRITE ","
                            G_FILE_ATTRIBUTE_UNIX_MODE ","
                            G_FILE_ATTRIBUTE_ID_FILE,
                            target ? G_FILE_QUERY_INFO_NOFOLLOW_SYMLINKS :
                                     G_FILE_QUERY_INFO_NONE,
                            NULL, &local_error);
  if (! info)
    {
      if (target && g_error_matches (local_error, G_IO_ERROR, G_IO_ERROR_NOT_FOUND))
        return TRUE;
      g_propagate_error (error, g_steal_pointer (&local_error));
      return FALSE;
    }

  /* A rename alone would also replace a read-only file. Never follow a
   * destination symlink or replace the source via a different path.
   */
  if (source)
    {
      g_autoptr (GFileInfo) original = g_file_query_info (source, G_FILE_ATTRIBUTE_ID_FILE,
                                                         G_FILE_QUERY_INFO_NONE, NULL, NULL);
      g_autoptr (GFileInfo) linked = NULL;
      const gchar          *id;

      if (g_file_info_get_file_type (info) == G_FILE_TYPE_SYMBOLIC_LINK)
        linked = g_file_query_info (file, G_FILE_ATTRIBUTE_ID_FILE,
                                    G_FILE_QUERY_INFO_NONE, NULL, NULL);
      id = g_file_info_get_attribute_string (linked ? linked : info, G_FILE_ATTRIBUTE_ID_FILE);

      if (original && id &&
          g_strcmp0 (id, g_file_info_get_attribute_string (original, G_FILE_ATTRIBUTE_ID_FILE)) == 0)
        {
          g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_SOURCE,
                               "Choose a different destination from the source file");
          return FALSE;
        }
    }
  if (g_file_info_get_file_type (info) != type ||
      ! g_file_info_get_attribute_boolean (info, G_FILE_ATTRIBUTE_ACCESS_CAN_WRITE) ||
      (g_file_info_has_attribute (info, G_FILE_ATTRIBUTE_UNIX_MODE) &&
       ! (g_file_info_get_attribute_uint32 (info, G_FILE_ATTRIBUTE_UNIX_MODE) & 0222)))
    {
      g_set_error (error, G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED,
                   "Not a writable %s: %s", target ? "regular file" : "directory",
                   g_file_peek_path (file));
      return FALSE;
    }
  return TRUE;
}

static gboolean
write_xcf_copy (Gimp          *gimp,
                GimpImage     *image,
                GFile         *file,
                GOutputStream *output,
                GError       **error)
{
  XcfInfo  info = { 0 };
  gboolean compress = gimp_image_get_xcf_compression (image);

  /* Match 3.2.8's xcf_save_stream() format selection, but keep the write
   * result. That wrapper overwrites it with the result of closing the stream,
   * which can succeed even after a short write.
   */
  info.gimp             = gimp;
  info.file             = file;
  info.output           = output;
  info.seekable         = G_SEEKABLE (output);
  info.compression      = compress ? COMPRESS_ZLIB : COMPRESS_RLE;
  info.file_version     = gimp_image_get_xcf_version (image, compress, NULL, NULL, NULL);
  info.bytes_per_offset = info.file_version >= 11 ? 8 : 4;

  return xcf_save_image (&info, image, error);
}

static gboolean
sync_output (GOutputStream  *output,
             GError        **error)
{
  if (! g_output_stream_flush (output, NULL, error))
    return FALSE;

#ifdef G_OS_UNIX
  if (G_IS_FILE_DESCRIPTOR_BASED (output) &&
      fsync (g_file_descriptor_based_get_fd (G_FILE_DESCRIPTOR_BASED (output))) < 0)
    {
      g_set_error (error, G_FILE_ERROR, g_file_error_from_errno (errno),
                   "Cannot sync copy: %s", g_strerror (errno));
      return FALSE;
    }
#endif
  return TRUE;
}

typedef struct
{
  const gchar *format;
  gint         quality;
  const gchar *matte_hex;
  gint         bit_depth;
  goffset     *bytes;
} RasterExport;

static gboolean write_raster_copy (GimpImage           *image,
                                    GFile               *stage,
                                    const RasterExport  *options,
                                    GError             **error);

static gboolean
write_atomic (GimpImage           *image,
              const gchar         *dest_path,
              const RasterExport  *options,
              gboolean             replace_project,
              GError             **error)
{
  GFile                    *source = replace_project ? NULL : gimp_image_get_file (image);
  g_autoptr (GFile)         file = g_file_new_for_path (dest_path);
  g_autoptr (GFile)         parent = g_file_get_parent (file);
  g_autoptr (GFile)         stage = NULL;
  g_autoptr (GOutputStream) output = NULL;
  g_autofree gchar         *uuid = NULL;
  g_autofree gchar         *name = NULL;
  gboolean                  success;

  if (! source)
    source = gimp_image_get_imported_file (image);
  if (! parent)
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                           "Invalid destination");
      return FALSE;
    }
  if (source && g_file_equal (file, source))
    {
      g_set_error_literal (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_SOURCE,
                           "Choose a different destination from the source file");
      return FALSE;
    }
  if (! check_copy_path (parent, G_FILE_TYPE_DIRECTORY, NULL, error) ||
      ! check_copy_path (file, G_FILE_TYPE_REGULAR, source, error))
    return FALSE;

  /* A direct g_file_replace() can truncate the target in place. Stage both
   * encoders in a private sibling. XCF still uses the final path for links.
   */
  uuid = g_uuid_string_random ();
  name = g_strconcat (".gimp-next-", uuid, ".tmp", NULL);
  stage = g_file_get_child (parent, name);
  output = G_OUTPUT_STREAM (g_file_create (stage, G_FILE_CREATE_PRIVATE, NULL, error));
  if (! output)
    return FALSE;

  if (options)
    {
      /* GEGL takes a path and may replace the inode. Sync the final file. */
      success = g_output_stream_close (output, NULL, error) &&
                write_raster_copy (image, stage, options, error);
    }
  else
    {
      success = write_xcf_copy (image->gimp, image, file, output, error) &&
                sync_output (output, error);
      if (! g_output_stream_close (output, NULL, success ? error : NULL))
        success = FALSE;
    }
  if (success)
    success = g_file_move (stage, file,
                           G_FILE_COPY_OVERWRITE | G_FILE_COPY_NO_FALLBACK_FOR_MOVE,
                           NULL, NULL, NULL, error);
  if (! success)
    g_file_delete (stage, NULL, NULL);
  return success;
}

gboolean
gimp_next_save_xcf_copy (GimpNextSession  *session,
                         GimpImage        *image,
                         const gchar      *dest_path,
                         GError          **error)
{
  return write_atomic (image, dest_path, NULL, FALSE, error);
}

gboolean
gimp_next_save_xcf (GimpImage    *image,
                    const gchar  *dest_path,
                    gboolean      protected_open,
                    GError      **error)
{
  g_autoptr (GFile) file = g_file_new_for_path (dest_path);

  if (! write_atomic (image, dest_path, NULL, ! protected_open, error))
    return FALSE;

  /* Publish the new association and clean point only after replacement.
   * The imported raster is never an eligible in-place save target.
   */
  gimp_image_set_imported_file (image, NULL);
  gimp_image_set_file (image, file);
  gimp_image_clean_all (image);
  return TRUE;
}

gboolean
gimp_next_export_image (GimpImage    *image,
                        const gchar  *dest_path,
                        const gchar  *format,
                        gint          quality,
                        const gchar  *matte_hex,
                        gint          bit_depth,
                        goffset      *bytes,
                        GError      **error)
{
  RasterExport options = { format, quality, matte_hex, bit_depth, bytes };

  return write_atomic (image, dest_path, &options, FALSE, error);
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
  return gimp_next_paint_begin_tool (session, image, drawable, GIMP_NEXT_BRUSH,
                                     brush_size, hardness, pressure_to_opacity,
                                     color_hex, first_coords, error);
}

static void
align_pencil (GimpCoords *coords)
{
  coords->x = floor (coords->x) + 0.5;
  coords->y = floor (coords->y) + 0.5;
}

GimpNextPaint *
gimp_next_paint_begin_tool (GimpNextSession   *session,
                            GimpImage         *image,
                            GimpDrawable      *drawable,
                            GimpNextPaintTool  tool,
                            gdouble            brush_size,
                            gdouble            hardness,
                            gboolean           pressure_to_opacity,
                            const gchar       *color_hex,
                            const GimpCoords  *first_coords,
                            GError           **error)
{
  GimpNextPaint *tx;
  GimpPaintInfo *info;
  GimpCoords     start;
  const gchar   *identifier = "gimp-paintbrush";
  const gchar   *label = "Pressure stroke";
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

  start = *first_coords;
  if (tool == GIMP_NEXT_PENCIL)
    {
      identifier = "gimp-pencil";
      label = "Pencil";
      hardness = 1.0;
      align_pencil (&start);
    }
  else if (tool == GIMP_NEXT_ERASER)
    {
      identifier = "gimp-eraser";
      label = "Eraser";
    }
  info = GIMP_PAINT_INFO (gimp_container_get_child_by_name (session->gimp->paint_info_list,
                                                            identifier));
  if (! info)
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED,
                   "Paint tool %s is not registered", identifier);
      return NULL;
    }

  tx = g_new0 (GimpNextPaint, 1);
  tx->drawables = g_list_prepend (NULL, g_object_ref (drawable));
  /* Use the registered core and its matching options subclass together. */
  tx->core = g_object_new (info->paint_type, "undo-desc", label, NULL);
  tx->options = gimp_paint_options_new (info);
  context = GIMP_CONTEXT (tx->options);

  brush = gimp_brush_generated_new ("M1 circle", GIMP_BRUSH_GENERATED_CIRCLE,
                                    MIN (brush_size / 2, GIMP_BRUSH_GENERATED_MAX_RADIUS),
                                    2, hardness, 1.0, 0.0);
  dynamics = GIMP_DYNAMICS (gimp_dynamics_new (context, "M1 pressure"));
  g_object_set (gimp_dynamics_get_output (dynamics, GIMP_DYNAMICS_OUTPUT_OPACITY),
                "use-pressure", pressure_to_opacity, "use-random", FALSE, NULL);
  if (GIMP_IS_ERASER (tx->core))
    {
      /* GimpEraser uses ERASE on RGBA, background paint on a mask. */
      color = gegl_color_new ("black");
      gimp_context_set_background (context, color);
    }
  else
    {
      color = gegl_color_new (color_hex);
      gimp_context_set_foreground (context, color);
    }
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
                               &start, error))
    {
      paint_free (tx);
      return NULL;
    }

  tx->core->last_coords = start;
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
  GimpCoords point = *coords;

  if (GIMP_IS_PENCIL (tx->core))
    align_pencil (&point);
  tx->time = time_ms;
  gimp_paint_core_interpolate (tx->core, tx->drawables, tx->options, &point, time_ms);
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
gimp_next_filter_remove (GimpDrawableFilter *filter)
{
  GimpDrawable *drawable = gimp_drawable_filter_get_drawable (filter);
  GimpImage    *image = gimp_item_get_image (GIMP_ITEM (drawable));

  /* Match the filter editor. Undo needs the filter's original stack index,
   * and abort disconnects the filter and invalidates the drawable.
   */
  if (! gimp_image_undo_is_enabled (image) ||
      ! gimp_image_undo_push_filter_remove (image, "Remove filter", drawable, filter))
    return FALSE;

  gimp_drawable_filter_abort (filter);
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

typedef struct
{
  GimpColorProfile   *src_profile;
  const Babl         *dst_format;
  GimpColorTransform *transform;
} GimpNextDisplayColor;

static void
display_color_free (gpointer data)
{
  GimpNextDisplayColor *dc = data;

  g_clear_object (&dc->src_profile);
  g_clear_object (&dc->transform);
  g_free (dc);
}

static GimpColorTransform *
get_display_srgb_transform (GimpImage   *image,
                            const Babl  *src_format,
                            const Babl  *dst_format)
{
  GimpColorProfile     *src = gimp_image_get_color_profile (image);
  GimpNextDisplayColor *cached;
  GimpColorProfile     *dst;
  GimpColorTransform   *transform;

  if (! src)
    return NULL;

  cached = g_object_get_data (G_OBJECT (image), "gimp-next-display-srgb");
  if (cached && cached->src_profile == src && cached->dst_format == dst_format)
    return cached->transform;

  dst = gimp_color_profile_new_rgb_srgb ();
  if (gimp_color_profile_is_equal (src, dst))
    {
      g_object_unref (dst);
      return NULL;
    }

  transform = gimp_color_transform_new (src, src_format, dst, dst_format,
                                        GIMP_COLOR_RENDERING_INTENT_RELATIVE_COLORIMETRIC,
                                        GIMP_COLOR_TRANSFORM_FLAGS_BLACK_POINT_COMPENSATION |
                                        (dst_format == babl_format ("R'G'B'A float") ?
                                         GIMP_COLOR_TRANSFORM_FLAGS_NOOPTIMIZE : 0));
  g_object_unref (dst);
  if (! transform)
    return NULL;

  cached = g_new0 (GimpNextDisplayColor, 1);
  cached->src_profile = g_object_ref (src);
  cached->dst_format = dst_format;
  cached->transform = transform;
  g_object_set_data_full (G_OBJECT (image), "gimp-next-display-srgb",
                          cached, display_color_free);
  return transform;
}

static GList *
hide_inspected_masks (GimpImage *image)
{
  GList *layers = gimp_image_get_layer_list (image);
  GList *shown = NULL;
  GList *iter;

  /* Mask inspection changes the projection. Suppress it only for the
   * synchronous copy, including on nested layers, without pushing undo.
   */
  for (iter = layers; iter; iter = iter->next)
    if (gimp_layer_get_mask (iter->data) && gimp_layer_get_show_mask (iter->data))
      {
        shown = g_list_prepend (shown, iter->data);
        gimp_layer_set_show_mask (iter->data, FALSE, FALSE);
      }
  g_list_free (layers);
  return shown;
}

static void
restore_inspected_masks (GList *shown)
{
  GList *iter;

  for (iter = shown; iter; iter = iter->next)
    gimp_layer_set_show_mask (iter->data, TRUE, FALSE);
  g_list_free (shown);
}

static GeglBuffer *
export_projection (GimpImage *image,
                   gint       bit_depth)
{
  GimpPickable       *projection = GIMP_PICKABLE (gimp_image_get_projection (image));
  GeglRectangle       rect = { 0, 0, gimp_image_get_width (image), gimp_image_get_height (image) };
  const Babl         *format = babl_format (bit_depth == 16 ? "R'G'B'A u16" : "R'G'B'A u8");
  GimpColorTransform *transform = get_display_srgb_transform (image, babl_format ("R'G'B'A float"),
                                                             format);
  GeglBuffer         *pixels = gegl_buffer_new (&rect, format);
  GeglBuffer         *source;
  GList              *shown = hide_inspected_masks (image);

  gimp_image_flush (image);
  gimp_pickable_flush (projection);
  source = gimp_pickable_get_buffer (projection);
  if (transform)
    gimp_color_transform_process_buffer (transform, source, &rect, pixels, &rect);
  else
    gegl_buffer_copy (source, &rect, GEGL_ABYSS_NONE, pixels, &rect);

  restore_inspected_masks (shown);
  return pixels;
}

void
gimp_next_sample_color (GimpImage *image,
                        GimpLayer *layer,
                        gint       x,
                        gint       y,
                        gint       radius,
                        gfloat     document[4],
                        gfloat     srgb[4])
{
  const Babl         *format = babl_format ("R'G'B'A float");
  GimpColorTransform *transform;
  GList              *shown = NULL;
  GeglBuffer         *source;
  GeglRectangle       rect;
  gint                size = 2 * radius + 1;
  gdouble             sum[4] = { 0 };
  gfloat              pixels[2 * GIMP_NEXT_MAX_SAMPLE_RADIUS + 1]
                            [2 * GIMP_NEXT_MAX_SAMPLE_RADIUS + 1][4];
  gint                i, j, k;

  g_return_if_fail (radius >= 0 && radius <= GIMP_NEXT_MAX_SAMPLE_RADIUS);
  gegl_rectangle_intersect (&rect, GEGL_RECTANGLE (x - radius, y - radius, size, size),
                            GEGL_RECTANGLE (0, 0, gimp_image_get_width (image),
                                            gimp_image_get_height (image)));
  if (layer)
    {
      GimpItem *item = GIMP_ITEM (layer);
      gint      dx, dy;

      gimp_item_get_offset (item, &dx, &dy);
      if (x < dx || y < dy || x - dx >= gimp_item_get_width (item) ||
          y - dy >= gimp_item_get_height (item))
        {
          memset (document, 0, 4 * sizeof (gfloat));
          memset (srgb, 0, 4 * sizeof (gfloat));
          return;
        }
      rect.x -= dx;
      rect.y -= dy;
      source = gimp_drawable_get_buffer (GIMP_DRAWABLE (layer));
      gegl_rectangle_intersect (&rect, &rect, gegl_buffer_get_extent (source));
    }
  else
    {
      GimpPickable *projection = GIMP_PICKABLE (gimp_image_get_projection (image));

      shown = hide_inspected_masks (image);
      gimp_image_flush (image);
      gimp_pickable_flush (projection);
      source = gimp_pickable_get_buffer (projection);
    }

  /* Keep the source space through averaging. A bare babl format would
   * convert to sRGB on read. Bypass GEGL's stale single-pixel fast path.
   */
  gegl_buffer_get (source, GEGL_RECTANGLE (rect.x, rect.y, MAX (rect.width, 2), rect.height),
                   1.0, babl_format_with_space ("R'G'B'A float", gegl_buffer_get_format (source)),
                   pixels, sizeof (pixels[0]), GEGL_ABYSS_NONE);
  restore_inspected_masks (shown);
  for (i = 0; i < rect.height; i++)
    for (j = 0; j < rect.width; j++)
      for (k = 0; k < 4; k++)
        sum[k] += pixels[i][j][k];
  for (k = 0; k < 4; k++)
    document[k] = sum[k] / (rect.width * rect.height);

  transform = get_display_srgb_transform (image, format, format);
  if (transform)
    gimp_color_transform_process_pixels (transform, format, document, format, srgb, 1);
  else
    memcpy (srgb, document, 4 * sizeof (gfloat));
}

static void
apply_jpeg_matte (GeglBuffer  *pixels,
                  const gchar *hex)
{
  GeglColor          *color = gegl_color_new (hex);
  const Babl         *format = babl_format ("R'G'B'A u8");
  GeglBufferIterator *iter;
  guchar              matte[4];

  gegl_color_get_pixel (color, format, matte);
  g_object_unref (color);
  iter = gegl_buffer_iterator_new (pixels, NULL, 0, format, GEGL_ACCESS_READWRITE,
                                   GEGL_ABYSS_NONE, 1);
  while (gegl_buffer_iterator_next (iter))
    {
      guchar *p = iter->items[0].data;
      gint    i, c;

      for (i = 0; i < iter->length; i++, p += 4)
        {
          for (c = 0; c < 3; c++)
            p[c] = (p[c] * p[3] + matte[c] * (255 - p[3]) + 127) / 255;
          p[3] = 255;
        }
    }
}

static gboolean
write_raster_copy (GimpImage           *image,
                   GFile               *stage,
                   const RasterExport  *options,
                   GError             **error)
{
  gboolean                  png = g_str_equal (options->format, "png");
  gboolean                  jpeg = g_str_equal (options->format, "jpeg");
  const gchar              *op = png ? "gegl:png-save" : jpeg ? "gegl:jpg-save" : "gegl:webp-save";
  g_autoptr (GeglNode)      graph = gegl_node_new ();
  g_autoptr (GeglBuffer)    pixels = NULL;
  g_autoptr (GFileIOStream) stream = NULL;
  GeglNode                 *source, *sink;
  gint                      limit = png ? GIMP_MAX_IMAGE_SIZE : jpeg ? 65500 : 16383;

  if (gimp_image_get_width (image) > limit || gimp_image_get_height (image) > limit)
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_INVALID_ARGUMENT,
                   "Image too large for %s", options->format);
      return FALSE;
    }
  if (! gegl_has_operation (op))
    {
      g_set_error (error, GIMP_NEXT_ERROR, GIMP_NEXT_ERROR_FAILED, "Missing encoder: %s", op);
      return FALSE;
    }
  pixels = export_projection (image, options->bit_depth);
  if (jpeg)
    apply_jpeg_matte (pixels, options->matte_hex);
  source = gegl_node_new_child (graph, "operation", "gegl:buffer-source", "buffer", pixels, NULL);
  sink = gegl_node_new_child (graph, "operation", op, "path", g_file_peek_path (stage), NULL);
  if (png)
    {
      GeglMetadataStore *metadata = gegl_metadata_hash_new ();
      gdouble            x, y;

      /* png-save writes pHYs from the metadata store, in pixels per metre. */
      gimp_image_get_resolution (image, &x, &y);
      gegl_metadata_set_resolution (GEGL_METADATA (metadata), GEGL_RESOLUTION_UNIT_DPM,
                                    round (x / 0.0254), round (y / 0.0254));
      gegl_node_set (sink, "compression", 6, "bitdepth", options->bit_depth,
                     "metadata", metadata, NULL);
      g_object_unref (metadata);
    }
  else
    gegl_node_set (sink, "quality", options->quality, NULL);
  gegl_node_link (source, sink);
  gegl_node_process (sink);
  if (! check_raster (stage, options->format, options->bytes, error))
    return FALSE;
  stream = g_file_open_readwrite (stage, NULL, error);
  return stream && sync_output (g_io_stream_get_output_stream (G_IO_STREAM (stream)), error) &&
         g_io_stream_close (G_IO_STREAM (stream), NULL, error);
}

static void
read_projection_pixels (GimpImage           *image,
                        GimpPickable        *projection,
                        const GeglRectangle *rect,
                        gdouble              scale,
                        const Babl          *format,
                        guchar              *out_buf,
                        gint                 out_stride)
{
  if (scale < 0.9999)
    {
      GimpProjectable *projectable = GIMP_PROJECTABLE (image);
      GeglNode        *graph = gimp_projectable_get_graph (projectable);

      gimp_projectable_begin_render (projectable);
      gegl_node_blit (graph, scale, rect, format, out_buf, out_stride,
                      GEGL_BLIT_DEFAULT);
      gimp_projectable_end_render (projectable);
      return;
    }

  gimp_image_flush (image);
  gimp_pickable_flush (projection);
  {
    GeglBuffer *buffer = gimp_pickable_get_buffer (projection);

    /* GEGL's single-pixel fast path can reuse a stale projection tile after
     * painting. Use a normal region read and return only the requested pixel.
     */
    if (rect && rect->width == 1 && rect->height == 1)
      {
        GeglRectangle pair = { rect->x, rect->y, 2, 1 };
        gint          bpp = babl_format_get_bytes_per_pixel (format);
        g_autofree guchar *pixels = g_malloc (bpp * 2);

        gegl_buffer_get (buffer, &pair, scale, format, pixels, bpp * 2, GEGL_ABYSS_NONE);
        memcpy (out_buf, pixels, bpp);
      }
    else
      gegl_buffer_get (buffer, rect, scale, format, out_buf, out_stride, GEGL_ABYSS_NONE);
  }
}

void
gimp_next_projection_read_rgba8_scaled (GimpImage           *image,
                                        const GeglRectangle *rect,
                                        gdouble              scale,
                                        guchar              *out_buf,
                                        gint                 out_stride)
{
  GimpPickable       *projection = GIMP_PICKABLE (gimp_image_get_projection (image));
  const Babl         *dst_format = babl_format ("R'G'B'A u8");
  const Babl         *work_format = babl_format ("R'G'B'A float");
  GimpColorTransform *transform = get_display_srgb_transform (image, work_format, dst_format);

  if (transform && rect && rect->width > 0 && rect->height > 0)
    {
      gint               work_stride = rect->width * 4 * (gint) sizeof (gfloat);
      g_autofree guchar *work_buf = g_malloc ((gsize) work_stride * rect->height);
      gint               y;

      /* Keep the working space intact until the explicit ICC transform,
       * just as in the full-precision sampler.
       */
      read_projection_pixels (image, projection, rect, scale,
                              babl_format_with_space ("R'G'B'A float",
                                                      gimp_image_get_layer_format (image, TRUE)),
                              work_buf, work_stride);
      for (y = 0; y < rect->height; y++)
        gimp_color_transform_process_pixels (transform,
                                             work_format,
                                             work_buf + (gsize) y * work_stride,
                                             dst_format,
                                             out_buf + (gsize) y * out_stride,
                                             (gsize) rect->width);
    }
  else
    read_projection_pixels (image, projection, rect, scale, dst_format, out_buf, out_stride);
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
