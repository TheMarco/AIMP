#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Stages a self-contained zero-GTK gimp-next-worker.exe + all UCRT64 & libgimp DLLs +
# GEGL/Babl plugin modules into modernization/desktop/src-tauri/resources/worker
# for Windows .msi and .exe (NSIS) installers. Runs inside MSYS2 UCRT64 shell.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD_DIR="$(cd "${1:-${REPO_ROOT}/_build-win}" && pwd)"
STAGE_DIR="${2:-${REPO_ROOT}/modernization/desktop/src-tauri/resources/worker}"

WORKER_SRC="${BUILD_DIR}/modernization/adapter/gimp-next-worker.exe"
if [[ ! -f "${WORKER_SRC}" ]]; then
  echo "ERROR: gimp-next-worker.exe not found at ${WORKER_SRC}" >&2
  exit 1
fi

if objdump -p "${WORKER_SRC}" | grep -iE 'DLL Name:.*lib(gtk|gdk)-'; then
  echo "ERROR: Windows gimp-next-worker.exe unexpectedly links GTK/GDK3!" >&2
  exit 1
fi

rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}/gegl-0.4" "${STAGE_DIR}/babl-0.1"

cp "${WORKER_SRC}" "${STAGE_DIR}/gimp-next-worker.exe"

# Copy GEGL and Babl plugin DLL modules + Fontconfig defaults from UCRT64
if [[ -d /ucrt64/lib/gegl-0.4 ]]; then
  cp /ucrt64/lib/gegl-0.4/*.dll "${STAGE_DIR}/gegl-0.4/" 2>/dev/null || true
fi
if [[ -d /ucrt64/lib/babl-0.1 ]]; then
  cp /ucrt64/lib/babl-0.1/*.dll "${STAGE_DIR}/babl-0.1/" 2>/dev/null || true
fi
if [[ -d /ucrt64/etc/fonts ]]; then
  mkdir -p "${STAGE_DIR}/etc"
  cp -R /ucrt64/etc/fonts "${STAGE_DIR}/etc/"
fi
echo "Copied $(ls "${STAGE_DIR}/babl-0.1"/*.dll 2>/dev/null | wc -l) babl DLLs and $(ls "${STAGE_DIR}/gegl-0.4"/*.dll 2>/dev/null | wc -l) gegl DLLs"

# Recursively parse PE import tables via objdump -p to collect EVERY non-Windows DLL
# from BUILD_DIR and UCRT64/bin (immune to ldd PATH separator issues on Windows).
STAGE_WIN="$(cygpath -w "${STAGE_DIR}")"
BUILD_WIN="$(cygpath -w "${BUILD_DIR}")"
UCRT_BIN_WIN="$(cygpath -w /ucrt64/bin)"

python3 - "${STAGE_WIN}" "${BUILD_WIN}" "${UCRT_BIN_WIN}" <<'PY'
import os, re, shutil, subprocess, sys
from pathlib import Path

stage = Path(sys.argv[1])
build_dir = Path(sys.argv[2])
ucrt_bin = Path(sys.argv[3])

# Index all build-tree DLLs (libgimp*-3.0-0.dll, etc.) and UCRT64 runtime DLLs
dll_index = {}
if ucrt_bin.is_dir():
    for p in ucrt_bin.glob("*.dll"):
        dll_index[p.name.lower()] = p
for p in build_dir.rglob("*.dll"):
    dll_index[p.name.lower()] = p

def parse_imports(pe_path: Path):
    out = subprocess.check_output(["objdump", "-p", str(pe_path)], text=True, stderr=subprocess.DEVNULL)
    return re.findall(r"DLL Name:\s*(\S+)", out, re.IGNORECASE)

queue = [stage / "gimp-next-worker.exe"]
queue.extend(sorted((stage / "gegl-0.4").glob("*.dll")))
queue.extend(sorted((stage / "babl-0.1").glob("*.dll")))

seen = set()
copied = set()

while queue:
    bin_path = queue.pop(0)
    k = str(bin_path.resolve()).lower()
    if k in seen or not bin_path.is_file():
        continue
    seen.add(k)
    try:
        imports = parse_imports(bin_path)
    except Exception:
        continue
    for dll_name in imports:
        low_name = dll_name.lower()
        if low_name.startswith(("libgtk-", "libgdk-3")):
            raise SystemExit(f"ERROR: Unexpected GTK/GDK DLL in staged worker: {dll_name}")
        if low_name in copied:
            continue
        src = dll_index.get(low_name)
        if not src or not src.is_file():
            # System Windows DLL (kernel32.dll, ucrtbase.dll, user32.dll, etc.)
            continue
        dst = stage / src.name
        shutil.copy2(src, dst)
        copied.add(low_name)
        queue.append(dst)

print(f"Staged {len(copied)} standalone Windows DLLs into {stage}")
PY

# Clean-PATH smoke test (strip UCRT64 from PATH so ONLY staged DLLs are visible!)
echo "==> Smoke-testing staged Windows worker with clean Windows PATH"
WORKER_WIN="$(cygpath -w "${STAGE_DIR}/gimp-next-worker.exe")"
GEGL_WIN="$(cygpath -w "${STAGE_DIR}/gegl-0.4")"
BABL_WIN="$(cygpath -w "${STAGE_DIR}/babl-0.1")"
FONTCONFIG_WIN="$(cygpath -w "${STAGE_DIR}/etc/fonts")"

python3 - "${WORKER_WIN}" "${GEGL_WIN}" "${BABL_WIN}" "${FONTCONFIG_WIN}" <<'PY'
import json, os, struct, subprocess, sys

worker, gegl_path, babl_path, fc_path = sys.argv[1:5]
clean_env = {
    "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
    "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
    "TEMP": os.environ.get("TEMP", r"C:\Windows\Temp"),
    "TMP": os.environ.get("TMP", r"C:\Windows\Temp"),
    "PATH": r"C:\Windows\System32;C:\Windows",
    "GEGL_PATH": gegl_path,
    "BABL_PATH": babl_path,
    "FONTCONFIG_PATH": fc_path,
}
proc = subprocess.Popen([worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=clean_env)
payload = json.dumps({"protocol": 1, "requestId": "smoke-win-1", "session": "smoke", "command": "session.ping", "arguments": {}}).encode("utf-8")
proc.stdin.write(struct.pack("<II", len(payload), 0) + payload)
proc.stdin.flush()
hdr = proc.stdout.read(8)
if len(hdr) != 8:
    err = proc.stderr.read().decode(errors="replace")
    rc = proc.wait(timeout=5)
    raise AssertionError(f"Windows worker exited early (rc={rc:#x}): {err}")
jlen, blen = struct.unpack("<II", hdr)
resp = json.loads(proc.stdout.read(jlen).decode("utf-8"))
if blen:
    proc.stdout.read(blen)
proc.stdin.close()
proc.wait(timeout=15)
assert resp.get("ok") is True, f"unexpected Windows ping response: {resp}"
print("WINDOWS_STAGED_WORKER_SMOKE_PASS:", resp.get("data"))
PY
