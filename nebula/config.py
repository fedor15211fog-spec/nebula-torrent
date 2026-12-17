"""Persistent user configuration (JSON in %APPDATA%/NebulaTorrent)."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from .util import app_data_dir, atomic_write, default_download_dir

CONFIG_PATH = app_data_dir() / "config.json"

DEFAULTS: dict[str, Any] = {
    "download_dir": default_download_dir(),
    "port": 6881,
    "max_download_kb": 0,      # 0 = unlimited
    "max_upload_kb": 0,        # 0 = unlimited
    "dht": True,
    "lsd": True,
    "upnp": True,
    "natpmp": True,
    "encryption": True,
    "max_connections": 500,
    "add_public_trackers": True,
    "sequential_default": False,
    "first_and_last_pieces": False,
    "close_to_tray": False,
    "window_width": 1320,
    "window_height": 860,
}

ALLOWED = set(DEFAULTS.keys())


class Config:
    def __init__(self, path: Path = CONFIG_PATH):
        self.path = Path(path)
        self._lock = threading.RLock()
        self.data: dict[str, Any] = dict(DEFAULTS)
        self.load()

    def load(self) -> None:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key, value in raw.items():
                    if key in ALLOWED and value is not None:
                        self.data[key] = value
        except FileNotFoundError:
            pass
        except Exception:
            pass
        for key, minimum in (("window_width", 1000), ("window_height", 660)):
            try:
                if int(self.data.get(key, 0)) < minimum or int(self.data.get(key, 0)) > 10000:
                    self.data[key] = DEFAULTS[key]
            except Exception:
                self.data[key] = DEFAULTS[key]
        Path(self.data["download_dir"]).mkdir(parents=True, exist_ok=True)

    def save(self) -> None:
        with self._lock:
            try:
                atomic_write(self.path, json.dumps(self.data, ensure_ascii=False, indent=2))
            except Exception:
                pass

    def __getitem__(self, key: str) -> Any:
        return self.data[key]

    def __setitem__(self, key: str, value: Any) -> None:
        if key not in ALLOWED:
            raise KeyError(key)
        self.data[key] = value

    def update(self, values: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            for key, value in values.items():
                if key not in ALLOWED:
                    continue
                default = DEFAULTS[key]
                try:
                    if isinstance(default, bool):
                        value = bool(value)
                    elif isinstance(default, int):
                        value = int(value)
                    elif isinstance(default, str):
                        value = str(value)
                except (TypeError, ValueError):
                    continue
                if key == "port":
                    value = max(1024, min(65535, value))
                elif key in ("max_download_kb", "max_upload_kb", "max_connections"):
                    value = max(0, value)
                elif key == "window_width":
                    value = max(1000, min(10000, value))
                elif key == "window_height":
                    value = max(660, min(10000, value))
                elif key == "download_dir":
                    value = str(Path(value).expanduser())
                    Path(value).mkdir(parents=True, exist_ok=True)
                self.data[key] = value
            self.save()
            return dict(self.data)
