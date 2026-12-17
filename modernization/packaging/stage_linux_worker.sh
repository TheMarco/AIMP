#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Stages a self-contained zero-GTK gimp-next-worker + shared libs + GEGL/Babl plugins
# into modernization/desktop/src-tauri/resources/worker for Linux .AppImage and .deb bundles.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD_DIR="$(cd "${1:-${REPO_ROOT}/_build-linux}" && pwd)"
STAGE_DIR="${2:-${REPO_ROOT}/modernization/desktop/src-tauri/resources/worker}"
DEPS_PREFIX="${3:-/opt/neuralchroma-deps}"

WORKER_SRC="${BUILD_DIR}/modernization/adapter/gimp-next-worker"
if [[ ! -f "${WORKER_SRC}" ]]; then
  echo "ERROR: gimp-next-worker not found at ${WORKER_SRC}" >&2
  exit 1
fi

if ldd "${WORKER_SRC}" | grep -iE 'lib(gtk|gdk)-'; then
  echo "ERROR: Linux gimp-next-worker unexpectedly links GTK/GDK3!" >&2
  exit 1
fi

rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}/lib" "${STAGE_DIR}/gegl-0.4" "${STAGE_DIR}/babl-0.1"

cp "${WORKER_SRC}" "${STAGE_DIR}/gimp-next-worker"
chmod 755 "${STAGE_DIR}/gimp-next-worker"

# Copy GEGL and Babl plugin modules from DEPS_PREFIX/lib (avoid matching include/babl-0.1 headers!)
GEGL_MODS="$(find "${DEPS_PREFIX}/lib" -type d -name 'gegl-0.4' 2>/dev/null | head -n 1 || true)"
BABL_MODS="$(find "${DEPS_PREFIX}/lib" -type d -name 'babl-0.1' 2>/dev/null | head -n 1 || true)"
if [[ -n "${GEGL_MODS}" && -d "${GEGL_MODS}" ]]; then
  cp -a "${GEGL_MODS}/"*.so "${STAGE_DIR}/gegl-0.4/" 2>/dev/null || true
fi
if [[ -n "${BABL_MODS}" && -d "${BABL_MODS}" ]]; then
  cp -a "${BABL_MODS}/"*.so "${STAGE_DIR}/babl-0.1/" 2>/dev/null || true
fi
echo "Copied $(ls "${STAGE_DIR}/babl-0.1"/*.so 2>/dev/null | wc -l) babl plugins and $(ls "${STAGE_DIR}/gegl-0.4"/*.so 2>/dev/null | wc -l) gegl plugins"

# Explicitly copy built libgimp*.so* from BUILD_DIR first (their Meson relative RPATH breaks after copying worker)
for so in "${BUILD_DIR}"/libgimp*/libgimp*-3.0.so*; do
  if [[ -f "${so}" ]]; then
    cp -a "${so}" "${STAGE_DIR}/lib/"
  fi
done

# Collect portable non-glibc shared libraries needed by worker + modules
python3 - "${STAGE_DIR}" "${BUILD_DIR}" "${DEPS_PREFIX}" <<'PY'
import os, re, shutil, subprocess, sys
from pathlib import Path

stage = Path(sys.argv[1])
build_dir = Path(sys.argv[2])
deps_prefix = Path(sys.argv[3])
lib_dir = stage / "lib"

# Keep core glibc/desktop runtime libraries linked from the host OS; bundle GIMP/GEGL/Babl & image libs
SYSTEM_SKIP_PREFIXES = (
    "linux-vdso",
    "ld-linux",
    "libc.so",
    "libm.so",
    "libdl.so",
    "librt.so",
    "libpthread.so",
    "libresolv.so",
    "libgcc_s.so",
    "libstdc++.so",
    "libglib-2.0.so",
    "libgobject-2.0.so",
    "libgio-2.0.so",
    "libgmodule-2.0.so",
    "libpcre",
    "libffi.so",
    "libmount.so",
    "libblkid.so",
    "libselinux.so",
    "libz.so",
    "libX11.so",
    "libxcb",
    "libGL",
    "libEGL",
    "libdrm",
    "libwayland",
    "libfontconfig",
    "libfreetype",
    "libexpat",
    "libdbus",
    "libsystemd",
)

def should_bundle(soname: str, path: str) -> bool:
    if path.startswith(str(build_dir)) or path.startswith(str(deps_prefix)):
        return True
    if any(soname.startswith(p) for p in SYSTEM_SKIP_PREFIXES):
        return False
    # Bundle GIMP, GEGL, Babl, JSON-GLib, GExiv2, Exiv2, AppStream, LCMS2, MyPaint, Archive, RSVG, image codecs
    for allow in (
        "libgimp", "libgegl", "libbabl", "libjson-glib", "libgexiv2", "libexiv2",
        "libappstream", "libxmlb", "libyaml", "libfyaml", "libstemmer",
        "liblcms2", "libmypaint", "libarchive", "libraw", "libheif", "libwebp",
        "libopenjp2", "libjxl", "libtiff", "libIlm", "libOpenEXR", "libImath",
    ):
        if soname.startswith(allow):
            return True
    return False

