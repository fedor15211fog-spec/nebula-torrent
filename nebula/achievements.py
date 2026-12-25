"""Achievements ("ачивки") catalog and persistent progress tracker.

Progress lives in its own JSON file (``%APPDATA%\\NebulaTorrent\\achievements.json``)
so unlocking a badge never touches resume data or config.  The engine feeds the
tracker a small ``facts`` dict on every snapshot; the tracker accrues time-based
stats, unlocks whatever crossed its threshold and optionally exposes a
serialisable summary to the UI.

Ideas for the catalog were co-written with Gemini (see the release notes):
"Герой" and "Жлоб" are the user's own, the rest are tied to real Nebula
features (manual transfer modes, lifetime counters, trackers, recheck, files).
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Callable

from .util import atomic_write

GIB = 1024 ** 3
TIB = 1024 ** 4

CATEGORIES: list[dict[str, str]] = [
    {"id": "sharing", "title": "Раздача и карма"},
    {"id": "download", "title": "Загрузка"},
    {"id": "modes", "title": "Режимы"},
    {"id": "features", "title": "Фишки Nebula"},
    {"id": "time", "title": "Время и скорость"},
]


def _item(
    id: str,
    title: str,
    desc: str,
    icon: str,
    category: str,
    metric: str,
    target: float,
    unit: str,
    secret: bool = False,
) -> dict[str, Any]:
    return {
        "id": id,
        "title": title,
        "desc": desc,
        "icon": icon,
        "category": category,
        "metric": metric,
        "target": target,
        "unit": unit,
        "secret": secret,
    }


CATALOG: list[dict[str, Any]] = [
    # --- sharing & karma -------------------------------------------------
    _item(
        "first_gig", "Проба пера", "Раздать 1 ГБ суммарно за всё время.",
        "🌱", "sharing", "total_upload", GIB, "bytes",
    ),
    _item(
        "hero", "Герой", "Раздать 100 ГБ в одном торренте. Пиры скажут спасибо!",
        "🦸", "sharing", "max_torrent_upload", 100 * GIB, "bytes",
    ),
    _item(
        "legend", "Легенда", "Раздать 500 ГБ в одном торренте.",
        "👑", "sharing", "max_torrent_upload", 500 * GIB, "bytes",
    ),
    _item(
        "philanthropist", "Меценат", "Раздать 1 ТБ суммарно за всё время.",
        "😇", "sharing", "total_upload", TIB, "bytes",
    ),
    _item(
        "altruist", "Альтруист", "Поднять общий рейтинг до 1.0, скачав хотя бы 1 ГБ.",
        "⚖️", "sharing", "ratio_1g", 1.0, "ratio",
    ),
    _item(
        "robinhood", "Робин Гуд", "Общий рейтинг 2.0 при скачанных 10 ГБ и больше.",
        "🏹", "sharing", "ratio_10g", 2.0, "ratio",
    ),
    _item(
        "karma", "Карма плюс", "Общий рейтинг 5.0 при скачанных 10 ГБ и больше.",
        "💎", "sharing", "ratio_10g", 5.0, "ratio",
    ),
    # --- downloading -----------------------------------------------------
    _item(
        "courier", "Курьер", "Скачать 100 ГБ суммарно за всё время.",
        "📦", "download", "total_download", 100 * GIB, "bytes",
    ),
    _item(
        "plyushkin", "Плюшкин", "Скачать 500 ГБ суммарно за всё время. Место на диске ещё осталось?",
        "🗃️", "download", "total_download", 500 * GIB, "bytes",
    ),
    _item(
        "collector", "Коллекционер", "Скачать 1 ТБ суммарно за всё время — удалённые торренты тоже считаются.",
        "🏆", "download", "total_download", TIB, "bytes",
    ),
    _item(
        "finisher", "Финишёр", "Полностью скачать свой первый торрент.",
        "🏁", "download", "completed_any", 1, "bool",
    ),
    _item(
        "heavyweight", "Тяжеловес", "Полностью скачать торрент размером от 50 ГБ.",
        "🏋️", "download", "completed_big", 1, "bool",
    ),
    # --- transfer modes --------------------------------------------------
    _item(
        "zhlob", "Жлоб", "Провести больше 10 минут в режиме «только раздача».",
        "🤑", "modes", "mode_upload_seconds", 600, "seconds",
    ),
    _item(
        "miser", "Скупой рыцарь", "Провести больше часа в режиме «только раздача».",
        "💰", "modes", "mode_upload_seconds", 3600, "seconds",
    ),
    _item(
        "egoist", "Эгоист", "Провести больше 10 минут в режиме «только загрузка».",
        "😈", "modes", "mode_download_seconds", 600, "seconds",
    ),
    _item(
        "zen", "Дзен-баланс", "Час в сбалансированном режиме с активным обменом.",
        "☯️", "modes", "mode_normal_seconds", 3600, "seconds",
    ),
    _item(
        "juggler", "Жонглёр", "Переключить режим торрентов 10 раз.",
        "🎭", "modes", "mode_switches", 10, "count",
    ),
    _item(
        "sneaky", "Хитрый жук", "Включить «только загрузка» для уже завершённого торрента.",
        "🥷", "modes", "sneaky", 1, "bool", secret=True,
    ),
    # --- Nebula features -------------------------------------------------
    _item(
        "necromancer", "Некромант", "Воспользоваться кнопкой «Трекеры», чтобы оживить раздачу.",
        "🔮", "features", "boosts", 1, "count",
    ),
    _item(
        "paranoiac", "Параноик", "Запустить проверку хешей торрента вручную.",
        "🔍", "features", "rechecks", 1, "count",
    ),
    _item(
        "surgeon", "Хирург", "Исключить хотя бы один файл из загрузки многофайлового торрента.",
        "✂️", "features", "excluded_files", 1, "count",
    ),
    _item(
        "octopus", "Осьминог", "Держать 10 торрентов активными одновременно (не на паузе).",
        "🐙", "features", "active_peak", 10, "count",
    ),
    _item(
        "turtle", "Черепаший шаг", "Качать медленнее 100 КБ/с при включённом лимите скорости.",
        "🐢", "features", "turtle", 1, "bool", secret=True,
    ),
    _item(
        "wholesaler", "Оптовик", "Добавить 5 торрентов меньше чем за минуту.",
        "🛒", "features", "burst_adds", 5, "count", secret=True,
    ),
    _item(
        "pause_master", "Мастер паузы", "Ставить торренты на паузу 10 раз.",
        "⏸️", "features", "pauses", 10, "count",
    ),
    # --- time & speed ----------------------------------------------------
    _item(
        "marathon", "Марафонец", "Провести в Nebula Torrent 24 часа суммарно.",
        "🏃", "time", "app_seconds", 86400, "seconds",
    ),
    _item(
        "nightowl", "Полуночник", "Качать или раздавать с 02:00 до 05:00.",
        "🦉", "time", "night_active", 1, "bool",
    ),
    _item(
        "speedster", "Сверхзвук", "Разогнать скорость выше 10 МБ/с.",
        "⚡", "time", "peak_speed", 10 * 1024 * 1024, "bytes_per_sec",
    ),
]

BY_ID: dict[str, dict[str, Any]] = {item["id"]: item for item in CATALOG}


class AchievementTracker:
    """Stores counters and unlocked badges in ``achievements.json``."""

    SAVE_INTERVAL = 10.0
    MODES = ("normal", "download", "upload")

    def __init__(self, path: Path | str):
        self.path = Path(path)
        self.unlocked: dict[str, float] = {}
        self.app_seconds = 0.0
        self.mode_seconds: dict[str, float] = {mode: 0.0 for mode in self.MODES}
        self.mode_switches = 0
        self.pause_count = 0
        self.boost_count = 0
        self.recheck_count = 0
        self.peak_speed = 0
        self.active_peak = 0
        self.burst_adds = 0
        self._adds: list[float] = []
        self.ledger: dict[str, dict[str, Any]] = {}
        self.flags: dict[str, bool] = {"sneaky": False}
        self._last_tick = 0.0
        self._last_save = time.time()
        self._dirty = False
        self._force_save = False
        self.load()

    # -- persistence -------------------------------------------------------

    def _backup_path(self) -> Path:
        return self.path.with_name(self.path.stem + ".backup" + self.path.suffix)

    @staticmethod
    def _read_json(path: Path) -> dict[str, Any] | None:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
        return raw if isinstance(raw, dict) else None

    def load(self) -> None:
        raw = self._read_json(self.path)
        if raw is None:
            raw = self._read_json(self._backup_path())
            if raw is not None:
                # Main file is missing/corrupt: recover the last good copy and
                # let the next save put it back in place.
                self._force_save = True
                _log(self.path.parent, "achievements: main file unreadable, restored from backup")
        if raw is None:
            return
        unlocked = raw.get("unlocked")
        if isinstance(unlocked, dict):
            for key, ts in unlocked.items():
                if key in BY_ID:
                    try:
                        self.unlocked[key] = float(ts)
                    except Exception:
                        self.unlocked[key] = time.time()
        ledger = raw.get("ledger")
        if isinstance(ledger, dict):
            for tid, rec in ledger.items():
                if not isinstance(tid, str) or not isinstance(rec, dict):
                    continue
                self.ledger[tid] = {
                    "downloaded": max(0, int(_num(rec.get("downloaded")))),
                    "uploaded": max(0, int(_num(rec.get("uploaded")))),
                    "done": bool(rec.get("done")),
                    "big": bool(rec.get("big")),
                }
        stats = raw.get("stats")
        if not isinstance(stats, dict):
            return
        self.app_seconds = max(0.0, _num(stats.get("app_seconds")))
        modes = stats.get("mode_seconds")
        if isinstance(modes, dict):
            for mode in self.MODES:
                self.mode_seconds[mode] = max(0.0, _num(modes.get(mode)))
        self.mode_switches = max(0, int(_num(stats.get("mode_switches"))))
        self.pause_count = max(0, int(_num(stats.get("pause_count"))))
        self.boost_count = max(0, int(_num(stats.get("boost_count"))))
        self.recheck_count = max(0, int(_num(stats.get("recheck_count"))))
        self.peak_speed = max(0, int(_num(stats.get("peak_speed"))))
        self.active_peak = max(0, int(_num(stats.get("active_peak"))))
        self.burst_adds = max(0, int(_num(stats.get("burst_adds"))))
        flags = stats.get("flags")
        if isinstance(flags, dict):
            for key in self.flags:
                self.flags[key] = bool(flags.get(key, self.flags[key]))

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": 1,
            "unlocked": dict(self.unlocked),
            "ledger": {tid: dict(self.ledger[tid]) for tid in sorted(self.ledger)},
            "stats": {
                "app_seconds": round(self.app_seconds, 3),
                "mode_seconds": {k: round(v, 3) for k, v in self.mode_seconds.items()},
                "mode_switches": self.mode_switches,
                "pause_count": self.pause_count,
                "boost_count": self.boost_count,
                "recheck_count": self.recheck_count,
                "peak_speed": self.peak_speed,
                "active_peak": self.active_peak,
                "burst_adds": self.burst_adds,
                "flags": dict(self.flags),
            },
        }

    def save(self, force: bool = False) -> bool:
        if not self._dirty and not force and not self._force_save:
            return False
        payload = json.dumps(self.to_dict(), ensure_ascii=False, indent=1)
        try:
            atomic_write(self.path, payload)
        except Exception:
            return False
        try:
            atomic_write(self._backup_path(), payload)
        except Exception:
            pass
        self._dirty = False
        self._force_save = False
        self._last_save = time.time()
        return True

    def maybe_save(self, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        if not self._dirty and not self._force_save:
            return False
        if self._force_save or now - self._last_save >= self.SAVE_INTERVAL:
            return self.save()
        return False

    # -- counters ----------------------------------------------------------

    def tick(self, now: float, modes_active: set[str] | list[str], transferring: bool) -> None:
        """Accrue app / mode runtime from one snapshot to the next.

        A gap larger than a few seconds means the app was suspended or the
        machine slept; that time is not credited to any mode.
        """
        last = self._last_tick
        self._last_tick = now
        if last <= 0 or now <= last:
            return
        delta = now - last
        if delta > 10.0:
            return
        delta = min(delta, 2.5)
        self.app_seconds += delta
        active = set(modes_active)
        for mode in ("upload", "download"):
            if mode in active:
                self.mode_seconds[mode] += delta
        if "normal" in active and transferring:
            self.mode_seconds["normal"] += delta
        self._dirty = True

    def note_mode_switch(self, new_mode: str, completed: bool) -> None:
        self.mode_switches += 1
        if new_mode == "download" and completed:
            self.flags["sneaky"] = True
        self._dirty = True

    def note_pause(self) -> None:
        self.pause_count += 1
        self._dirty = True

    def note_boost(self) -> None:
        self.boost_count += 1
        self._dirty = True

    def note_recheck(self) -> None:
        self.recheck_count += 1
        self._dirty = True

    def note_add(self, now: float) -> None:
        self._adds = [t for t in self._adds if now - t <= 60.0] + [now]
        self.burst_adds = max(self.burst_adds, len(self._adds))
        self._dirty = True

    def note_peak_speed(self, speed: int | float) -> None:
        speed = int(speed or 0)
        if speed > self.peak_speed:
            self.peak_speed = speed
            self._dirty = True

    def note_active(self, count: int) -> None:
        count = max(0, int(count or 0))
        if count > self.active_peak:
            self.active_peak = count
            self._dirty = True

    # -- cumulative ledger -------------------------------------------------

    def sync_ledger(self, torrents: list[dict[str, Any]]) -> None:
        """Remember lifetime counters of every torrent ever seen.

        The engine only reports torrents that are currently loaded, and
        deleting a torrent also removes its resume data.  Without this ledger
        the bytes of a removed torrent would vanish from cumulative
        achievements ("Курьер", "Коллекционер", "Меценат", ...), making a
        terabyte impossible to reach on a normal disk.  Values are stored as
        maxima per info-hash, so re-adding the same torrent never counts the
        same bytes twice.
        """
        for item in torrents:
            tid = str(item.get("id") or "")
            if not tid:
                continue
            down = max(0, int(item.get("downloaded") or 0))
            up = max(0, int(item.get("uploaded") or 0))
            done = bool(item.get("completed"))
            big = bool(item.get("big"))
            rec = self.ledger.get(tid)
            if rec is None:
                if down <= 0 and up <= 0 and not done:
                    continue
                self.ledger[tid] = {"downloaded": down, "uploaded": up, "done": done, "big": big}
                self._dirty = True
                continue
            if down > rec["downloaded"]:
                rec["downloaded"] = down
                self._dirty = True
            if up > rec["uploaded"]:
                rec["uploaded"] = up
                self._dirty = True
            if done and not rec["done"]:
                rec["done"] = True
                self._dirty = True
            if big and not rec["big"]:
                rec["big"] = True
                self._dirty = True

    def lifetime_totals(self) -> dict[str, Any]:
        """Cumulative byte counters across current and removed torrents."""
        rows = list(self.ledger.values())
        return {
            "uploaded": sum(int(r["uploaded"]) for r in rows),
            "downloaded": sum(int(r["downloaded"]) for r in rows),
            "max_uploaded": max((int(r["uploaded"]) for r in rows), default=0),
            "completed_any": any(bool(r["done"]) for r in rows),
            "completed_big": any(bool(r["big"]) for r in rows),
        }

    # -- evaluation --------------------------------------------------------

    def evaluate(
        self,
        facts: dict[str, Any],
        now: float,
        on_unlock: Callable[[dict[str, Any]], None] | None = None,
    ) -> list[dict[str, Any]]:
        newly: list[dict[str, Any]] = []
        for item in CATALOG:
            if item["id"] in self.unlocked:
                continue
            value = facts.get(item["metric"], 0) or 0
            reached = bool(value) if item["unit"] == "bool" else value >= item["target"]
            if not reached:
                continue
            self.unlocked[item["id"]] = now
            newly.append(item)
        if newly:
            self._dirty = True
            self._force_save = True
            if on_unlock is not None:
                for item in newly:
                    try:
                        on_unlock(item)
                    except Exception:
                        pass
        return newly

    def public(self, facts: dict[str, Any]) -> dict[str, Any]:
        unlocked_count = 0
        categories: list[dict[str, Any]] = []
        for cat in CATEGORIES:
            entries: list[dict[str, Any]] = []
            for item in CATALOG:
                if item["category"] != cat["id"]:
                    continue
                is_unlocked = item["id"] in self.unlocked
                hidden = bool(item.get("secret")) and not is_unlocked
                entry: dict[str, Any] = {
                    "id": item["id"],
                    "category": item["category"],
                    "icon": "❓" if hidden else item["icon"],
                    "title": "???" if hidden else item["title"],
                    "desc": "Секретное достижение" if hidden else item["desc"],
                    "secret": bool(item.get("secret")),
                    "unit": item["unit"],
                    "target": item["target"],
                    "unlocked": is_unlocked,
                    "unlocked_at": self.unlocked.get(item["id"]),
                    "progress": None,
                    "percent": 0,
                }
                if is_unlocked:
                    unlocked_count += 1
                    entry["percent"] = 100
                    if item["unit"] == "bool":
                        entry["progress"] = 1
                    else:
                        value = _num(facts.get(item["metric"]))
                        entry["progress"] = max(value, item["target"])
                elif not hidden and item["unit"] != "bool":
                    value = max(0.0, _num(facts.get(item["metric"])))
                    entry["progress"] = value
                    if item["target"]:
                        entry["percent"] = max(0, min(99, int(100 * value / item["target"])))
                entries.append(entry)
            categories.append({"id": cat["id"], "title": cat["title"], "items": entries})
        total = len(CATALOG)
        return {
            "unlocked": unlocked_count,
            "total": total,
            "percent": int(round(100 * unlocked_count / total)) if total else 0,
            "categories": categories,
        }


def _log(dirpath: Path, message: str) -> None:
    try:
        with open(dirpath / "nebula.log", "a", encoding="utf-8") as fh:
            fh.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")
    except Exception:
        pass


def _num(value: Any) -> float:
    try:
        if isinstance(value, bool):
            return float(int(value))
        return float(value or 0)
    except Exception:
        return 0.0
