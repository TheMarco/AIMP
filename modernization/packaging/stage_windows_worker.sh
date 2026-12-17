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

if ldd "${WORKER_SRC}" | grep -iE 'lib(gtk|gdk)-'; then
  echo "ERROR: Windows gimp-next-worker.exe unexpectedly links GTK/GDK3!" >&2
  exit 1
fi

rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}/gegl-0.4" "${STAGE_DIR}/babl-0.1"

cp "${WORKER_SRC}" "${STAGE_DIR}/gimp-next-worker.exe"

# Copy GEGL and Babl plugin DLL modules
if [[ -d /ucrt64/lib/gegl-0.4 ]]; then
  cp /ucrt64/lib/gegl-0.4/*.dll "${STAGE_DIR}/gegl-0.4/" 2>/dev/null || true
fi
if [[ -d /ucrt64/lib/babl-0.1 ]]; then
  cp /ucrt64/lib/babl-0.1/*.dll "${STAGE_DIR}/babl-0.1/" 2>/dev/null || true
fi

# Recursively copy every non-Windows DLL required by worker + GEGL/Babl plugins
python3 - "${STAGE_DIR}" "${BUILD_DIR}" <<'PY'
import os, re, shutil, subprocess, sys
from pathlib import Path

stage = Path(sys.argv[1])
build_dir = Path(sys.argv[2])

# Index all build-tree DLLs (libgimp*-3.0-0.dll etc.)
build_dlls = {}
for p in build_dir.rglob("*.dll"):
    build_dlls[p.name.lower()] = p

ucrt_bin = Path("/ucrt64/bin")

def find_dll(name: str, resolved: str):
    if resolved and resolved != "not" and os.path.isfile(resolved):
        low = resolved.lower()
        if low.startswith(("/c/windows/", "c:/windows/", "c:\\windows\\")):
            return None
        return Path(resolved)
    hit = build_dlls.get(name.lower())
    if hit and hit.is_file():
        return hit
    cand = ucrt_bin / name
    if cand.is_file():
        return cand
    return None

# Seed search with build-tree paths in PATH so ldd resolves libgimp*.dll cleanly
env = os.environ.copy()
extra_dirs = sorted({str(p.parent) for p in build_dlls.values()})
env["PATH"] = ":".join([str(stage)] + extra_dirs + ["/ucrt64/bin", env.get("PATH", "")])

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
        out = subprocess.check_output(["ldd", str(bin_path)], env=env, text=True, stderr=subprocess.DEVNULL)
    except Exception:
        continue
    for line in out.splitlines():
        m = re.match(r"\s*(\S+\.dll)\s*=>\s*(\S+)", line, re.IGNORECASE)
        if not m:
            continue
        dll_name, resolved = m.group(1), m.group(2)
        low_name = dll_name.lower()
        if low_name.startswith(("libgtk-", "libgdk-3")):
            raise SystemExit(f"ERROR: Unexpected GTK/GDK DLL in staged worker: {dll_name}")
        if low_name in copied:
            continue
        src = find_dll(dll_name, resolved)
        if not src:
            continue
        dst = stage / src.name
        shutil.copy2(src, dst)
        copied.add(low_name)
        queue.append(dst)

print(f"Staged {len(copied)} standalone Windows DLLs into {stage}")
PY

# Clean-PATH smoke test (strip /ucrt64/bin from PATH so ONLY staged DLLs are visible!)
echo "==> Smoke-testing staged Windows worker with clean Windows PATH"
STAGE_WIN="$(cygpath -w "${STAGE_DIR}")"
WORKER_WIN="$(cygpath -w "${STAGE_DIR}/gimp-next-worker.exe")"
GEGL_WIN="$(cygpath -w "${STAGE_DIR}/gegl-0.4")"
BABL_WIN="$(cygpath -w "${STAGE_DIR}/babl-0.1")"

python3 - "${WORKER_WIN}" "${GEGL_WIN}" "${BABL_WIN}" <<'PY'
import json, os, struct, subprocess, sys

worker, gegl_path, babl_path = sys.argv[1:4]
clean_env = {
    "SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows"),
    "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
    "TEMP": os.environ.get("TEMP", r"C:\Windows\Temp"),
    "TMP": os.environ.get("TMP", r"C:\Windows\Temp"),
    "PATH": r"C:\Windows\System32;C:\Windows",
    "GEGL_PATH": gegl_path,
    "BABL_PATH": babl_path,
}
proc = subprocess.Popen([worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=clean_env)
payload = json.dumps({"v": 1, "id": "smoke-win-1", "cmd": "session.ping", "args": {}}).encode("utf-8")
proc.stdin.write(struct.pack(">II", len(payload), 0) + payload)
proc.stdin.flush()
hdr = proc.stdout.read(8)
assert len(hdr) == 8, f"Windows worker exited early: {proc.stderr.read().decode(errors='replace')}"
jlen, blen = struct.unpack(">II", hdr)
resp = json.loads(proc.stdout.read(jlen).decode("utf-8"))
if blen:
    proc.stdout.read(blen)
proc.stdin.close()
proc.wait(timeout=15)
assert resp.get("ok") is True, f"unexpected Windows ping response: {resp}"
print("WINDOWS_STAGED_WORKER_SMOKE_PASS:", resp.get("data"))
PY
