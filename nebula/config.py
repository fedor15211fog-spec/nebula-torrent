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

    @staticmethod
    def _clamp(key: str, value: Any) -> Any:
        try:
            if key == "port":
                return max(1024, min(65535, int(value)))
            if key in ("max_download_kb", "max_upload_kb"):
                return max(0, min(1_000_000, int(value)))
            if key == "max_connections":
                return max(50, min(5000, int(value)))
            if key == "window_width":
                return max(1000, min(10000, int(value)))
            if key == "window_height":
                return max(660, min(10000, int(value)))
        except (TypeError, ValueError):
            return DEFAULTS[key]
        return value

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
        for key in ("port", "max_download_kb", "max_upload_kb", "max_connections",
                    "window_width", "window_height"):
            self.data[key] = self._clamp(key, self.data[key])
        try:
            Path(self.data["download_dir"]).mkdir(parents=True, exist_ok=True)
        except OSError:
            # Unavailable drive (e.g. a disconnected USB/network disk) must
            # never stop the app from starting: fall back to the default dir.
            self.data["download_dir"] = DEFAULTS["download_dir"]
            try:
                Path(self.data["download_dir"]).mkdir(parents=True, exist_ok=True)
            except OSError:
                pass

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
                if key in ("port", "max_download_kb", "max_upload_kb", "max_connections",
                           "window_width", "window_height"):
                    value = self._clamp(key, value)
                elif key == "download_dir":
                    value = str(Path(value).expanduser())
                    try:
                        Path(value).mkdir(parents=True, exist_ok=True)
                    except OSError:
                        # Keep the chosen path; the dir may appear later.
                        pass
                self.data[key] = value
            self.save()
            return dict(self.data)
