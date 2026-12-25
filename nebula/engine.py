"""libtorrent-powered engine for Nebula Torrent.

Everything the GUI needs goes through :class:`TorrentEngine`.  The engine is
thread-safe; the UI bridge calls it from pywebview worker threads.
"""

from __future__ import annotations

import base64
import json
import shutil
import threading
import time
import warnings
from collections import deque
from pathlib import Path
from typing import Any

import libtorrent as lt

from .achievements import GIB, AchievementTracker
from .trackers import (
    DHT_BOOTSTRAP,
    PUBLIC_TRACKERS,
    dedupe_trackers,
    magnet_info_hash,
    merge_trackers,
)
from .util import app_data_dir, atomic_write

warnings.filterwarnings("ignore", category=DeprecationWarning)

ALERT_MASK = int(
    lt.alert.category_t.error_notification
    | lt.alert.category_t.port_mapping_notification
    | lt.alert.category_t.status_notification
    | lt.alert.category_t.storage_notification
)

_TS = lt.torrent_status
_PIECE_BUCKETS = 420


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _seconds(value: Any) -> int:
    """libtorrent 2.1 returns timedelta for duration fields; older builds return int."""
    try:
        if hasattr(value, "total_seconds"):
            return int(value.total_seconds())
        return int(value or 0)
    except Exception:
        return 0


def _hash_from(ih: Any) -> str:
    """Stable hex id for a v1/v2 info-hash pair."""
    try:
        if ih.has_v1() and str(ih.v1) != "0" * 40:
            return str(ih.v1)
        if ih.has_v2() and str(ih.v2) != "0" * 64:
            return str(ih.v2)
    except Exception:
        pass
    return str(ih)


def _state_name(st: Any) -> str:
    try:
        errc = st.errc
        has_err = bool(errc.value()) if hasattr(errc, "value") else bool(errc)
    except Exception:
        has_err = bool(getattr(st, "error", ""))
    if has_err:
        return "error"
    if getattr(st, "paused", False):
        return "paused"
    state = st.state
    if state in (_TS.checking_files, _TS.checking_resume_data):
        return "checking"
    if state == _TS.downloading_metadata:
        return "metadata"
    if state == _TS.seeding:
        return "seeding"
    if state == _TS.finished:
        return "completed"
    if state == _TS.downloading:
        if st.is_seeding:
            return "seeding"
        if st.is_finished:
            return "completed"
        return "downloading"
    if state == _TS.allocating:
        return "checking"
    return "queued"


def _is_lan_ip(addr: str) -> bool:
    """True for private / loopback / link-local addresses (not for the internet)."""
    host = (addr or "").strip().lower()
    if host.startswith("["):
        host = host[1:].split("]", 1)[0]
    elif host.count(":") == 1:
        host = host.split(":", 1)[0]
    if host.startswith("10.") or host.startswith("192.168.") or host.startswith("127.") or host.startswith("169.254."):
        return True
    if host.startswith("172."):
        try:
            second = int(host.split(".")[1])
            if 16 <= second <= 31:
                return True
        except Exception:
            pass
    if host in ("::1", "localhost") or host.startswith("fe80:") or host.startswith("fc") or host.startswith("fd"):
        return True
    return False


def _resume_has_data(raw: bytes) -> bool:
    """Does this resume blob contain at least one verified/downloaded piece?

    A resume file written right after adding a torrent (or while it is still
    checking) has an all-zero piece bitfield.  Trusting it makes libtorrent
    download everything again even when the files are already on disk.
    """
    try:
        data = lt.bdecode(raw)
        if not isinstance(data, dict):
            return True
        pieces = data.get(b"pieces") or b""
        if any(pieces):
            return True
        return int(data.get(b"total_downloaded") or 0) > 0
    except Exception:
        return True


def _resume_totals(raw: bytes) -> tuple[int, int]:
    """Lifetime payload counters stored in a libtorrent resume blob.

    ``torrent_status.total_payload_*`` only counts traffic of the current
    process: libtorrent adds the saved lifetime totals back only when it
    writes the next resume blob.  Use these as the base for the ratio.
    """
    try:
        data = lt.bdecode(raw)
        if not isinstance(data, dict):
            return 0, 0
        return (
            max(0, int(data.get(b"total_downloaded") or 0)),
            max(0, int(data.get(b"total_uploaded") or 0)),
        )
    except Exception:
        return 0, 0


def _set_upload_mode(handle: Any, enabled: bool) -> None:
    """Set or clear libtorrent's upload_mode flag only when it differs.

    libtorrent 2.1 clears the paused flag when upload_mode is unset, so the
    caller must never clear the flag while the torrent is paused (see
    :meth:`TorrentEngine._apply_mode`).
    """
    try:
        flags = int(handle.flags())
    except Exception:
        flags = None
    has_flag = True if flags is None else bool(flags & int(lt.torrent_flags.upload_mode))
    if flags is not None and has_flag == enabled:
        return
    if enabled:
        handle.set_flags(lt.torrent_flags.upload_mode)
    else:
        handle.unset_flags(lt.torrent_flags.upload_mode)


def _torrent_files_present(handle: Any, save_path: str) -> bool:
    """True if the torrent's top-level file/folder already exists and is not empty."""
    try:
        name = str(handle.status().name or "").strip()
    except Exception:
        return False
    if not name:
        return False
    try:
        root = Path(save_path) / name
        if root.is_file():
            return root.stat().st_size > 0
        if root.is_dir():
            for _child in root.iterdir():
                return True
    except Exception:
        pass
    return False


MODE_NORMAL = "normal"
MODE_DOWNLOAD = "download"
MODE_UPLOAD = "upload"
VALID_MODES = {MODE_NORMAL, MODE_DOWNLOAD, MODE_UPLOAD}


class TorrentEntry:
    __slots__ = (
        "handle", "added_at", "magnet", "sequential", "last_kick",
        "mode", "up_limit_backup",
        "base_downloaded", "base_uploaded",
    )

    def __init__(self, handle: Any, added_at: float, magnet: str | None = None):
        self.handle = handle
        self.added_at = added_at
        self.magnet = magnet or ""
        self.sequential = False
        self.last_kick = 0.0
        self.mode = MODE_NORMAL
        # Upload limit that was active before "download only" mode.
        self.up_limit_backup: int | None = None
        # Lifetime payload counters restored from resume data.  libtorrent's
        # torrent_status counters are per process, so keep the base separate.
        self.base_downloaded = 0
        self.base_uploaded = 0


