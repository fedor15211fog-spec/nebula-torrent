"""Build NebulaTorrent.exe - a double-click launcher for Nebula Torrent.

Requirements:
    python -m pip install pyinstaller
    (libtorrent and pywebview must already be installed, as for run.bat)

Usage:
    python build_exe.py                  # one-file: dist/NebulaTorrent.exe
    python build_exe.py --onedir         # folder build: dist/NebulaTorrent/NebulaTorrent.exe
    python build_exe.py --icon my.ico    # embed custom icon (also auto-used from icon.ico)

A custom icon can also be dropped next to this script as ``icon.ico`` (or
``assets/icon.ico``); it is picked up automatically.  Without an icon the
default PyInstaller icon is used.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
APP_NAME = "NebulaTorrent"
sys.path.insert(0, str(BASE_DIR))


def app_version() -> str:
    """Prefer the latest git tag (v1.0.4 -> 1.0.4), fall back to nebula.__version__."""
    try:
        out = subprocess.run(
            ["git", "-C", str(BASE_DIR), "describe", "--tags", "--abbrev=0"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        tag = out.stdout.strip()
        if out.returncode == 0 and tag:
            return tag.lstrip("vV")
    except Exception:
        pass
    try:
        from nebula import __version__

        return str(__version__)
    except Exception:
        return "0.0.0"


def version_tuple(version: str) -> tuple[int, int, int, int]:
    parts: list[int] = []
    for chunk in version.split("."):
        digits = "".join(ch for ch in chunk if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    while len(parts) < 4:
        parts.append(0)
    return tuple(parts[:4])  # type: ignore[return-value]


def find_icon(explicit: str | None) -> Path | None:
    candidates = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    candidates += [
        BASE_DIR / "icon.ico",
        BASE_DIR / "assets" / "icon.ico",
        BASE_DIR / "ui" / "icon.ico",
    ]
    for path in candidates:
        if not path.is_absolute():
            path = (Path.cwd() / path).resolve()
        if path.is_file():
            return path
    return None


def write_version_file(path: Path, version: str) -> None:
    parts = version_tuple(version)
    dotted = ".".join(str(p) for p in parts)
    text = f"""# UTF-8
VSVersionInfo(
  ffi=FixedFileInfo(
    filevers={parts},
    prodvers={parts},
    mask=0x3f,
    flags=0x0,
    OS=0x40004,
    fileType=0x1,
    subtype=0x0,
    date=(0, 0)
  ),
  kids=[
    StringFileInfo([
      StringTable(
        '040904B0',
        [
          StringStruct('CompanyName', 'fedor15211fog-spec'),
          StringStruct('FileDescription', 'Nebula Torrent'),
          StringStruct('FileVersion', '{dotted}'),
          StringStruct('InternalName', '{APP_NAME}'),
          StringStruct('OriginalFilename', '{APP_NAME}.exe'),
          StringStruct('ProductName', 'Nebula Torrent'),
          StringStruct('ProductVersion', '{dotted}')
        ]
      )
    ]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""
    path.write_text(text, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build NebulaTorrent.exe")
    parser.add_argument("--onedir", action="store_true", help="build a folder instead of a single exe")
    parser.add_argument("--icon", help="path to a .ico file to embed")
    parser.add_argument("--no-clean", action="store_true", help="reuse PyInstaller cache (faster)")
    args = parser.parse_args()

    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("PyInstaller is not installed. Run: python -m pip install pyinstaller")
        return 1

    version = app_version()
    build_dir = BASE_DIR / "build" / "exe"
    if build_dir.exists() and not args.no_clean:
        # Never reuse an old work dir: stale .pyc/exe would hide fresh code.
        version_dir = build_dir / APP_NAME
        if version_dir.exists():
            shutil.rmtree(version_dir, ignore_errors=True)
    build_dir.mkdir(parents=True, exist_ok=True)
    version_file = build_dir / "version_info.txt"
    write_version_file(version_file, version)

    dist_dir = BASE_DIR / "dist"
    if not args.no_clean:
        target = dist_dir / (APP_NAME if args.onedir else f"{APP_NAME}.exe")
        if target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
        elif target.exists():
            target.unlink()

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean" if not args.no_clean else "--log-level=WARN",
        "--onedir" if args.onedir else "--onefile",
        "--windowed",
        "--name",
        APP_NAME,
        "--add-data",
        f"{BASE_DIR / 'ui'}{os.pathsep}ui",
        "--hidden-import",
        "webview.platforms.edgechromium",
        "--hidden-import",
        "webview.platforms.winforms",
        "--hidden-import",
        "clr_loader",
        "--version-file",
        str(version_file),
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(build_dir),
        "--specpath",
        str(build_dir),
        "--exclude-module",
        "tkinter",
        "--exclude-module",
        "matplotlib",
        "--exclude-module",
        "numpy",
        "--exclude-module",
        "pandas",
        "--exclude-module",
        "scipy",
        "--exclude-module",
        "PyQt5",
        "--exclude-module",
        "PyQt6",
        "--exclude-module",
        "PySide2",
        "--exclude-module",
        "PySide6",
        "--exclude-module",
        "IPython",
        "--exclude-module",
        "pytest",
    ]

    icon = find_icon(args.icon)
    if icon is not None:
        cmd += ["--icon", str(icon)]
        print(f"Icon: {icon}")
    else:
        print("Icon: default (drop icon.ico next to build_exe.py to embed your own)")

    cmd.append(str(BASE_DIR / "main.py"))

    print(f"Building Nebula Torrent {version} ...")
    result = subprocess.run(cmd, cwd=str(BASE_DIR))
    if result.returncode != 0:
        print("Build failed.")
        return result.returncode

    exe = dist_dir / APP_NAME / f"{APP_NAME}.exe" if args.onedir else dist_dir / f"{APP_NAME}.exe"
    if not exe.exists():
        print(f"Build finished but {exe} was not found.")
        return 1
    size_mb = exe.stat().st_size / (1024 * 1024)
    print(f"Done: {exe} ({size_mb:.1f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
