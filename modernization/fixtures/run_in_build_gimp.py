#!/usr/bin/env python3
"""
Helper to run a Python-Fu script inside our compiled in-tree stock GIMP
(_build-ref/app/gimp-console-3.2) using tools/in-build-gimp.py with an
isolated temporary GIMP3_DIRECTORY.
"""

import os
import subprocess
import sys
from pathlib import Path


def main():
    if len(sys.argv) < 3:
        sys.stderr.write(
            "Usage: run_in_build_gimp.py <build_dir> <python_script> [extra_plugins]\n"
        )
        sys.exit(2)

    build_dir = Path(sys.argv[1]).resolve()
    script_path = Path(sys.argv[2]).resolve()
    extra_plugins = sys.argv[3] if len(sys.argv) > 3 else "common/file-png"

    src_dir = Path(__file__).resolve().parents[2]
    in_build = src_dir / "tools" / "in-build-gimp.py"
    gimp_console = build_dir / "app" / "gimp-console-3.2"

    if not gimp_console.is_file():
        sys.stderr.write(f"ERROR: {gimp_console} not found\n")
        sys.exit(1)

    env = os.environ.copy()
    env["GIMP_GLOBAL_SOURCE_ROOT"] = str(src_dir)
    env["GIMP_GLOBAL_BUILD_ROOT"] = str(build_dir)
    env["GIMP_SELF_IN_BUILD"] = str(gimp_console)
    env["GIMP_TESTING_ABS_TOP_SRCDIR"] = str(src_dir)
    env["GIMP_TESTING_ABS_TOP_BUILDDIR"] = str(build_dir)
    env["GIMP3_DATADIR"] = str(src_dir / "data")
    env["GIMP3_SYSCONFDIR"] = str(src_dir / "etc")
    env["GIMP3_LOCALEDIR"] = str(build_dir / "po-plug-ins")
    env["GIMP_TESTING_PLUGINDIRS"] = ""
    env.pop("GIMP_TESTING_PLUGINDIRS", None)

    plugins = [
        "python/python-eval",
    ]
    if extra_plugins:
        for p in extra_plugins.split(":"):
            if p and p not in plugins:
                plugins.append(p)
    env["GIMP_TESTING_PLUG_INS"] = ":".join(plugins)

    env["GIMP_TESTING_INTERPRETER_DIRS"] = ":".join([
        str(build_dir / "plug-ins" / "python"),
        str(build_dir / "extensions"),
    ])
    env["GIMP_TESTING_ENVIRON_DIRS"] = str(build_dir / "data" / "environ")
    env["GIMP_TESTING_MODULE_DIRS"] = ":".join([
        str(build_dir / "modules"),
    ])

    gi_paths = [
        str(build_dir / "libgimp" / "tmp"),
        str(build_dir / "libgimp"),
        "/opt/homebrew/lib/girepository-1.0",
    ]
    if env.get("GI_TYPELIB_PATH"):
        gi_paths.append(env["GI_TYPELIB_PATH"])
    env["GI_TYPELIB_PATH"] = ":".join(gi_paths)

    lib_dirs = [
        str(build_dir / "libgimp"),
        str(build_dir / "libgimpbase"),
        str(build_dir / "libgimpcolor"),
        str(build_dir / "libgimpconfig"),
        str(build_dir / "libgimpmath"),
        str(build_dir / "libgimpmodule"),
        str(build_dir / "libgimpthumb"),
        str(build_dir / "libgimpwidgets"),
    ]
    for var in ("DYLD_LIBRARY_PATH", "DYLD_FALLBACK_LIBRARY_PATH", "LD_LIBRARY_PATH"):
        existing = env.get(var, "")
        env[var] = ":".join(lib_dirs + ([existing] if existing else []))

    rpath_bins = [
        str(build_dir / "libgimp" / "libgimp-3.0.0.dylib"),
        str(build_dir / "libgimpbase" / "libgimpbase-3.0.0.dylib"),
        str(build_dir / "libgimpcolor" / "libgimpcolor-3.0.0.dylib"),
        str(build_dir / "libgimpconfig" / "libgimpconfig-3.0.0.dylib"),
        str(build_dir / "libgimpmath" / "libgimpmath-3.0.0.dylib"),
        str(build_dir / "libgimpmodule" / "libgimpmodule-3.0.0.dylib"),
        str(build_dir / "libgimpthumb" / "libgimpthumb-3.0.0.dylib"),
        str(build_dir / "libgimpwidgets" / "libgimpwidgets-3.0.0.dylib"),
        str(gimp_console),
    ]
    env["GIMP_TEMP_UPDATE_RPATH"] = ":".join(rpath_bins)
    env["GIMP_PYTHON_WITH_GI"] = sys.executable

    code = script_path.read_text(encoding="utf-8")
    # Strip shebang if present
    lines = code.splitlines(keepends=True)
    if lines and lines[0].startswith("#!"):
        code = "".join(lines[1:])

    cmd = [
        sys.executable,
        str(in_build),
        "-nis",
        "--batch-interpreter",
        "python-fu-eval",
        "-b",
        code,
        "--quit",
    ]
    res = subprocess.run(cmd, env=env, cwd=str(build_dir))
    sys.exit(res.returncode)


if __name__ == "__main__":
    main()
