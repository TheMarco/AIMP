#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Packages a self-contained, verified macOS arm64 AIMP 1.0.0 release bundle
# (AI Image Manipulation Program — GPL-3.0-or-later fork of GNU GIMP 3.2.8)
# with zero-GTK gimp-next-worker, relocated libgimp* frameworks, compliance notices,
# SHA-256 checksums, Bill of Materials JSON, and live standalone A15 verification.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD_DIR="$(cd "${1:-${REPO_ROOT}/_build-ref}" && pwd)"
VERSION="1.0.0"
ARCH="$(uname -m)"
DIST_NAME="AIMP-${VERSION}-macos-${ARCH}"
OUT_DIR="${BUILD_DIR}/release/${DIST_NAME}"
APP_DIR="${OUT_DIR}/AIMP.app"
DESKTOP_DIR="${REPO_ROOT}/modernization/desktop"

echo "==> [1/6] Building zero-GTK gimp-next-worker in ${BUILD_DIR}"
ninja -C "${BUILD_DIR}" modernization/adapter/gimp-next-worker

WORKER_SRC="${BUILD_DIR}/modernization/adapter/gimp-next-worker"
if otool -L "${WORKER_SRC}" | grep -iE 'lib(gtk|gdk)-'; then
  echo "ERROR: gimp-next-worker unexpectedly links GTK/GDK3!" >&2
  exit 1
fi
echo "    Verified zero GTK/GDK3 linkage in ${WORKER_SRC}"

echo "==> [2/6] Building optimized release Tauri 2 desktop binary"
(cd "${DESKTOP_DIR}" && pnpm tauri build --no-bundle)
DESKTOP_SRC="${DESKTOP_DIR}/src-tauri/target/release/gimp-next-desktop"
if [[ ! -f "${DESKTOP_SRC}" ]]; then
  echo "ERROR: Release binary missing at ${DESKTOP_SRC}" >&2
  exit 1
fi

echo "==> [3/6] Assembling self-contained ${APP_DIR}"
rm -rf "${OUT_DIR}"
mkdir -p \
  "${APP_DIR}/Contents/MacOS" \
  "${APP_DIR}/Contents/Frameworks" \
  "${APP_DIR}/Contents/Resources"

cp "${DESKTOP_SRC}" "${APP_DIR}/Contents/MacOS/gimp-next-desktop"
cp "${WORKER_SRC}" "${APP_DIR}/Contents/MacOS/gimp-next-worker"
chmod 755 "${APP_DIR}/Contents/MacOS/gimp-next-desktop" "${APP_DIR}/Contents/MacOS/gimp-next-worker"

if [[ -f "${REPO_ROOT}/modernization/macos-helper/aimp_macos_helper.swift" ]]; then
  echo "==> Compiling native Apple Vision / Metal helper (aimp-macos-helper)"
  swiftc -O -framework Vision -framework CoreImage -framework CoreGraphics -framework ImageIO -framework AppKit \
    "${REPO_ROOT}/modernization/macos-helper/aimp_macos_helper.swift" \
    -o "${BUILD_DIR}/modernization/aimp-macos-helper"
  cp "${BUILD_DIR}/modernization/aimp-macos-helper" "${APP_DIR}/Contents/MacOS/aimp-macos-helper"
  chmod 755 "${APP_DIR}/Contents/MacOS/aimp-macos-helper"
fi

GIMP_LIBS=(
  "libgimpbase/libgimpbase-3.0.0.dylib"
  "libgimpcolor/libgimpcolor-3.0.0.dylib"
  "libgimpconfig/libgimpconfig-3.0.0.dylib"
  "libgimpmath/libgimpmath-3.0.0.dylib"
  "libgimpmodule/libgimpmodule-3.0.0.dylib"
  "libgimpthumb/libgimpthumb-3.0.0.dylib"
)

for rel in "${GIMP_LIBS[@]}"; do
  src="${BUILD_DIR}/${rel}"
  base="$(basename "${rel}")"
  cp "${src}" "${APP_DIR}/Contents/Frameworks/${base}"
  chmod 755 "${APP_DIR}/Contents/Frameworks/${base}"
done