# ---------------------------------------------------------------------------
# engine
# ---------------------------------------------------------------------------

class TorrentEngine:
    RESUME_FILE = app_data_dir() / "resume.json"
    DHT_STATE_FILE = app_data_dir() / "dht_state.dat"
    ACHIEVEMENTS_FILE = app_data_dir() / "achievements.json"

    def __init__(self, config: Any):
        self.config = config
        self._achievements = AchievementTracker(self.ACHIEVEMENTS_FILE)
        self._lock = threading.RLock()
        self._entries: dict[str, TorrentEntry] = {}
        self._history: deque[list[float]] = deque(maxlen=180)
        self._last_sample = 0.0
        self._events: deque[dict[str, Any]] = deque(maxlen=60)
        self._event_seq = 0
        self._port_status: dict[str, Any] = {"mapped": False, "external_port": 0, "message": ""}
        self._resume_buffers: dict[str, bytes] = {}
        self._resume_gen: dict[str, int] = {}
        self._resume_changed = False
        self._last_resume_write = 0.0
        self._recheck_pending: set[str] = set()
        # key -> time when we started holding its resume blob during a file
        # check.  Keeps the "no pieces" blob on disk until the check finishes,
        # so a reboot in the middle of a check starts the check again instead
        # of trusting a half-verified bitfield.
        self._check_hold: dict[str, float] = {}
        self.external_ip = ""
        self._last_autosave = time.time()
        self._dirty = False

        self.session = self._make_session()
        self._restore()

    # -- session setup ------------------------------------------------------

    def _make_session(self) -> Any:
        cfg = self.config
        port = max(1024, min(65535, int(cfg["port"])))
        enc = int(lt.enc_policy.enabled if cfg["encryption"] else lt.enc_policy.disabled)
        settings: dict[str, Any] = {
            "listen_interfaces": f"0.0.0.0:{port},[::]:{port}",
            "enable_dht": bool(cfg["dht"]),
            "enable_lsd": bool(cfg["lsd"]),
            "enable_upnp": bool(cfg["upnp"]),
            "enable_natpmp": bool(cfg["natpmp"]),
            "allow_multiple_connections_per_ip": False,
            "connections_limit": max(50, min(5000, int(cfg["max_connections"]))),
            "active_downloads": 12,
            "active_seeds": 12,
            "active_limit": 32,
            "alert_mask": ALERT_MASK,
            "announce_to_all_trackers": True,
            "announce_to_all_tiers": True,
            "prefer_udp_trackers": True,
            "validate_https_trackers": False,
            "max_peerlist_size": 8000,
            "max_paused_peerlist_size": 2000,
            "dht_bootstrap_nodes": ",".join(f"{h}:{p}" for h, p in DHT_BOOTSTRAP),
            "user_agent": f"NebulaTorrent/1.0 libtorrent/{lt.__version__}",
            "in_enc_policy": enc,
            "out_enc_policy": enc,
            "allow_i2p_mixed": False,
            "max_metadata_size": 16 * 1024 * 1024,
            "download_rate_limit": int(cfg["max_download_kb"]) * 1024,
            "upload_rate_limit": int(cfg["max_upload_kb"]) * 1024,
        }
        ses = lt.session(settings)
        for host, dht_port in DHT_BOOTSTRAP:
            try:
                ses.add_dht_router(host, dht_port)
            except Exception:
                pass
        # Restore the DHT routing table saved on the previous run: peers for
        # magnets are then found in a couple of seconds instead of waiting for
        # a fresh bootstrap every launch.
        try:
            if self.DHT_STATE_FILE.exists():
                raw = self.DHT_STATE_FILE.read_bytes()
                if raw:
                    ses.load_state(lt.bdecode(raw), lt.save_state_flags_t.save_dht_state)
        except Exception:
            pass
        return ses

    def save_dht_state(self) -> None:
        try:
            entry = self.session.save_state(lt.save_state_flags_t.save_dht_state)
            blob = lt.bencode(entry)
            if blob:
                atomic_write(self.DHT_STATE_FILE, blob)
        except Exception:
            pass

    def _restore(self) -> None:
        try:
            raw = json.loads(self.RESUME_FILE.read_text(encoding="utf-8"))
        except Exception:
            return
        for item in raw.get("torrents", []):
            try:
                buf = base64.b64decode(item["resume"])
                params = lt.read_resume_data(buf)
                # libtorrent's auto-manager resumes a torrent restored with the
                # paused flag after a fraction of a second.  A user pause must
                # survive a restart, so take such torrents out of auto-manage.
                restore_paused = bool(int(params.flags) & int(lt.torrent_flags.paused))
                if restore_paused:
                    params.flags = (params.flags & ~lt.torrent_flags.auto_managed) | lt.torrent_flags.paused
                save_path = str(item.get("save_path") or self.config["download_dir"])
                Path(save_path).mkdir(parents=True, exist_ok=True)
                params.save_path = save_path
                handle = self.session.add_torrent(params)
                key = _hash_from(handle.status().info_hashes)
                entry = TorrentEntry(handle, float(item.get("added", time.time())), item.get("magnet"))
                entry.base_downloaded, entry.base_uploaded = _resume_totals(buf)
                entry.sequential = bool(item.get("sequential", False))
                saved_mode = str(item.get("mode") or MODE_NORMAL).lower()
                entry.mode = saved_mode if saved_mode in VALID_MODES else MODE_NORMAL
                saved_backup = item.get("up_limit_backup")
                entry.up_limit_backup = (
                    max(0, int(saved_backup))
                    if isinstance(saved_backup, (int, float)) and not isinstance(saved_backup, bool)
                    else None
                )
                if entry.sequential:
                    handle.set_sequential_download(True)
                self._entries[key] = entry
                self._resume_buffers[key] = buf
                # The 1 KB/s upload cap of "download only" mode gets saved in
                # libtorrent's resume blob.  Never let it leak into normal mode
                # as if it were the user's own limit.
                try:
                    cur_up_limit = max(0, int(handle.status().upload_limit or 0))
                except Exception:
                    cur_up_limit = 0
                if entry.mode == MODE_DOWNLOAD:
                    if entry.up_limit_backup is None:
                        entry.up_limit_backup = cur_up_limit if cur_up_limit > 1024 else 0
                else:
                    entry.up_limit_backup = None
                    if 0 < cur_up_limit <= 1024:
                        try:
                            handle.set_upload_limit(0)
                        except Exception:
                            pass
                self._apply_mode(entry, paused=restore_paused)

                # A crash can leave a resume blob with no pieces (or even no
                # metadata) even though the files are already on disk.
                # Recheck instead of downloading hundreds of gigabytes again.
                if not _resume_has_data(buf):
                    has_meta = False
                    try:
                        has_meta = bool(handle.status().has_metadata)
                    except Exception:
                        pass
                    if not has_meta:
                        # Metadata will arrive a bit later; verify the files then.
                        self._recheck_pending.add(key)
                        self._check_hold[key] = time.time()
                    elif _torrent_files_present(handle, save_path):
                        self._check_hold[key] = time.time()
                        try:
                            handle.force_recheck()
                            name = handle.status().name or key[:16]
                            self._emit(
                                "info",
                                "Проверяю уже скачанные файлы",
                                f"{name}: файлы найдены на диске — сверяю их, чтобы не качать заново.",
                            )
                        except Exception:
                            self._check_hold.pop(key, None)
            except Exception:
                continue

    # -- events -------------------------------------------------------------

    def _emit(self, kind: str, title: str, text: str = "") -> None:
        self._event_seq += 1
        self._events.append(
            {"id": self._event_seq, "kind": kind, "title": title, "text": text, "ts": time.time()}
        )

    def _drain_alerts(self) -> None:
        try:
            alerts = self.session.pop_alerts()
        except Exception:
            return
        for alert in alerts:
            try:
                if isinstance(alert, lt.portmap_alert):
                    ext = int(getattr(alert, "external_port", 0) or 0)
                    self._port_status = {"mapped": True, "external_port": ext, "message": alert.message()}
                    self._emit("good", "Порт открыт на роутере", f"Внешний порт {ext} проброшен (UPnP / NAT-PMP).")
                elif isinstance(alert, lt.portmap_error_alert):
                    self._port_status = {"mapped": False, "external_port": 0, "message": alert.message()}
                    self._emit(
                        "warn",
                        "Роутер не открыл порт",
                        "UPnP/NAT-PMP не сработал — пиры смогут подключиться только к тебе исходящими. "
                        "Включи проброс порта вручную в роутере или проверь VPN.",
                    )
                elif isinstance(alert, lt.external_ip_alert):
                    self.external_ip = str(alert.external_address)
                elif isinstance(alert, lt.torrent_finished_alert):
                    try:
                        name = alert.handle.status().name
                    except Exception:
                        name = ""
                    self._emit("success", "Загрузка завершена", name or "Торрент скачан полностью.")
                    try:
                        alert.handle.save_resume_data(lt.save_resume_flags_t.save_info_dict)
                    except Exception:
                        pass
                elif isinstance(alert, lt.file_error_alert):
                    self._emit("error", "Ошибка файла", str(alert.message()))
                elif isinstance(alert, lt.metadata_failed_alert):
                    self._emit("error", "Не удалось получить метаданные", "Ни один пир не отдал .torrent-метаданные. Проверь трекеры и DHT.")
                elif isinstance(alert, lt.save_resume_data_alert):
                    try:
                        key = _hash_from(alert.handle.status().info_hashes)
                        if key not in self._check_hold:
                            fresh = bytes(lt.write_resume_data_buf(alert.params))
                            old = self._resume_buffers.get(key)
                            # Never let an empty bitfield overwrite a resume
                            # blob that already contains verified pieces while
                            # the torrent actually has verified data.
                            if old and _resume_has_data(old) and not _resume_has_data(fresh):
                                try:
                                    st = alert.handle.status()
                                    has_done = int(getattr(st, "total_done", 0) or 0) > 0
                                except Exception:
                                    has_done = True
                                if has_done:
                                    continue
                            self._resume_buffers[key] = fresh
                            self._resume_gen[key] = self._resume_gen.get(key, 0) + 1
                            self._resume_changed = True
                    except Exception:
                        pass
                elif isinstance(alert, lt.listen_failed_alert):
                    self._emit("error", "Не удалось открыть порт прослушки", str(alert.message()))
            except Exception:
                continue
        # Persist progress shortly after resume data arrives, so a sudden
        # reboot / power loss can only lose the last few seconds.
        if self._resume_changed and time.time() - self._last_resume_write >= 2.0:
            self._resume_changed = False
            self._write_resume_file()

    # -- lookups ------------------------------------------------------------

    def _entry(self, key: str) -> TorrentEntry:
        entry = self._entries.get(key)
        if entry is None:
            raise KeyError("Торрент не найден")
        return entry

    # -- adding -------------------------------------------------------------

    def add_magnet(self, uri: str, save_path: str | None = None) -> dict[str, Any]:
        uri = (uri or "").strip()
        low = uri.lower()
        if low.startswith("magnet:?"):
            pass
        elif low.startswith("magnet:"):
            uri = "magnet:?" + uri[7:].lstrip("?")
        else:
            raise ValueError("Это не magnet-ссылка")
        if not magnet_info_hash(uri):
            raise ValueError("В magnet-ссылке нет info-hash (xt=urn:btih:…)")

        if self.config["add_public_trackers"]:
            uri = merge_trackers(uri)

        try:
            params = lt.parse_magnet_uri(uri)
        except Exception as exc:
            raise ValueError(f"Не удалось разобрать magnet: {exc}") from exc

        save_path = save_path or self.config["download_dir"]
        Path(save_path).mkdir(parents=True, exist_ok=True)
        params.save_path = save_path
        if self.config["sequential_default"]:
            params.flags |= lt.torrent_flags.sequential_download

        with self._lock:
            existing = self._entries.get(magnet_info_hash(uri))
            if existing is not None:
                return {"id": magnet_info_hash(uri), "duplicate": True}
            handle = self.session.add_torrent(params)
            key = _hash_from(handle.status().info_hashes)
            if key in self._entries:
                return {"id": key, "duplicate": True}
            entry = TorrentEntry(handle, time.time(), uri)
            entry.sequential = bool(self.config["sequential_default"])
            self._entries[key] = entry
            self._dirty = True
            self._achievements.note_add(time.time())
            return {"id": key, "duplicate": False}

    def add_torrent_bytes(self, data: bytes, save_path: str | None = None) -> dict[str, Any]:
        try:
            info = lt.torrent_info(bytearray(data))
        except Exception as exc:
            raise ValueError("Файл повреждён или это не .torrent") from exc

        save_path = save_path or self.config["download_dir"]
        Path(save_path).mkdir(parents=True, exist_ok=True)
        params = lt.add_torrent_params()
        params.ti = info
        params.save_path = save_path
        if self.config["sequential_default"]:
            params.flags |= lt.torrent_flags.sequential_download

        with self._lock:
            handle = self.session.add_torrent(params)
            key = _hash_from(handle.status().info_hashes)
            if key in self._entries:
                return {"id": key, "duplicate": True, "name": info.name()}
            entry = TorrentEntry(handle, time.time(), None)
            entry.sequential = bool(self.config["sequential_default"])
            self._entries[key] = entry
            if self.config["add_public_trackers"]:
                self._add_public_trackers(handle, info)
            self._dirty = True
            self._achievements.note_add(time.time())
            return {"id": key, "duplicate": False, "name": info.name()}

    def add_torrent_file(self, path: str, save_path: str | None = None) -> dict[str, Any]:
        p = Path(path)
        if not p.is_file():
            raise ValueError("Файл не найден")
        return self.add_torrent_bytes(p.read_bytes(), save_path)

    def _add_public_trackers(self, handle: Any, info: Any = None) -> int:
        existing: list[str] = []
        try:
            src = info or handle.torrent_file()
            if src is not None:
                for entry in src.trackers():
                    url = getattr(entry, "url", None) or str(entry)
                    existing.append(url)
        except Exception:
            pass
        try:
            for tr in handle.trackers():
                if isinstance(tr, dict) and tr.get("url"):
                    existing.append(tr["url"])
        except Exception:
            pass
        seen = {u.lower() for u in existing}
        missing = [t for t in PUBLIC_TRACKERS if t.lower() not in seen]
        if missing:
            try:
                handle.add_trackers(missing)
            except Exception:
                return 0
        return len(missing)

    # -- controls -----------------------------------------------------------

    def pause(self, key: str) -> None:
        with self._lock:
            handle = self._entry(key).handle
            try:
                was_paused = bool(handle.status().paused)
            except Exception:
                was_paused = False
            # libtorrent's auto-manager silently resumes a paused torrent a
            # fraction of a second later; take it out of auto-manage first so
            # a user pause sticks until the user presses "Продолжить".
            try:
                if int(handle.flags()) & int(lt.torrent_flags.auto_managed):
                    handle.unset_flags(lt.torrent_flags.auto_managed)
            except Exception:
                pass
            handle.pause()
            if not was_paused:
                self._achievements.note_pause()
            self._dirty = True

    def resume(self, key: str) -> None:
        with self._lock:
            entry = self._entry(key)
            entry.handle.resume()
            # A mode change made while paused deferred clearing upload_mode
            # (unsetting it would have dropped libtorrent's pause flag).
            self._apply_mode(entry, paused=False)
            self._dirty = True

    def remove(self, key: str, delete_files: bool = False) -> None:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return
            # Capture the very latest counters before the handle disappears:
            # otherwise bytes moved since the last snapshot would be lost from
            # the lifetime ledger.
            try:
                row = self._ledger_row(key, self._torrent_dict(key, entry))
                self._achievements.sync_ledger([row])
            except Exception:
                pass
            self._entries.pop(key, None)
            self._resume_buffers.pop(key, None)
            self._resume_gen.pop(key, None)
            self._recheck_pending.discard(key)
            self._check_hold.pop(key, None)
            try:
                flags = lt.options_t.delete_files if delete_files else 0
                self.session.remove_torrent(entry.handle, flags)
            except Exception:
                pass
            self._write_resume_file()
            self._dirty = True

    def recheck(self, key: str) -> None:
        with self._lock:
            self._entry(key).handle.force_recheck()
            self._achievements.note_recheck()

    def set_sequential(self, key: str, enabled: bool) -> None:
        with self._lock:
            entry = self._entry(key)
            entry.sequential = bool(enabled)
            entry.handle.set_sequential_download(bool(enabled))
            self._dirty = True

    # -- transfer mode ------------------------------------------------------

    def _apply_mode(self, entry: TorrentEntry, paused: bool | None = None) -> None:
        """Push the torrent's transfer mode to libtorrent.

        ``download`` = stop uploading (1 KB/s cap), ``upload`` = upload-only
        (libtorrent upload_mode flag), ``normal`` = both directions.

        libtorrent 2.1 drops the paused flag when ``upload_mode`` is unset.
        While a torrent is paused the flag is therefore left as is; it is
        cleared by :meth:`resume` once the user actually resumes the torrent.
        """
        handle = entry.handle
        mode = entry.mode
        if paused is None:
            try:
                paused = bool(handle.status().paused)
            except Exception:
                paused = False
        try:
            if mode == MODE_UPLOAD:
                # Seeding should not be throttled, even if we capped it before.
                if entry.up_limit_backup is not None:
                    handle.set_upload_limit(max(0, int(entry.up_limit_backup)))
                    entry.up_limit_backup = None
                _set_upload_mode(handle, True)
                return
            if mode == MODE_DOWNLOAD:
                if entry.up_limit_backup is None:
                    try:
                        entry.up_limit_backup = max(0, int(handle.status().upload_limit or 0))
                    except Exception:
                        entry.up_limit_backup = 0
                handle.set_upload_limit(1024)
            elif entry.up_limit_backup is not None:
                handle.set_upload_limit(max(0, int(entry.up_limit_backup)))
                entry.up_limit_backup = None
            if not paused:
                _set_upload_mode(handle, False)
        except Exception:
            pass

    def set_mode(self, key: str, mode: str) -> None:
        mode = str(mode or "").strip().lower()
        if mode not in VALID_MODES:
            raise ValueError("Неизвестный режим передачи")
        with self._lock:
            entry = self._entry(key)
            previous = entry.mode
            if mode == previous:
                return
            entry.mode = mode
            self._apply_mode(entry)
            self._dirty = True
            completed = False
            try:
                st = entry.handle.status()
                completed = bool(st.has_metadata and float(st.progress or 0.0) >= 0.9995)
            except Exception:
                pass
            self._achievements.note_mode_switch(mode, completed)
            try:
                name = entry.handle.status().name or key[:16]
            except Exception:
                name = key[:16]
            labels = {
                MODE_NORMAL: "сбалансированный",
                MODE_DOWNLOAD: "только загрузка",
                MODE_UPLOAD: "только раздача",
            }
            self._emit("info", "Режим изменён", f"{name}: {labels[mode]}.")

    def set_torrent_limits(self, key: str, down_kb: int, up_kb: int) -> None:
        with self._lock:
            handle = self._entry(key).handle
            handle.set_download_limit(max(0, int(down_kb)) * 1024)
            handle.set_upload_limit(max(0, int(up_kb)) * 1024)

    def set_file_priority(self, key: str, index: int, priority: int) -> None:
        with self._lock:
            handle = self._entry(key).handle
            prios = list(handle.get_file_priorities())
            if 0 <= index < len(prios):
                prios[index] = max(0, min(7, int(priority)))
                handle.prioritize_files(prios)

    def set_all_file_priorities(self, key: str, priority: int) -> None:
        with self._lock:
            handle = self._entry(key).handle
            info = handle.torrent_file()
            if info is None:
                return
            count = info.files().num_files()
            handle.prioritize_files([max(0, min(7, int(priority)))] * count)

    def boost_trackers(self, key: str) -> int:
        """Attach every public tracker and force a re-announce."""
        with self._lock:
            entry = self._entry(key)
            added = self._add_public_trackers(entry.handle)
            try:
                entry.handle.force_reannounce()
            except Exception:
                pass
            self._achievements.note_boost()
            return added

    def force_reannounce(self, key: str) -> None:
        with self._lock:
            try:
                self._entry(key).handle.force_reannounce()
            except Exception:
                pass

    def set_save_path(self, key: str, save_path: str) -> None:
        path = str(Path(save_path).expanduser())
        Path(path).mkdir(parents=True, exist_ok=True)
        with self._lock:
            handle = self._entry(key).handle
            flag = getattr(getattr(lt, "move_flags_t", None), "always_replace_files", None)
            try:
                if flag is not None:
                    handle.move_storage(path, flag)
                else:
                    handle.move_storage(path)
            except Exception:
                handle.move_storage(path)
            self._dirty = True

    # -- settings -----------------------------------------------------------

    def apply_settings(self, values: dict[str, Any]) -> dict[str, Any]:
        """Update config values and apply the ones libtorrent cares about."""
        with self._lock:
            old = dict(self.config.data)
            data = self.config.update(values)
            pack: dict[str, Any] = {}
            if data["max_download_kb"] != old["max_download_kb"]:
                pack["download_rate_limit"] = int(data["max_download_kb"]) * 1024
            if data["max_upload_kb"] != old["max_upload_kb"]:
                pack["upload_rate_limit"] = int(data["max_upload_kb"]) * 1024
            if data["max_connections"] != old["max_connections"]:
                pack["connections_limit"] = max(50, min(5000, int(data["max_connections"])))
            if bool(data["dht"]) != bool(old["dht"]):
                pack["enable_dht"] = bool(data["dht"])
            if bool(data["lsd"]) != bool(old["lsd"]):
                pack["enable_lsd"] = bool(data["lsd"])
            if bool(data["upnp"]) != bool(old["upnp"]):
                pack["enable_upnp"] = bool(data["upnp"])
            if bool(data["natpmp"]) != bool(old["natpmp"]):
                pack["enable_natpmp"] = bool(data["natpmp"])
            if bool(data["encryption"]) != bool(old["encryption"]):
                enc = int(lt.enc_policy.enabled if data["encryption"] else lt.enc_policy.disabled)
                pack["in_enc_policy"] = enc
                pack["out_enc_policy"] = enc
            if pack:
                try:
                    self.session.apply_settings(pack)
                except Exception:
                    pass
            port_changed = int(data["port"]) != int(old["port"])
            if port_changed:
                self._rebind_port(int(data["port"]))
            return data

    def _rebind_port(self, port: int) -> None:
        try:
            self.session.apply_settings({"listen_interfaces": f"0.0.0.0:{port},[::]:{port}"})
            self.session.listen_on(port, port)
        except Exception:
            try:
                self.session.apply_settings({"listen_interfaces": f"0.0.0.0:{port}"})
            except Exception:
                pass

    def reopen_ports(self) -> None:
        try:
            self.session.reopen_map_ports()
        except Exception:
            pass

    # -- snapshots ----------------------------------------------------------

    def _torrent_dict(self, key: str, entry: TorrentEntry) -> dict[str, Any]:
        handle = entry.handle
        st = handle.status()
        state = _state_name(st)
        total = int(st.total) if st.has_metadata else 0
        wanted = int(st.total_wanted) if st.has_metadata else 0
        done = int(getattr(st, "total_wanted_done", st.total_done) or 0)
        down = int(st.download_rate or 0)
        up = int(st.upload_rate or 0)
        progress = float(st.progress or 0.0)
        if not st.has_metadata:
            progress = 0.0
        eta = -1
        if st.has_metadata and 0.0 < progress < 1.0 and down > 0:
            remaining = max(0, wanted - done)
            eta = int(remaining / down)
        payload_down = entry.base_downloaded + int(st.total_payload_download or 0)
        payload_up = entry.base_uploaded + int(st.total_payload_upload or 0)
        # libtorrent does not count files restored by a hash check (or data
        # that was already on disk when resume counters were missing) as
        # downloaded.  Without this, uploaded / downloaded shows an inflated
        # ratio, so verified bytes are the floor for the downloaded amount.
        if st.has_metadata and done > payload_down:
            payload_down = done
        ratio = (payload_up / payload_down) if payload_down > 0 else 0.0
        name = st.name or ""
        if not name:
            name = "Получение метаданных…" if state == "metadata" else key[:16]
        try:
            err = str(st.errc.message()) if state == "error" else ""
        except Exception:
            err = str(getattr(st, "error", "")) if state == "error" else ""
        return {
            "id": key,
            "name": name,
            "state": state,
            "progress": max(0.0, min(1.0, progress)),
            "down": down,
            "up": up,
            "peers": int(st.num_peers or 0),
            "seeds": int(st.num_seeds or 0),
            "connections": int(st.num_connections or 0),
            "total": total,
            "wanted": wanted,
            "done": min(done, wanted) if wanted else done,
            "eta": eta,
            "ratio": round(ratio, 3),
            "added": entry.added_at,
            "save_path": str(st.save_path or self.config["download_dir"]),
            "sequential": entry.sequential,
            "mode": entry.mode,
            "error": err or None,
            "has_metadata": bool(st.has_metadata),
            "num_pieces": int(st.num_pieces or 0),
            "verified_pieces": int(st.verified_pieces or 0),
            "down_limit": int(st.download_limit or 0),
            "up_limit": int(st.upload_limit or 0),
            "tracker_seeds": int(st.num_complete or 0),
            "tracker_leechers": int(st.num_incomplete or 0),
            "uploaded": payload_up,
            "downloaded": payload_down,
            "active_time": _seconds(getattr(st, "active_duration", 0)),
            "magnet": entry.magnet,
        }

    @staticmethod
    def _ledger_row(key: str, t: dict[str, Any]) -> dict[str, Any]:
        wanted = int(t.get("wanted") or 0)
        completed = bool(
            t.get("has_metadata")
            and wanted > 0
            and int(t.get("done") or 0) >= wanted
            and float(t.get("progress") or 0.0) >= 0.999
        )
        return {
            "id": t.get("id") or key,
            "downloaded": int(t.get("downloaded") or 0),
            "uploaded": int(t.get("uploaded") or 0),
            "completed": completed,
            "big": completed and max(int(t.get("total") or 0), wanted) >= 50 * GIB,
        }

    def _achievement_facts(self, torrents: list[dict[str, Any]], now: float) -> dict[str, Any]:
        """Numbers the achievement catalog is checked against."""
        ach = self._achievements
        modes_active: set[str] = set()
        active = 0
        peak_now = 0
        down_rate = 0
        up_rate = 0
        slow_downloading = False
        normal_transferring = False
        rows: list[dict[str, Any]] = []
        for t in torrents:
            state = t.get("state") or ""
            mode = t.get("mode") or MODE_NORMAL
            if state not in ("paused", "error"):
                active += 1
                modes_active.add(mode)
            d = int(t.get("down") or 0)
            u = int(t.get("up") or 0)
            # "Дзен-баланс" only counts exchange happening in balanced mode,
            # not traffic of another torrent in upload/download-only mode.
            if state not in ("paused", "error") and mode == MODE_NORMAL and (d > 0 or u > 0):
                normal_transferring = True
            rows.append(self._ledger_row(t.get("id") or "", t))
            down_rate += d
            up_rate += u
            peak_now = max(peak_now, d, u)
            if state == "downloading" and 0 < d < 100 * 1024:
                slow_downloading = True
        # Lifetime counters are kept in the tracker's ledger, so removing a
        # torrent from the list (and deleting its files/resume data) does not
        # reset cumulative achievements.
        ach.sync_ledger(rows)
        totals = ach.lifetime_totals()
        total_up = int(totals["uploaded"])
        total_down = int(totals["downloaded"])
        ratio = (total_up / total_down) if total_down > 0 else 0.0
        limit_on = int(self.config["max_download_kb"] or 0) > 0 or any(
            int(t.get("down_limit") or 0) > 0 for t in torrents
        )
        transferring = down_rate > 0 or up_rate > 0
        ach.tick(now, modes_active, normal_transferring)
        ach.note_peak_speed(peak_now)
        ach.note_active(active)
        excluded = 0
        for entry in self._entries.values():
            try:
                handle = entry.handle
                info = handle.torrent_file()
                if info is None or info.files().num_files() <= 1:
                    continue
                if any(int(p) == 0 for p in handle.get_file_priorities()):
                    excluded += 1
            except Exception:
                continue
        hour = time.localtime(now).tm_hour
        return {
            "total_upload": total_up,
            "total_download": total_down,
            "max_torrent_upload": int(totals["max_uploaded"]),
            "ratio_1g": ratio if total_down >= GIB else 0.0,
            "ratio_10g": ratio if total_down >= 10 * GIB else 0.0,
            "completed_any": bool(totals["completed_any"]),
            "completed_big": bool(totals["completed_big"]),
            "mode_upload_seconds": ach.mode_seconds["upload"],
            "mode_download_seconds": ach.mode_seconds["download"],
            "mode_normal_seconds": ach.mode_seconds["normal"],
            "mode_switches": ach.mode_switches,
            "sneaky": bool(ach.flags.get("sneaky")),
            "boosts": ach.boost_count,
            "rechecks": ach.recheck_count,
            "excluded_files": excluded,
            "active_peak": ach.active_peak,
            "turtle": bool(limit_on and slow_downloading),
            "burst_adds": ach.burst_adds,
            "pauses": ach.pause_count,
            "app_seconds": ach.app_seconds,
            "night_active": bool(2 <= hour < 5 and transferring),
            "peak_speed": ach.peak_speed,
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            self._drain_alerts()
            torrents = []
            total_down = 0
            total_up = 0
            now = time.time()
            for key, entry in list(self._entries.items()):
                try:
                    item = self._torrent_dict(key, entry)
                    # Still waiting for metadata (magnet): periodically nudge
                    # DHT + trackers so new peers show up without restarting.
                    if item["state"] == "metadata" and now - entry.added_at > 6 and now - entry.last_kick > 30:
                        entry.last_kick = now
                        try:
                            entry.handle.force_dht_announce()
                        except Exception:
                            pass
                        try:
                            entry.handle.force_reannounce()
                        except Exception:
                            pass
                except Exception:
                    continue
                if key in self._recheck_pending:
                    try:
                        st = entry.handle.status()
                        if st.has_metadata:
                            self._recheck_pending.discard(key)
                            sp = str(st.save_path or self.config["download_dir"])
                            if _torrent_files_present(entry.handle, sp):
                                self._check_hold[key] = time.time()
                                entry.handle.force_recheck()
                                self._emit(
                                    "info",
                                    "Проверяю уже скачанные файлы",
                                    f"{st.name or key[:16]}: файлы найдены на диске — сверяю их, чтобы не качать заново.",
                                )
                            else:
                                self._check_hold.pop(key, None)
                    except Exception:
                        self._recheck_pending.discard(key)
                        self._check_hold.pop(key, None)
                held_since = self._check_hold.get(key)
                if held_since is not None and key not in self._recheck_pending and now - held_since >= 0.6:
                    try:
                        cstate = _state_name(entry.handle.status())
                    except Exception:
                        cstate = "checking"
                    if cstate not in ("checking", "metadata", "queued"):
                        self._check_hold.pop(key, None)
                        self._dirty = True
                torrents.append(item)
                total_down += item["down"]
                total_up += item["up"]

            facts = self._achievement_facts(torrents, now)
            self._achievements.evaluate(
                facts,
                now,
                on_unlock=lambda meta: self._emit(
                    "achieve",
                    f"{meta['icon']} {meta['title']}",
                    str(meta.get("desc") or ""),
                ),
            )
            achievements = self._achievements.public(facts)
            self._achievements.maybe_save(now)

            if now - self._last_sample >= 0.85:
                self._history.append([round(now, 2), total_down, total_up])
                self._last_sample = now

            try:
                sst = self.session.status()
            except Exception:
                sst = None
            disk_free = disk_total = 0
            try:
                usage = shutil.disk_usage(self.config["download_dir"])
                disk_free, disk_total = int(usage.free), int(usage.total)
            except Exception:
                pass
            port_mapped = bool(self._port_status["mapped"]) or bool(getattr(sst, "has_incoming_connections", False))
            session = {
                "down": total_down,
                "up": total_up,
                "peers": int(getattr(sst, "num_peers", 0) or 0),
                "dht_nodes": int(getattr(sst, "dht_nodes", 0) or 0),
                "dht_running": bool(self.session.is_dht_running()),
                "listening": bool(self.session.is_listening()),
                "port": int(self.session.listen_port() or 0),
                "port_mapped": port_mapped,
                "mapped_port": int(self._port_status["external_port"] or 0),
                "port_message": self._port_status["message"] or "",
                "has_incoming": bool(getattr(sst, "has_incoming_connections", False)),
                "external_ip": self.external_ip,
                "download_dir": str(self.config["download_dir"]),
                "disk_free": disk_free,
                "disk_total": disk_total,
                "max_download_kb": int(self.config["max_download_kb"]),
                "max_upload_kb": int(self.config["max_upload_kb"]),
                "libtorrent": lt.__version__,
            }
            self._maybe_autosave(now)
            return {
                "ts": now,
                "session": session,
                "torrents": torrents,
                "history": list(self._history),
                "events": list(self._events)[-12:],
                "last_event_id": self._event_seq,
                "achievements": achievements,
            }

    # -- details ------------------------------------------------------------

    def details(self, key: str) -> dict[str, Any]:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                raise KeyError("Торрент не найден")
            handle = entry.handle
            out: dict[str, Any] = {
                "id": key,
                "files": [],
                "peers": [],
                "trackers": [],
                "pieces": [],
                "piece_count": 0,
                "availability": 0.0,
            }
            try:
                st = handle.status()
            except Exception:
                return out

            # pieces map (aggregated to keep the payload small for 4K movies)
            try:
                raw_pieces = list(st.pieces)
                n = len(raw_pieces)
                out["piece_count"] = n
                if n:
                    if n <= _PIECE_BUCKETS:
                        out["pieces"] = [100 if p else 0 for p in raw_pieces]
                    else:
                        bucket = (n + _PIECE_BUCKETS - 1) // _PIECE_BUCKETS
                        buckets = []
                        for start in range(0, n, bucket):
                            chunk = raw_pieces[start : start + bucket]
                            buckets.append(int(round(100 * sum(1 for p in chunk if p) / len(chunk))))
                        out["pieces"] = buckets
                    try:
                        out["availability"] = float(st.distributed_copies or 0.0)
                    except Exception:
                        pass
            except Exception:
                pass

            if not st.has_metadata:
                # still show trackers / peers even without metadata
                self._fill_trackers(handle, out)
                self._fill_peers(handle, out)
                return out

            info = handle.torrent_file()
            if info is not None:
                fs = info.files()
                count = fs.num_files()
                try:
                    prios = list(handle.get_file_priorities())
                except Exception:
                    prios = [4] * count
                try:
                    progress = list(handle.file_progress())
                except Exception:
                    progress = []
                for i in range(count):
                    size = int(fs.file_size(i))
                    done = int(progress[i]) if i < len(progress) else 0
                    prio = int(prios[i]) if i < len(prios) else 4
                    frac = (done / size) if size > 0 else (1.0 if prio else 0.0)
                    if prio == 0:
                        frac = 0.0
                    out["files"].append(
                        {
                            "index": i,
                            "name": fs.file_path(i).replace("\\", "/"),
                            "size": size,
                            "done": min(done, size),
                            "progress": max(0.0, min(1.0, frac)),
                            "priority": prio,
                        }
                    )
            self._fill_trackers(handle, out)
            self._fill_peers(handle, out)
            return out

    def _fill_trackers(self, handle: Any, out: dict[str, Any]) -> None:
        try:
            trackers = handle.trackers()
        except Exception:
            trackers = []
        for tr in trackers or []:
            try:
                if isinstance(tr, dict):
                    url = tr.get("url", "")
                    tier = int(tr.get("tier", 0) or 0)
                    message = str(tr.get("message", "") or tr.get("msg", "") or "")
                    verified = bool(tr.get("verified", False))
                    fails = int(tr.get("fails", 0) or 0)
                    updating = bool(tr.get("updating", False))
                    err = tr.get("last_error") or {}
                    err_code = int(err.get("value", 0) or 0) if isinstance(err, dict) else 0
                    seeds = int(tr.get("scrape_complete", -1) if tr.get("scrape_complete") is not None else -1)
                    leechers = int(tr.get("scrape_incomplete", -1) if tr.get("scrape_incomplete") is not None else -1)
                else:
                    url = getattr(tr, "url", "") or str(tr)
                    tier = int(getattr(tr, "tier", 0) or 0)
                    message = str(getattr(tr, "message", "") or "")
                    verified = bool(getattr(tr, "verified", False))
                    fails = int(getattr(tr, "fails", 0) or 0)
                    updating = False
                    err_code = 0
                    seeds = leechers = -1
                if not url:
                    continue
                if verified:
                    status = "ok"
                    if seeds >= 0 or leechers >= 0:
                        message = f"сидов {max(seeds, 0)} · личей {max(leechers, 0)}"
                    elif not message:
                        message = "работает"
                elif updating:
                    status = "pending"
                    message = message or "отправка анонса…"
                elif err_code or message or fails:
                    status = "error"
                    if not message:
                        message = f"не отвечает (код {err_code})" if err_code else f"нет ответа (попыток: {fails})"
                else:
                    status = "pending"
                    message = message or "ожидание анонса"
                out["trackers"].append(
                    {
                        "url": url,
                        "tier": tier,
                        "message": message,
                        "verified": verified,
                        "fails": fails,
                        "seeds": seeds,
                        "leechers": leechers,
                        "udp": url.lower().startswith("udp://"),
                        "status": status,
                    }
                )
            except Exception:
                continue

    def _fill_peers(self, handle: Any, out: dict[str, Any]) -> None:
        try:
            peers = handle.get_peer_info()
        except Exception:
            peers = []
        info_cls = lt.peer_info
        flag_seed = getattr(info_cls, "seed", 0)
        flag_rc4 = getattr(info_cls, "rc4_encrypted", 0)
        flag_plain = getattr(info_cls, "plaintext_encrypted", 0)
        flag_connecting = getattr(info_cls, "connecting", 0)
        flag_handshake = getattr(info_cls, "handshake", 0)
        flag_upload_only = getattr(info_cls, "upload_only", 0)
        flag_utp = getattr(info_cls, "utp_socket", 0)
        if not isinstance(flag_utp, int) or flag_utp <= 0:
            # libtorrent 2.1 python binding no longer exposes this constant
            flag_utp = 0
        for peer in peers or []:
            try:
                flags = int(peer.flags)
                tags = []
                if flag_seed and flags & flag_seed:
                    tags.append("seed")
                if (flag_rc4 and flags & flag_rc4) or (flag_plain and flags & flag_plain):
                    tags.append("encrypted")
                if flag_utp and flags & flag_utp:
                    tags.append("uTP")
                if flag_connecting and flags & flag_connecting:
                    tags.append("connecting")
                if flag_handshake and flags & flag_handshake:
                    tags.append("handshake")
                if flag_upload_only and flags & flag_upload_only:
                    tags.append("upload-only")
                ip = getattr(peer, "ip", "")
                if isinstance(ip, (tuple, list)) and len(ip) >= 2:
                    ip_str = f"{ip[0]}:{ip[1]}"
                else:
                    ip_str = str(ip)
                if _is_lan_ip(ip_str):
                    tags.append("LAN")
                client = getattr(peer, "client", b"")
                if isinstance(client, (bytes, bytearray)):
                    client = client.decode("utf-8", "replace")
                client = str(client or "").strip()
                if not client:
                    client = "подключение…" if (flag_connecting and flags & flag_connecting) else "неизвестный клиент"
                out["peers"].append(
                    {
                        "ip": ip_str,
                        "client": client,
                        "down": int(getattr(peer, "down_speed", 0) or 0),
                        "up": int(getattr(peer, "up_speed", 0) or 0),
                        "progress": float(getattr(peer, "progress", 0.0) or 0.0),
                        "tags": tags,
                    }
                )
            except Exception:
                continue
        out["peers"].sort(key=lambda p: (p["down"], p["up"]), reverse=True)
        del out["peers"][80:]

    # -- persistence --------------------------------------------------------

    RESUME_AUTOSAVE_INTERVAL = 15.0

    def _write_resume_file(self) -> bool:
        """Atomically persist every torrent's latest known resume blob."""
        with self._lock:
            if not self._entries:
                try:
                    atomic_write(
                        self.RESUME_FILE,
                        json.dumps({"version": 1, "torrents": []}, ensure_ascii=False),
                    )
                    self._last_resume_write = time.time()
                    self._resume_changed = False
                    return True
                except Exception:
                    return False
            torrents = []
            for key, entry in self._entries.items():
                buf = self._resume_buffers.get(key)
                if not buf:
                    continue
                try:
                    save_path = str(entry.handle.status().save_path)
                except Exception:
                    save_path = self.config["download_dir"]
                torrents.append(
                    {
                        "id": key,
                        "resume": base64.b64encode(buf).decode("ascii"),
                        "save_path": save_path,
                        "added": entry.added_at,
                        "magnet": entry.magnet,
                        "sequential": entry.sequential,
                        "mode": entry.mode,
                        "up_limit_backup": entry.up_limit_backup,
                    }
                )
            if not torrents:
                return False
            try:
                atomic_write(
                    self.RESUME_FILE,
                    json.dumps({"version": 1, "torrents": torrents}, ensure_ascii=False),
                )
                self._last_resume_write = time.time()
                self._resume_changed = False
                return True
            except Exception:
                return False

    def _maybe_autosave(self, now: float) -> None:
        """Ask libtorrent for fresh resume data every 15s.

        The alerts are written to disk by _drain_alerts(), so progress survives
        a crash / power loss instead of only being saved on a clean exit.
        """
        if not self._entries:
            return
        if not self._dirty and now - self._last_autosave < self.RESUME_AUTOSAVE_INTERVAL:
            return
        self._last_autosave = now
        self._dirty = False
        for entry in list(self._entries.values()):
            try:
                # save_info_dict embeds the .torrent metadata so after a reboot
                # we can verify existing files without fetching metadata again.
                entry.handle.save_resume_data(lt.save_resume_flags_t.save_info_dict)
            except Exception:
                pass

    def save_state(self, wait: float = 4.0) -> None:
        """Ask libtorrent for resume data and write it to disk.

        Wait until libtorrent actually delivers a fresh save_resume_data_alert
        for every torrent.  (torrent_handle has no ``id()`` in libtorrent 2.x,
        and writing the previous buffer blindly could persist stale progress.)
        """
        with self._lock:
            entries = dict(self._entries)
            before = {key: self._resume_gen.get(key, 0) for key in entries}
            for entry in entries.values():
                try:
                    entry.handle.save_resume_data(lt.save_resume_flags_t.save_info_dict)
                except Exception:
                    pass
            deadline = time.time() + wait
            pending = set(entries.keys())
            while pending and time.time() < deadline:
                self._drain_alerts()
                for key in list(pending):
                    if self._resume_gen.get(key, 0) > before.get(key, 0):
                        pending.discard(key)
                if pending:
                    time.sleep(0.05)

            self._write_resume_file()
            self.config.save()
            self._achievements.save(force=True)
            self.save_dht_state()

    def shutdown(self) -> None:
        try:
            self.save_state(wait=3.0)
        finally:
            try:
                self.save_dht_state()
            except Exception:
                pass
            try:
                self.session.abort()
            except Exception:
                try:
                    self.session.pause()
                except Exception:
                    pass
