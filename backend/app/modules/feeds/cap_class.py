"""NSE cash size for a matched name.

Large, mid, and small follow the public Nifty 100, Midcap 150, and Smallcap 250
lists. A matched cash name outside those three is Micro cap. A last price under
₹10 on that smaller name is Penny. The lists are cached on this worker and
read again from NSE when that copy is older than one day.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
import threading
import urllib.request
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

logger = logging.getLogger("quantivo.feeds")

_CACHE_NAME = "nse_caps.json"
_CACHE_MAX_AGE = timedelta(days=1)
_RETRY_AFTER = timedelta(hours=1)
_BACKEND_ROOT = Path(__file__).resolve().parents[3]
_PENNY_UNDER = Decimal("10")
_SYMBOL = re.compile(r"^[A-Z0-9&.-]+$")
_KINDS = ("large", "mid", "small", "micro")
_SOURCES = (
    ("large", "https://nsearchives.nseindia.com/content/indices/ind_nifty100list.csv"),
    ("mid", "https://nsearchives.nseindia.com/content/indices/ind_niftymidcap150list.csv"),
    ("small", "https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv"),
    ("micro", "https://nsearchives.nseindia.com/content/indices/ind_niftymicrocap250_list.csv"),
)
_MIN_COUNT = {"large": 90, "mid": 140, "small": 240, "micro": 240}
_LOCK = threading.Lock()
_LOADED: dict[str, str] | None = None
_LOADED_AT: datetime | None = None
_NEXT_TRY: datetime | None = None
_REFRESHING = False

LABELS = {
    "large": "Large cap",
    "mid": "Mid cap",
    "small": "Small cap",
    "micro": "Micro cap",
    "penny": "Penny",
}
HINTS = {
    "large": "This name is in the Nifty 100.",
    "mid": "This name is in the Nifty Midcap 150.",
    "small": "This name is in the Nifty Smallcap 250.",
    "micro": "This NSE cash name is outside the Nifty 100, Midcap 150, and Smallcap 250.",
    "penny": "The last price is under ₹10, and this name is outside the large, mid, and small cap indices.",
}


def parse_index_members(text: str) -> set[str]:
    """Symbols from one NSE index constituent file. The header row is skipped."""

    found: set[str] = set()
    for row in csv.reader(io.StringIO(text)):
        if len(row) < 3:
            continue
        symbol = row[2].strip().upper()
        if symbol == "SYMBOL" or row[0].strip().casefold() == "company name":
            continue
        if _SYMBOL.fullmatch(symbol):
            found.add(symbol)
    return found


def build_cap_table(members: dict[str, set[str]]) -> dict[str, str]:
    """One size per symbol. A name that appears in two lists keeps the larger size."""

    table: dict[str, str] = {}
    for kind in _KINDS:
        for symbol in members.get(kind, ()):
            table.setdefault(symbol, kind)
    return table


def listed_cap(
    symbol: str,
    table: dict[str, str] | None,
    last_price: Decimal | None,
) -> str | None:
    """The size word for one matched NSE cash symbol. None when the lists are absent."""

    if not table:
        return None
    kind = table.get(symbol.strip().upper(), "micro")
    if kind == "micro" and last_price is not None and Decimal(0) < last_price < _PENNY_UNDER:
        return "penny"
    return kind


def get_cap_table() -> dict[str, str] | None:
    """Return the size lists. A copy older than one day is read again from NSE.

    Tests set NSE_CAP_LIST=off and skip the download. A failed download keeps
    the last list and waits an hour before trying again.
    """

    if os.environ.get("NSE_CAP_LIST") == "off":
        return None
    now = datetime.now(UTC)
    with _LOCK:
        if not _should_fetch(now):
            return _LOADED
        if _REFRESHING:
            return _LOADED
        _mark_refreshing()
    try:
        loaded = _fetch_table()
    except Exception:
        logger.exception("NSE cap list refresh failed")
        loaded = None
    with _LOCK:
        _store_refresh(loaded)
        return _LOADED


def reset_cap_table_cache() -> None:
    global _LOADED, _LOADED_AT, _NEXT_TRY, _REFRESHING
    with _LOCK:
        _LOADED = None
        _LOADED_AT = None
        _NEXT_TRY = None
        _REFRESHING = False


def _should_fetch(now: datetime) -> bool:
    """True when memory has no fresh list and the last failed try has elapsed."""

    if _NEXT_TRY is not None and now < _NEXT_TRY:
        return False
    if _LOADED is not None and _LOADED_AT is not None and now - _LOADED_AT <= _CACHE_MAX_AGE:
        return False
    return True


def _mark_refreshing() -> None:
    global _REFRESHING
    _REFRESHING = True


def _store_refresh(loaded: tuple[dict[str, str], datetime] | None) -> None:
    global _LOADED, _LOADED_AT, _NEXT_TRY, _REFRESHING
    _REFRESHING = False
    _NEXT_TRY = datetime.now(UTC) + _RETRY_AFTER
    if loaded is None:
        return
    table, fetched = loaded
    _LOADED = table
    _LOADED_AT = fetched
    if datetime.now(UTC) - fetched <= _CACHE_MAX_AGE:
        _NEXT_TRY = None
    logger.info("NSE cap lists loaded symbols=%s", len(_LOADED))


def _fetch_table() -> tuple[dict[str, str], datetime] | None:
    """A saved copy from the last day, otherwise a new download. None if both fail."""

    fresh = _read_cache(allow_stale=False)
    if fresh is not None:
        return fresh
    downloaded = _download_cache()
    if downloaded is None:
        stale = _read_cache(allow_stale=True)
        return stale
    return downloaded, datetime.now(UTC)


def _cache_path() -> Path:
    return _BACKEND_ROOT / "data" / _CACHE_NAME


def _read_cache(*, allow_stale: bool) -> tuple[dict[str, str], datetime] | None:
    path = _cache_path()
    if not path.is_file():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        fetched = datetime.fromisoformat(payload["fetched_at"])
        rows = payload.get("rows") or {}
    except (OSError, KeyError, ValueError, json.JSONDecodeError):
        return None
    if fetched.tzinfo is None:
        fetched = fetched.replace(tzinfo=UTC)
    if not allow_stale and datetime.now(UTC) - fetched > _CACHE_MAX_AGE:
        return None
    table = {
        str(symbol).strip().upper(): str(kind)
        for symbol, kind in rows.items()
        if str(kind) in _KINDS and _SYMBOL.fullmatch(str(symbol).strip().upper())
    }
    if not table:
        return None
    return table, fetched


def _download_cache() -> dict[str, str] | None:
    members: dict[str, set[str]] = {}
    for kind, url in _SOURCES:
        request = urllib.request.Request(url, headers={"User-Agent": "Quantivo/1.0"})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                text = response.read().decode("utf-8", errors="replace")
        except OSError:
            logger.exception("NSE cap list download failed kind=%s", kind)
            return None
        found = parse_index_members(text)
        if len(found) < _MIN_COUNT[kind]:
            logger.warning("NSE cap list was short kind=%s count=%s", kind, len(found))
            return None
        members[kind] = found
    table = build_cap_table(members)
    path = _cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    body = {
        "fetched_at": datetime.now(UTC).isoformat(),
        "source": "nse_index_lists",
        "rows": table,
    }
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(body), encoding="utf-8")
    temporary.replace(path)
    return table