# Rewrite worker and internal libgimp* rpaths so GIMP-next.app runs without _build-ref
install_name_tool -add_rpath "@executable_path/../Frameworks" "${APP_DIR}/Contents/MacOS/gimp-next-worker" 2>/dev/null || true
for dylib in "${APP_DIR}/Contents/Frameworks/"libgimp*-3.0.0.dylib; do
  install_name_tool -add_rpath "@loader_path" "${dylib}" 2>/dev/null || true
  # Strip build-tree rpaths if present so standalone resolution is forced through Frameworks/
  while IFS= read -r rp; do
    if [[ "${rp}" == *"${BUILD_DIR}"* ]]; then
      install_name_tool -delete_rpath "${rp}" "${dylib}" 2>/dev/null || true
    fi
  done < <(otool -l "${dylib}" | awk '/cmd LC_RPATH/{getline; getline; print $2}')
done
while IFS= read -r rp; do
  if [[ "${rp}" == *"${BUILD_DIR}"* ]]; then
    install_name_tool -delete_rpath "${rp}" "${APP_DIR}/Contents/MacOS/gimp-next-worker" 2>/dev/null || true
  fi
done < <(otool -l "${APP_DIR}/Contents/MacOS/gimp-next-worker" | awk '/cmd LC_RPATH/{getline; getline; print $2}')

# Copy resources, icon, licenses, and recovery guidance
cp "${DESKTOP_DIR}/src-tauri/icons/icon.png" "${APP_DIR}/Contents/Resources/icon.png"
if [[ -f "${DESKTOP_DIR}/src-tauri/icons/AppIcon.icns" ]]; then
  cp "${DESKTOP_DIR}/src-tauri/icons/AppIcon.icns" "${APP_DIR}/Contents/Resources/AppIcon.icns"
fi
cp "${REPO_ROOT}/COPYING" "${APP_DIR}/Contents/Resources/COPYING"
cp "${REPO_ROOT}/LICENSE" "${APP_DIR}/Contents/Resources/LICENSE"
cp "${REPO_ROOT}/modernization/packaging/THIRD_PARTY_NOTICES.md" "${APP_DIR}/Contents/Resources/THIRD_PARTY_NOTICES.md"
cp "${REPO_ROOT}/modernization/packaging/RECOVERY_AND_COMPATIBILITY_GUIDE.md" "${APP_DIR}/Contents/Resources/RECOVERY_AND_COMPATIBILITY_GUIDE.md"
cp "${REPO_ROOT}/modernization/packaging/PLATFORM_LIMITATIONS.md" "${APP_DIR}/Contents/Resources/PLATFORM_LIMITATIONS.md"

cat > "${APP_DIR}/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>AIMP</string>
  <key>CFBundleExecutable</key>
  <string>gimp-next-desktop</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>org.aimp.studio</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>AIMP</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key>
      <string>AIMP / GIMP Project</string>
      <key>CFBundleTypeRole</key>
      <string>Editor</string>
      <key>LSHandlerRank</key>
      <string>Owner</string>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>xcf</string>
      </array>
    </dict>
    <dict>
      <key>CFBundleTypeName</key>
      <string>Photoshop Document</string>
      <key>CFBundleTypeRole</key>
      <string>Editor</string>
      <key>LSHandlerRank</key>
      <string>Alternate</string>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>psd</string>
      </array>
    </dict>
    <dict>
      <key>CFBundleTypeName</key>
      <string>Raster &amp; HDR Images</string>
      <key>CFBundleTypeRole</key>
      <string>Editor</string>
      <key>LSHandlerRank</key>
      <string>Alternate</string>
      <key>CFBundleTypeExtensions</key>
      <array>
        <string>png</string>
        <string>jpg</string>
        <string>jpeg</string>
        <string>webp</string>
        <string>heic</string>
        <string>heif</string>
        <string>tif</string>
        <string>tiff</string>
        <string>hdr</string>
        <string>svg</string>
        <string>pdf</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
EOF

echo "==> [4/6] Ad-hoc signing relocated macOS arm64 bundle"
codesign --force --deep --sign - "${APP_DIR}"

