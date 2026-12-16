"""Small helpers shared by the backend."""

from __future__ import annotations

import os
from pathlib import Path


def app_data_dir() -> Path:
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    path = Path(base) / "NebulaTorrent"
    path.mkdir(parents=True, exist_ok=True)
    return path


def default_download_dir() -> str:
    downloads = Path.home() / "Downloads"
    if not downloads.exists():
        downloads = Path.home()
    path = downloads / "Nebula"
    return str(path)


def atomic_write(path: Path, data: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(data)
    os.replace(tmp, path)


def human_bytes(num: float, precision: int = 1) -> str:
    num = float(num or 0)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if abs(num) < 1024.0 or unit == "TB":
            if unit == "B":
                return f"{int(num)} B"
            return f"{num:.{precision}f} {unit}"
        num /= 1024.0
    return f"{num:.{precision}f} TB"
