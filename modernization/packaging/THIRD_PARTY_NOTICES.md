# GIMP-next 1.0.0 — Third-Party Notices, Licensing & Bill of Materials

## Attribution & Non-Endorsement

**GIMP-next** is an independent derivative modernization workbench built atop the untouched upstream **GIMP 3.2.8** image-editing engine (`upstream/gimp-3.2.8`, upstream git revision `7addd2b`, release year 2026). GIMP-next credits the GIMP, GEGL, babl, GNOME, and Tauri communities for their open-source foundations and does not imply official endorsement by the GIMP project or the GNOME Foundation.

## Corresponding Source & Modification Notice

- **Repository & Corresponding Source:** `https://github.com/TheMarco/GIMP-next`
- **Upstream Baseline Tag:** `upstream/gimp-3.2.8` (commit `fa88351`, zero upstream GIMP C/C++ source files modified; only 10 narrow Meson build files `+40/−7` lines for macOS Homebrew `gexiv2-0.16` discovery and the opt-in `-Dmodernization-harness=false` switch)
- **Modifications Date:** December 2026 — all application code resides strictly under `modernization/`, `.github/workflows/modernization-ci.yml`, `GIMP-Application-Design.md`, and `README-GIMP-NEXT.md`.
- **License of GIMP-next C Worker & Modernization Tests:** GNU General Public License v3.0 or later (`GPL-3.0-or-later`), see `COPYING` in the repository root and bundled in `GIMP-next.app/Contents/Resources/COPYING`.

## Component Bill of Materials (BOM)

| Component | Version / Pin | License | Role in GIMP-next |
|---|---|---|---|
| **GIMP Core (`app/`)** | `3.2.8` (`upstream/gimp-3.2.8`) | `GPL-3.0-or-later` | Authoritative document model, XCF I/O, undo stack, paint cores, live filters, link layers, paths |
| **GIMP Libraries (`libgimpbase`, `libgimpcolor`, `libgimpconfig`, `libgimpmath`, `libgimpmodule`, `libgimpthumb`)** | `3.2.8` | `LGPL-3.0-or-later` | Core data types, ICC color management, config serialization, bundled in `Contents/Frameworks/` |
| **GEGL** | `0.4.72` (Homebrew runtime) | `LGPL-3.0-or-later` / `GPL-3.0-or-later` ops | Non-destructive image graph, tile cache, PNG/JPEG/WebP/TIFF codecs, live filters |
| **babl** | `0.1.128` (Homebrew runtime) | `LGPL-3.0-or-later` | Pixel format & color-space conversion engine |
| **Little CMS (`lcms2`)** | `2.20` (Homebrew runtime) | `MIT` | Unbounded float ICC profile transforms (`Adobe RGB (1998)` ↔ `sRGB`, gamut detection) |
| **GLib / GIO / GObject / JSON-GLib / gdk-pixbuf / Cairo / Pango / HarfBuzz / FreeType / Fontconfig** | Homebrew macOS arm64 system libs | `LGPL-2.1-or-later` / `MIT` / `FTL` | Runtime object system, JSON framing, text layout (`GimpTextLayer`), vector rasterization (zero GTK/GDK3 linked in `gimp-next-worker`) |
| **gexiv2 / Exiv2 / libmypaint / libarchive** | Homebrew macOS arm64 system libs | `GPL-2.0-or-later` / `ISC` / `BSD-2-Clause` | Image metadata, MyPaint brush support, archive handling |
| **Tauri 2 (`tauri`, `tauri-build`, `tauri-plugin-dialog`)** | `2.12.7` / `2.6.0` | `Apache-2.0` OR `MIT` | Native macOS WKWebView desktop host, IPC binary frames, native file dialogs |
| **Rust Host Dependencies (`serde`, `serde_json`, `wry`, `tao`)** | Pinned in `Cargo.lock` | `Apache-2.0` OR `MIT` | Protocol validation, crash recovery (SHA-256), recipes, opt-in loopback assist broker, async batch runner |
| **React / ReactDOM / Vite / TypeScript** | `react 19`, `vite 6`, `typescript 5.7` (pinned in `pnpm-lock.yaml`) | `MIT` / `Apache-2.0` | Accessible workbench UI, WebGL2 tile viewport, keyboard tree & native dialogs |
| **Bundled GIMP Brushes & Default Data** | GIMP `3.2.8` `data/` | `CC0-1.0` (per upstream `LICENSE`) | Default brushes, dynamics, gradients, palettes |
| **Optional Local AI Models (M6)** | **None bundled** | User-supplied | Zero model weights are shipped or downloaded by GIMP-next. Optional local ComfyUI endpoints are disabled by default (`enabled: false`). |

## Distribution Notes

- The standalone macOS bundle (`GIMP-next.app`) includes copies of `COPYING`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, and `RECOVERY_AND_COMPATIBILITY_GUIDE.md` inside `Contents/Resources/`.
- Complete build scripts (`modernization/packaging/build_macos_release.sh`), Meson build definitions (`modernization/adapter/meson.build`), frozen schemas (`modernization/protocol/schemas/`), and pinned lockfiles (`Cargo.lock`, `pnpm-lock.yaml`) accompany every release tag.
