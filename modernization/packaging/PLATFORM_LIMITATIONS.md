# GIMP-next M4 Public Alpha — Platform Support & Published Limitations

**Engine baseline:** GIMP 3.2.8 (`upstream/gimp-3.2.8`, zero upstream files modified) · **Desktop shell:** Tauri 2 + React/TypeScript/WebGL2 + thin Rust host + zero-GTK C worker (`gimp-next-worker`).

## Platform Verification Matrix

| Platform | Architecture | Native C Worker | Desktop Shell & Bundle | Status in M4 |
|---|---|---|---|---|
| **macOS** | Apple Silicon (`arm64`) | Verified (`_build-ref`, zero GTK/GDK, Apple Clang) | Verified (`pnpm tauri build --debug --no-bundle`, launch smoke test, `cargo test`) | **Primary verified alpha target** |
| **Linux** | `x86_64` (WebKitGTK) | Meson build & tests defined in `.github/workflows/modernization-ci.yml` | Tauri 2 build defined in CI | **CI-defined · interactive WebKitGTK QA pending** |
| **Windows** | `x86_64` (WebView2) | MSYS2/UCRT64 Meson build target planned | Tauri 2 WebView2 build defined in CI | **CI-defined · interactive WebView2 & Win32 fsync QA pending** |

## Declared M4 Alpha Tool & Feature Subset

- **Project storage:** Native GIMP 3.2.8 XCF via `gimp-next-worker` (atomic sibling temp + `fsync` + rename). Protected-open documents (`missing GEGL ops` / compatibility issues) block ordinary `Save` and require explicit `Save Converted Copy`. Imported rasters (`.png`, `.jpg`, `.webp`) never implicitly overwrite source rasters.
- **Editing tools:** Move (`V` + Arrow 1/10 px nudges), Rectangle Select (`M`), Contiguous Select (`W`) + one-step `Mask Background`, Crop (`C`, non-destructive default + explicit permanent trim option), Paintbrush (`B`), Eraser (`E`, prompts before adding alpha to opaque layers), Pencil (`P`), Authoritative Eyedropper (`I`, excludes inspection backdrops and reports working-space RGB + sRGB Hex + out-of-gamut flag), Live Editable Type (`T`), Hand (`H`/Space), Zoom (`Z`).
- **Live non-destructive effects:** `gegl:gaussian-blur`, `gegl:exposure`, `gegl:levels`, `gegl:unsharp-mask` with live preview, Hold-to-Compare, Apply/Cancel, Revise, Bypass, Remove, and XCF round-trip.
- **Export & inspection:** View-only WebGL2 inspection backdrops (Checkerboard, White, Black, Dark Garment) excluded from authoritative export; PNG (8/16-bit with `pHYs` DPI metadata), JPEG (matted), WebP (alpha).
- **Recovery (W5) & Compatibility (W6):** Private SHA-256 verified XCF recovery checkpoints with external-change detection (`Open Both` comparison); layer-grouped Compatibility Report flagging unfaithful composites.

## Published Alpha Limitations (Scheduled for M5–M8)

1. **Color management:** Working precision up to `32-bit float` and embedded ICC profiles (e.g., `Adobe RGB (1998)`) are preserved end-to-end and converted once to display sRGB via lcms2. Wide-gamut Display P3 WebView targeting and CMYK soft-proofing are deferred to M5+.
2. **Retained transforms & smart assets (A04):** Linked/smart-object retained scale round-trip (`20% → 100%`) is scheduled for M5.
3. **Export recipes & batch variants (W3 / A06):** Scheduled for M5.
4. **Vector paths, clone/heal, and curves spline editor:** Scheduled for M5.
5. **Optional local AI masked repair (W4 / A12):** Scheduled for M6 behind an explicit capability flag.
6. **Hardware & assistive QA:** Physical pressure tablet testing across platforms, VoiceOver/NVDA/Orca screen-reader audits, and IME composition QA remain manual release gates before M8 Beta.