ld_env = os.environ.copy()
extra_ld = [str(lib_dir)]
for d in sorted(build_dir.glob("libgimp*")):
    if d.is_dir():
        extra_ld.append(str(d))
for d in [deps_prefix / "lib", deps_prefix / "lib/x86_64-linux-gnu", deps_prefix / "lib64"]:
    if d.is_dir():
        extra_ld.append(str(d))
ld_env["LD_LIBRARY_PATH"] = ":".join(extra_ld + ([ld_env["LD_LIBRARY_PATH"]] if ld_env.get("LD_LIBRARY_PATH") else []))

queue = [stage / "gimp-next-worker"]
queue.extend(sorted(lib_dir.glob("*.so*")))
queue.extend(sorted((stage / "gegl-0.4").glob("*.so")))
queue.extend(sorted((stage / "babl-0.1").glob("*.so")))
seen = set()
bundled = {p.name for p in lib_dir.glob("*.so*")}

while queue:
    elf = queue.pop(0)
    k = str(elf.resolve())
    if k in seen or not elf.is_file():
        continue
    seen.add(k)
    out = subprocess.check_output(["ldd", str(elf)], env=ld_env, text=True, stderr=subprocess.DEVNULL)
    for line in out.splitlines():
        m = re.match(r"\s*(\S+)\s*=>\s*(\S+)", line)
        if not m:
            continue
        soname, resolved = m.group(1), m.group(2)
        if resolved == "not" or not os.path.isfile(resolved):
            continue
        if not should_bundle(soname, resolved):
            continue
        dst = lib_dir / soname
        if soname not in bundled:
            shutil.copy2(os.path.realpath(resolved), dst)
            os.chmod(dst, 0o755)
            bundled.add(soname)
            queue.append(dst)

print(f"Staged {len(bundled)} portable Linux shared libraries into {lib_dir}")
PY

patchelf --force-rpath --set-rpath '$ORIGIN/lib' "${STAGE_DIR}/gimp-next-worker"
for so in "${STAGE_DIR}/lib/"*.so*; do
  [[ -f "${so}" ]] && patchelf --force-rpath --set-rpath '$ORIGIN' "${so}" 2>/dev/null || true
done
for mod in "${STAGE_DIR}/gegl-0.4/"*.so "${STAGE_DIR}/babl-0.1/"*.so; do
  [[ -f "${mod}" ]] && patchelf --force-rpath --set-rpath '$ORIGIN/../lib' "${mod}" 2>/dev/null || true
done

echo "==> Verifying zero missing shared libraries on staged Linux worker (LD_LIBRARY_PATH cleared)"
if env -u LD_LIBRARY_PATH ldd "${STAGE_DIR}/gimp-next-worker" | grep -q "not found"; then
  echo "ERROR: Unresolved shared library dependency in staged gimp-next-worker:" >&2
  env -u LD_LIBRARY_PATH ldd "${STAGE_DIR}/gimp-next-worker" | grep "not found" >&2
  exit 1
fi
for so in "${STAGE_DIR}/lib/"*.so*; do
  if [[ -f "${so}" ]] && env -u LD_LIBRARY_PATH ldd "${so}" 2>/dev/null | grep -q "not found"; then
    echo "ERROR: Unresolved shared library dependency in ${so}:" >&2
    env -u LD_LIBRARY_PATH ldd "${so}" | grep "not found" >&2
    exit 1
  fi
done

echo "==> Smoke-testing staged Linux worker (LD_LIBRARY_PATH cleared)"
env -u LD_LIBRARY_PATH \
  GEGL_PATH="${STAGE_DIR}/gegl-0.4" \
  BABL_PATH="${STAGE_DIR}/babl-0.1" \
  python3 - "${STAGE_DIR}/gimp-next-worker" <<'PY'
import json, struct, subprocess, sys

worker = sys.argv[1]
proc = subprocess.Popen([worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
payload = json.dumps({"protocol": 1, "requestId": "smoke-1", "session": "smoke", "command": "session.ping", "arguments": {}}).encode("utf-8")
proc.stdin.write(struct.pack("<II", len(payload), 0) + payload)
proc.stdin.flush()
hdr = proc.stdout.read(8)
assert len(hdr) == 8, f"worker exited early: {proc.stderr.read().decode(errors='replace')}"
jlen, blen = struct.unpack("<II", hdr)
resp = json.loads(proc.stdout.read(jlen).decode("utf-8"))
if blen:
    proc.stdout.read(blen)
proc.stdin.close()
proc.wait(timeout=10)
assert resp.get("ok") is True, f"unexpected ping response: {resp}"
print("LINUX_STAGED_WORKER_SMOKE_PASS:", resp.get("data"))
PY
