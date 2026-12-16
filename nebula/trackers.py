"""Public tracker list + magnet helpers.

Most "cannot connect to peers" cases with magnets are simply a magnet without
trackers combined with a DHT that is slow/blocked.  We always top magnets up
with this list so the swarm is reachable over several independent channels.
"""

from __future__ import annotations

import re
from urllib.parse import parse_qsl, quote, urlsplit

# Curated list: only trackers that actually answered during the latest live
# check (the old list was half dead, which made "нет пиров" far more likely).
# Order matters: merge_trackers() takes the first ones first.
PUBLIC_TRACKERS: list[str] = [
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker.opentrackr.com:1337/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://tracker2.dler.org:80/announce",
    "udp://tracker.internetwarriors.net:1337/announce",
    "udp://tracker.wildkat.net:6969/announce",
    "udp://tracker-udp.gbitt.info:80/announce",
    "https://tracker.zhuqiy.com:443/announce",
    "https://tracker.tamersunion.org:443/announce",
    "udp://tracker.tiny-vps.com:6969/announce",
]

DHT_BOOTSTRAP = [
    ("router.bittorrent.com", 6881),
    ("dht.transmissionbt.com", 6881),
    ("router.utorrent.com", 6881),
    ("dht.libtorrent.org", 25401),
    ("router.bitcomet.com", 6881),
]

_BTIH_RE = re.compile(r"xt=urn(?::|%3A)btih(?::|%3A)([0-9a-fA-F]{40}|[A-Za-z2-7]{32})", re.IGNORECASE)
# BitTorrent v2 magnets: xt=urn:btmh:1220<64 hex chars> (sha2-256 multihash)
_BTMH_RE = re.compile(r"xt=urn(?::|%3A)btmh(?::|%3A)(?:1220)?([0-9a-fA-F]{64})", re.IGNORECASE)


def magnet_trackers(uri: str) -> list[str]:
    """Return the ``tr`` parameters of a magnet URI."""
    if not uri.startswith("magnet:"):
        return []
    parts = urlsplit(uri)
    return [v for k, v in parse_qsl(parts.query, keep_blank_values=True) if k == "tr"]


def magnet_info_hash(uri: str) -> str:
    """Extract the btih (hex, lower-case) from a magnet without libtorrent."""
    m = _BTIH_RE.search(uri or "")
    if not m:
        m2 = _BTMH_RE.search(uri or "")
        return m2.group(1).lower() if m2 else ""
    raw = m.group(1)
    if len(raw) == 40:
        return raw.lower()
    import base64

    try:
        return base64.b32decode(raw.upper()).hex()
    except Exception:
        return ""


def merge_trackers(uri: str, limit: int = 12) -> str:
    """Return a magnet URI with public trackers appended (deduplicated).

    Existing query parameters are left byte-for-byte intact (re-encoding them
    can break the btih / base32 form), we only append ``&tr=`` entries.
    """
    if not uri.startswith("magnet:"):
        return uri
    existing = magnet_trackers(uri)
    seen = {t.strip().lower() for t in existing}
    additions: list[str] = []
    for tracker in PUBLIC_TRACKERS:
        if tracker.lower() in seen:
            continue
        if len(existing) + len(additions) >= limit:
            break
        additions.append(tracker)
        seen.add(tracker.lower())
    if not additions:
        return uri
    sep = "&" if "?" in uri else "?"
    if uri.endswith("&") or uri.endswith("?"):
        sep = ""
    return uri + sep + "&".join("tr=" + quote(t, safe="") for t in additions)


def dedupe_trackers(urls: list[str]) -> list[str]:
    out: list[str] = []
    seen = set()
    for url in urls:
        url = url.strip()
        if not url or url.lower() in seen:
            continue
        seen.add(url.lower())
        out.append(url)
    return out