echo "==> [5/6] Verifying standalone bundle (DYLD_LIBRARY_PATH unset) via A15 offline W1+W3 smoke"
if otool -L "${APP_DIR}/Contents/MacOS/gimp-next-worker" | grep -iE 'lib(gtk|gdk)-'; then
  echo "ERROR: Bundled worker links GTK/GDK3!" >&2
  exit 1
fi
env -u DYLD_LIBRARY_PATH -u LD_LIBRARY_PATH \
  python3 "${REPO_ROOT}/modernization/tests/test_m4_smoke_a15.py" \
  "${APP_DIR}/Contents/MacOS/gimp-next-worker" \
  "${APP_DIR}/Contents/MacOS/gimp-next-desktop"

echo "==> [6/6] Archiving tarball, drag-to-Applications .dmg, SHA256SUMS.txt, and RELEASE_BOM.json"
TARBALL="${BUILD_DIR}/release/${DIST_NAME}.tar.gz"
tar -C "${OUT_DIR}" -czf "${TARBALL}" AIMP.app

DMG_PATH="${BUILD_DIR}/release/${DIST_NAME}.dmg"
DMG_STAGE="${BUILD_DIR}/release/dmg-stage-${DIST_NAME}"
rm -rf "${DMG_STAGE}" "${DMG_PATH}"
mkdir -p "${DMG_STAGE}"
cp -R "${APP_DIR}" "${DMG_STAGE}/AIMP.app"
ln -s /Applications "${DMG_STAGE}/Applications"
hdiutil create -volname "AIMP ${VERSION}" -srcfolder "${DMG_STAGE}" -ov -format UDZO "${DMG_PATH}" >/dev/null
rm -rf "${DMG_STAGE}"

(
  cd "${BUILD_DIR}/release"
  shasum -a 256 \
    "${DIST_NAME}.tar.gz" \
    "${DIST_NAME}.dmg" \
    "${DIST_NAME}/AIMP.app/Contents/MacOS/gimp-next-desktop" \
    "${DIST_NAME}/AIMP.app/Contents/MacOS/gimp-next-worker" \
    > "${OUT_DIR}/SHA256SUMS.txt"
  shasum -a 256 -c "${OUT_DIR}/SHA256SUMS.txt"
)

GIT_REV="$(git -C "${REPO_ROOT}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
RUST_VER="$(rustc --version)"
CLANG_VER="$(cc --version | head -n 1)"
NODE_VER="$(node --version)"

python3 - "${OUT_DIR}/RELEASE_BOM.json" "${VERSION}" "${ARCH}" "${GIT_REV}" "${RUST_VER}" "${CLANG_VER}" "${NODE_VER}" "${APP_DIR}" <<'PY'
import json, subprocess, sys
from pathlib import Path
out, ver, arch, rev, rust, clang, node, app_dir = sys.argv[1:9]
dylibs = subprocess.check_output(["otool", "-L", f"{app_dir}/Contents/MacOS/gimp-next-worker"], text=True).splitlines()[1:]
bom = {
    "product": "AIMP",
    "fullName": "AI Image Manipulation Program",
    "license": "GPL-3.0-or-later",
    "version": ver,
    "identifier": "org.aimp.studio",
    "platform": f"macos-{arch}",
    "upstreamBaseline": "upstream/gimp-3.2.8",
    "gitRevision": rev,
    "gtkLinkedInWorker": False,
    "protocolVersion": 1,
    "commandCount": 84,
    "toolchain": {"rustc": rust, "cc": clang, "node": node},
    "workerDylibDependencies": [line.strip().split(" (")[0] for line in dylibs],
    "bundledNotices": [
        "Contents/Resources/COPYING",
        "Contents/Resources/LICENSE",
        "Contents/Resources/THIRD_PARTY_NOTICES.md",
        "Contents/Resources/RECOVERY_AND_COMPATIBILITY_GUIDE.md",
        "Contents/Resources/PLATFORM_LIMITATIONS.md",
    ],
}
Path(out).write_text(json.dumps(bom, indent=2) + "\n", encoding="utf-8")
PY

echo "RELEASE_BUNDLE_VERIFIED: ${TARBALL} + ${DMG_PATH}"
