"""Nebula Torrent — entry point.

Run with:  python main.py
"""

from __future__ import annotations

import os
import sys
import threading
import time
import traceback
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))


def _enable_dpi_awareness() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        ctypes.windll.shcore.SetProcessDpiAwareness(1)  # system DPI aware
    except Exception:
        try:
            import ctypes

            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


_enable_dpi_awareness()

import webview  # noqa: E402

from nebula import __app_name__, __version__  # noqa: E402
from nebula.api import Api  # noqa: E402
from nebula.config import Config  # noqa: E402
from nebula.engine import TorrentEngine  # noqa: E402
from nebula.util import app_data_dir  # noqa: E402

LOG_FILE = app_data_dir() / "nebula.log"


def log(message: str) -> None:
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as fh:
            fh.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")
    except Exception:
        pass


def _ui_url() -> str:
    return (BASE_DIR / "ui" / "index.html").as_uri()


def main() -> int:
    config = Config()
    engine = TorrentEngine(config)
    api = Api(engine, config)

    debug = "--debug" in sys.argv or os.environ.get("NEBULA_DEBUG") == "1"

    # Dev helper: NEBULA_ADD_ON_START="magnet1;magnet2" pre-loads torrents.
    preload = os.environ.get("NEBULA_ADD_ON_START", "").strip()
    if preload:
        for uri in preload.split(";"):
            uri = uri.strip()
            if not uri:
                continue
            try:
                log(f"preload: {engine.add_magnet(uri)}")
            except Exception as exc:
                log(f"preload failed: {exc}")

    window = webview.create_window(
        title=__app_name__,
        url=_ui_url(),
        js_api=api,
        width=int(config["window_width"]),
        height=int(config["window_height"]),
        min_size=(1000, 660),
        frameless=True,
        easy_drag=False,
        shadow=True,
        background_color="#07070d",
        text_select=False,
        zoomable=False,
        confirm_close=False,
    )
    api.attach(window)

    closing = threading.Event()

    def on_closing() -> None:
        if closing.is_set():
            return
        closing.set()
        try:
            w = int(window.width or 0)
            h = int(window.height or 0)
            # A minimized / collapsed window can report absurd sizes (e.g. 160x28)
            # which would then be restored as a tiny unusable window next launch.
            if 1000 <= w <= 10000:
                config["window_width"] = w
            if 660 <= h <= 10000:
                config["window_height"] = h
        except Exception:
            pass
        log("closing: saving state")
        try:
            engine.shutdown()
        except Exception:
            log("shutdown error:\n" + traceback.format_exc())

    window.events.closing += on_closing

    log(f"starting {__app_name__} {__version__} (libtorrent engine pid={os.getpid()})")

    def on_start() -> None:
        # allow the frontend to finish its boot animation first
        time.sleep(0.1)

    try:
        webview.start(
            func=on_start,
            debug=debug,
            http_server=True,
            private_mode=False,
            storage_path=str(app_data_dir() / "webview"),
        )
    except Exception:
        log("fatal:\n" + traceback.format_exc())
        raise
    finally:
        if not closing.is_set():
            on_closing()
        log("exited cleanly")
    return 0


if __name__ == "__main__":
    sys.exit(main())
