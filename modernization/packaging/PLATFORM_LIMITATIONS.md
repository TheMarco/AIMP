# NeuralChroma 1.2.0 — Platform Support, Feature Matrix & Published Limitations

**Engine baseline:** GIMP 3.2.8 (`upstream/gimp-3.2.8`, zero upstream GIMP C/C++ source files modified; narrow Meson build hooks only) · **Desktop shell:** Tauri 2 (`1.2.0`, `org.neuralchroma.studio`) + React/TypeScript/WebGL2 + thin Rust host + zero-GTK C worker (`gimp-next-worker`, Protocol v1).

## 1. Platform & WebView Support Matrix

| Platform | Architecture | WebView Runtime | Native C Worker | Desktop Shell & Verification Status |
|---|---|---|---|---|
| **macOS** | Apple Silicon (`arm64`, macOS 13+) | WKWebView (system) | Verified (`_build-ref`, Apple Clang, zero GTK/GDK3 linkage) | **Primary verified RC target** (`24/24` Meson modernization tests, `26/26` Rust tests, A11, A15 W1+W3 clean-profile smoke, F0/F2/F5/F6 benchmarks) |
| **Linux** | `x86_64` (Ubuntu 22.04+ / Debian 12+) | WebKitGTK 4.1 | Meson build & zero-GTK adapter supported (CI-defined) | **CI UI/Rust verified · interactive WebKitGTK & tablet QA pending hardware run** |
| **Windows** | `x86_64` (Windows 10/11) | Microsoft Edge WebView2 | MSYS2/UCRT64 Meson build target planned | **CI UI/Rust verified · native Win32 worker & `FlushFileBuffers` QA pending hardware run** |

## 2. XCF, PSD & PSB Compatibility & Tested Codecs / Live Filters

- **XCF producer & round-trip compatibility:** Full read/write native GIMP 3.2.8 XCF (including 8/16/32-bit precision, embedded ICC profiles such as `Adobe RGB (1998)`, layer groups, layer masks, live text layers, native `GimpLinkLayer` retained transforms, native `GimpPath` vector paths, and live non-destructive filters). Verified bi-directionally with stock `_build-ref/app/gimp-console-3.2`.
- **Photoshop `.psd` & Large Document `.psb` layered compatibility:** Full read & write support for layered 8-bit and 16-bit (`8BIMLr16`) `.psd` and 64-bit `.psb` files (up to `300,000 × 300,000 px`), preserving discrete layers, nested layer groups (`8BIMlsct`/`lsdk`), layer masks (channel `-2`), clipping masks, blend modes, opacity, visibility, UTF-16BE Unicode layer names (`8BIMluni`), DPI (`1005`), PackBits RLE & ZIP/ZIP-Predicted decompression (read), RGB/Grayscale/CMYK modes (read), and merged composite fallback.
- **Protected-open safety (W6 / A13):** Files referencing missing GEGL operations or unfaithful dependencies open in Protected mode: ordinary `Save` refuses with `PROTECTED_DOCUMENT`, presenting a layer-grouped Compatibility Report and explicit `Save Converted Copy` or `Close` exits.
- **Tested raster codecs (`session.inventory`):** `xcf` (`gimp:xcf`), `png` (`gegl:png`, 8/16-bit + `pHYs` DPI), `jpeg` (`gegl:jpg`, sRGB + matte), `webp` (`gegl:webp`, alpha), `tiff` (`gegl:tiff`, 8/16-bit + DPI + alpha).
- **Tested native live non-destructive filters:** `gegl:gaussian-blur`, `gegl:exposure`, `gegl:levels`, `gegl:unsharp-mask`, `gimp:curves` (`GimpCurvesConfig`).

## 3. Frozen Persisted Schemas & Upgrade / Downgrade Policy (M8)

All 5 persisted/wire schemas are frozen under `modernization/protocol/schemas/` (JSON Schema Draft 2020-12):
1. `protocol-v1.schema.json` (69 commands, verified live against `session.commands` and Rust allowlist)
2. `workspace-prefs-v1.schema.json` (`schemaVersion: 1`, theme, locale `system|en|es|de`, dock layout, recents)
3. `export-recipe-v1.schema.json` (W3/A06 recipes with explicit native ID binding & portable JSON export)
4. `recovery-manifest-v1.schema.json` (W5 SHA-256 verified generation checkpoints & external-save detection)
5. `assist-config-v1.schema.json` (**M6 Disposition:** remains strictly opt-in behind `enabled: false` default and loopback-only HTTP validation)

- **Upgrade & Downgrade:** Legacy pre-RC settings files missing `schemaVersion` or `locale` migrate automatically on load without data loss. Newer future-version settings files with extra keys load safely without crashing (`additionalProperties: true`). Unparseable corrupt JSON files are preserved as `.corrupt` backups before reverting to safe defaults.
- **Channel & Profile Isolation:** Development (`dev`), Beta (`beta`), RC (`rc`), and Stable (`stable`) channels isolate their settings and recovery directories (`channel-<name>` or `GIMP_NEXT_CONFIG_DIR`) and never touch stock GIMP's `~/.config/GIMP/3.0` profile.
- **Safe Mode:** Passing `--safe-mode` or `GIMP_NEXT_SAFE_MODE=1`—or experiencing 2 consecutive unclean launches—activates Safe Mode automatically, pausing optional local assistance and loading conservative dock defaults while preserving all saved preferences and recovery checkpoints untouched.

## 4. Published Limitations & Out-of-Scope Items for 1.0

1. **Legacy Script-Fu / third-party GIMP 2.x/3.x plugins:** Not executed inside the zero-GTK worker; open projects requiring legacy plugins in stock GIMP 3.2.8 (side-by-side coexistence verified by A15).
2. **Wide-gamut Display P3 WebView presentation & CMYK soft-proofing:** High-precision working spaces (e.g. 16-bit Adobe RGB) are preserved end-to-end in GIMP/GEGL/lcms2 and converted once for display/sRGB export (`color.sample` flags out-of-sRGB-gamut colors); native Display P3 WebGL presentation and CMYK soft-proofing are scheduled beyond 1.0.
3. **Interactive hardware & assistive QA (manual release gates):** Physical pressure/tilt stylus calibration across macOS/Linux/Windows, VoiceOver/NVDA/Orca screen-reader walkthroughs, live third-party ComfyUI checkpoint runs, and Linux WebKitGTK / Windows WebView2 interactive smoke tests remain manual QA gates before non-macOS stable promotion.
