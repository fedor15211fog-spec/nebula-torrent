"""JS <-> Python bridge exposed to the GUI as ``window.pywebview.api``."""

from __future__ import annotations

import base64
import os
import subprocess
import sys
import webbrowser
from pathlib import Path
from typing import Any

import webview

from . import __app_name__, __version__
from .trackers import PUBLIC_TRACKERS
from .util import app_data_dir


class Api:
    def __init__(self, engine: Any, config: Any):
        self._engine = engine
        self._config = config
        self._window: Any = None
        self._maximized = False
        self._restore_rect = (1320, 860)

    def attach(self, window: Any) -> None:
        self._window = window

    def log_js(self, level: str, message: str) -> None:
        """Frontend errors land in the same log file as backend ones."""
        try:
            import time

            log_path = app_data_dir() / "nebula.log"
            with open(log_path, "a", encoding="utf-8") as fh:
                fh.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [js:{level}] {message}\n")
        except Exception:
            pass

    # -- boot / state -------------------------------------------------------

    def bootstrap(self) -> dict[str, Any]:
        return {
            "app": {
                "name": __app_name__,
                "version": __version__,
                "data_dir": str(app_data_dir()),
                "platform": sys.platform,
            },
            "config": dict(self._config.data),
            "snapshot": self._engine.snapshot(),
            "public_trackers": PUBLIC_TRACKERS,
        }

    def snapshot(self) -> dict[str, Any]:
        return self._engine.snapshot()

    def details(self, torrent_id: str) -> dict[str, Any]:
        try:
            return self._engine.details(torrent_id)
        except KeyError as exc:
            return {"error": str(exc), "files": [], "peers": [], "trackers": [], "pieces": []}

    # -- adding torrents ----------------------------------------------------

    def add_magnet(self, uri: str, save_path: str | None = None) -> dict[str, Any]:
        try:
            return {"ok": True, **self._engine.add_magnet(uri, save_path)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def add_torrent_file(self, path: str, save_path: str | None = None) -> dict[str, Any]:
        try:
            return {"ok": True, **self._engine.add_torrent_file(path, save_path)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def add_torrent_bytes(self, data_b64: str, filename: str = "file.torrent", save_path: str | None = None) -> dict[str, Any]:
        try:
            raw = base64.b64decode(data_b64.split(",")[-1])
            result = self._engine.add_torrent_bytes(raw, save_path)
            return {"ok": True, "filename": filename, **result}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def pick_torrent_files(self, save_path: str | None = None) -> dict[str, Any]:
        if self._window is None:
            return {"ok": False, "error": "Окно ещё не готово"}
        try:
            result = self._window.create_file_dialog(
                webview.OPEN_DIALOG,
                allow_multiple=True,
                file_types=("Torrent files (*.torrent)", "All files (*.*)"),
            )
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        if not result:
            return {"ok": True, "added": [], "cancelled": True}
        added = []
        errors = []
        for path in result:
            try:
                res = self._engine.add_torrent_file(path, save_path)
                added.append({"path": path, **res})
            except Exception as exc:
                errors.append(f"{Path(path).name}: {exc}")
        return {"ok": True, "added": added, "errors": errors}

    # -- torrent controls ---------------------------------------------------

    def pause(self, torrent_id: str) -> dict[str, Any]:
        try:
            self._engine.pause(torrent_id)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def resume(self, torrent_id: str) -> dict[str, Any]:
        try:
            self._engine.resume(torrent_id)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def remove(self, torrent_id: str, delete_files: bool = False) -> dict[str, Any]:
        try:
            self._engine.remove(torrent_id, bool(delete_files))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def recheck(self, torrent_id: str) -> dict[str, Any]:
        try:
            self._engine.recheck(torrent_id)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_sequential(self, torrent_id: str, enabled: bool) -> dict[str, Any]:
        try:
            self._engine.set_sequential(torrent_id, bool(enabled))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_torrent_mode(self, torrent_id: str, mode: str) -> dict[str, Any]:
        try:
            self._engine.set_mode(torrent_id, str(mode))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_torrent_limits(self, torrent_id: str, down_kb: int, up_kb: int) -> dict[str, Any]:
        try:
            self._engine.set_torrent_limits(torrent_id, int(down_kb), int(up_kb))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_file_priority(self, torrent_id: str, index: int, priority: int) -> dict[str, Any]:
        try:
            self._engine.set_file_priority(torrent_id, int(index), int(priority))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_all_file_priorities(self, torrent_id: str, priority: int) -> dict[str, Any]:
        try:
            self._engine.set_all_file_priorities(torrent_id, int(priority))
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def boost_trackers(self, torrent_id: str) -> dict[str, Any]:
        try:
            added = self._engine.boost_trackers(torrent_id)
            return {"ok": True, "added": added}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def force_reannounce(self, torrent_id: str) -> dict[str, Any]:
        try:
            self._engine.force_reannounce(torrent_id)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def set_save_path(self, torrent_id: str, path: str) -> dict[str, Any]:
        try:
            self._engine.set_save_path(torrent_id, path)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    # -- settings -----------------------------------------------------------

    def save_settings(self, values: dict[str, Any]) -> dict[str, Any]:
        try:
            data = self._engine.apply_settings(values or {})
            return {"ok": True, "config": data}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def reopen_ports(self) -> dict[str, Any]:
        self._engine.reopen_ports()
        return {"ok": True}

    # -- filesystem / shell -------------------------------------------------

    def pick_folder(self, initial: str | None = None) -> dict[str, Any]:
        if self._window is None:
            return {"ok": False, "error": "Окно ещё не готово"}
        try:
            kwargs: dict[str, Any] = {"directory": initial or self._config["download_dir"]}
            result = self._window.create_file_dialog(webview.FOLDER_DIALOG, **kwargs)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        if not result:
            return {"ok": True, "path": None, "cancelled": True}
        path = result[0] if isinstance(result, (list, tuple)) else result
        return {"ok": True, "path": str(path)}

    def reveal_path(self, path: str) -> dict[str, Any]:
        target = Path(path)
        try:
            if target.is_file():
                subprocess.Popen(["explorer", "/select,", str(target)])
            else:
                while not target.exists() and target != target.parent:
                    target = target.parent
                os.startfile(str(target))  # type: ignore[attr-defined]
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def open_url(self, url: str) -> dict[str, Any]:
        try:
            if url.lower().startswith(("http://", "https://")):
                webbrowser.open(url)
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    # -- window chrome ------------------------------------------------------

    def win_minimize(self) -> None:
        if self._window is not None:
            self._window.minimize()

    def win_toggle_max(self) -> dict[str, Any]:
        if self._window is None:
            return {"maximized": False}
        try:
            if not self._maximized:
                self._restore_rect = (
                    int(self._window.width or 1320),
                    int(self._window.height or 860),
                )
                self._window.maximize()
                self._maximized = True
            else:
                self._window.restore()
                w, h = self._restore_rect
                try:
                    self._window.resize(w, h)
                except Exception:
                    pass
                self._maximized = False
        except Exception:
            pass
        return {"maximized": self._maximized}

    def win_resize(self, width: int, height: int) -> None:
        if self._window is None:
            return
        try:
            self._window.resize(max(980, int(width)), max(640, int(height)))
        except Exception:
            pass

    def win_get_size(self) -> dict[str, int]:
        if self._window is None:
            return {"width": 1320, "height": 860}
        try:
            return {"width": int(self._window.width or 1320), "height": int(self._window.height or 860)}
        except Exception:
            return {"width": 1320, "height": 860}

    def win_close(self) -> None:
        if self._window is not None:
            try:
                self._window.destroy()
            except Exception:
                pass

    def win_toggle_fullscreen(self) -> None:
        if self._window is not None:
            try:
                self._window.toggle_fullscreen()
            except Exception:
                pass
