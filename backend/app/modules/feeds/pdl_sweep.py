"""Turn a PDL Sweep live payload into calls. History is included."""

from __future__ import annotations

import logging
import os
import re
from datetime import date, datetime
from dataclasses import dataclass, replace
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.feeds.equity_directory import FORMER_LISTINGS, get_equity_directory
from app.modules.feeds.equity_parser import session_horizon
from app.modules.feeds.models import SourceFeed
from app.modules.feeds.normalize import _expires_at, match_posted_name
from app.modules.feeds.service import PollReport
from app.modules.scanners.models import SourceChannel
from app.modules.signals.models import Signal
from app.modules.signals.normalization import NormalizedSignal
from app.modules.signals.service import IngestOutcome, ingest

logger = logging.getLogger("quantivo.feeds")

IST = ZoneInfo("Asia/Kolkata")
_MONEY = Decimal("0.0001")
_DEFAULT_HORIZON = "Intraday"
_SIDES = {"LONG": "BUY", "SHORT": "SELL"}
_HIT_LINE = re.compile(r"^target_hit=(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$", re.MULTILINE)
_STARS_LINE = re.compile(r"^stars=([1-5])$", re.MULTILINE)
_RATE_LINE = re.compile(r"^hit_rate=(\d{1,3})$", re.MULTILINE)
_HISTORY_LINE = re.compile(r"^history=(\d+)/(\d+)$", re.MULTILINE)
_HIDDEN_NOTE = (
    "target_hit=",
    "stars=",
    "hit_rate=",
    "history=",
    "sweep=",
    "from_entry=",
    "target_gain=",
    "target_15_hit=",
)
_SWEEP_LINE = re.compile(r"^sweep=(\d{2}:\d{2})$", re.MULTILINE)
_FROM_LINE = re.compile(r"^from_entry=([+-]\d+\.\d{2})$", re.MULTILINE)
_GAIN_LINE = re.compile(r"^target_gain=([+-]\d+\.\d{2})$", re.MULTILINE)
_EARLY_LINE = re.compile(r"^target_15_hit=(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$", re.MULTILINE)
_FINAL_HINT = "The last target was touched in this minute. That is the exit."
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_CURRENT_TO_FORMER = {current: former for former, current in FORMER_LISTINGS.items()}


def calls_from_payload(payload: object, *, channel: SourceChannel) -> list[NormalizedSignal]:
    """Map `today` and `history`. A missing horizon is Intraday. A sent horizon is kept."""

    if not isinstance(payload, dict):
        return []
    drafts: list[NormalizedSignal] = []
    seen: set[str] = set()
    for key in ("today", "history"):
        rows = payload.get(key)
        if not isinstance(rows, list):
            continue
        for row in rows:
            draft = _call(row, channel=channel)
            if draft is None or draft.external_ref in seen:
                continue
            seen.add(draft.external_ref)
            drafts.append(draft)
    return drafts


_HTTP_UNREAD = 0
_HTTP_UNREAD_NAMES: list[str] = []
_FAILED: dict = {}
_DESK_WARNING: str | None = None
# Full PDL live warning for the Q Scanner (http_api) list only — not Mani's tab / Calls light.
_PDL_FEED_WARNING: str | None = None


def http_unread() -> int:
    return _HTTP_UNREAD


def http_unread_names() -> list[str]:
    return list(_HTTP_UNREAD_NAMES)


# Routine PDL Nifty-100 tape catch-up / seed pause — not a Mani/Telegram outage.
_PDL_COVERAGE = re.compile(
    r"Live 5m bars ready for \d+/\d+ names[^.]*\.\s*(?:Signals appear as bars load\.)?",
    re.IGNORECASE,
)
_PDL_RATE_LIMIT = re.compile(
    r"PDL (?:seed/gap-fill )?warmer paused[^.]*\.",
    re.IGNORECASE,
)
_PDL_LAG = re.compile(
    r"Some 5m books lag the tape[^.]*\.",
    re.IGNORECASE,
)
# Shared FYERS auth / prior-session failures may amber the global Calls light.
_GLOBAL_DESK = re.compile(
    r"FYERS (TOTP|session)|warmer cannot|Prior session .+ OHLC missing|TOTP sign-in blocked",
    re.IGNORECASE,
)


def desk_warning() -> str | None:
    """Auth / prior-session failures for the global Calls light (not PDL coverage or rate-limit pause)."""
    return _DESK_WARNING


def pdl_feed_warning() -> str | None:
    """PDL live warning for the Q Scanner channel list only."""
    return _PDL_FEED_WARNING


def auth_desk_warning(text: str | None) -> str | None:
    """Keep FYERS auth lines for the Calls light; drop PDL coverage and warmer rate-limit pauses."""
    if not text or not text.strip():
        return None
    cleaned = _PDL_COVERAGE.sub(" ", text)
    cleaned = _PDL_RATE_LIMIT.sub(" ", cleaned)
    cleaned = _PDL_LAG.sub(" ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip().strip(" ·")
    if not cleaned or not _GLOBAL_DESK.search(cleaned):
        return None
    return cleaned


def _remember_desk_warning(payload: dict) -> None:
    """Split global Calls-light auth from Q Scanner PDL feed warnings."""
    global _DESK_WARNING, _PDL_FEED_WARNING
    raw = payload.get("warning")
    if isinstance(raw, str) and raw.strip():
        _PDL_FEED_WARNING = raw.strip()
    else:
        _PDL_FEED_WARNING = None

    if isinstance(raw, str):
        auth = auth_desk_warning(raw)
        if auth:
            _DESK_WARNING = auth
            return
    # TOTP renew blocked while the access token is still valid is not a warmer outage.
    if payload.get("fyers_totp_blocked") and payload.get("fyers_session_active") is False:
        until = payload.get("fyers_totp_blocked_until") or "later"
        _DESK_WARNING = (
            f"FYERS TOTP sign-in blocked until {until} — no valid session, so the PDL warmer "
            "cannot refresh 5m bars."
        )
        if _PDL_FEED_WARNING is None:
            _PDL_FEED_WARNING = _DESK_WARNING
        return
    if payload.get("fyers_session_active") is False:
        _DESK_WARNING = (
            "FYERS session inactive — PDL warmer cannot fetch bars. Check Admin → FYERS."
        )
        if _PDL_FEED_WARNING is None:
            _PDL_FEED_WARNING = _DESK_WARNING
        return
    _DESK_WARNING = None


def poll_http_feeds(
    db: Session,
    fetch,
    *,
    now: datetime,
    last_polled: dict,
) -> PollReport:
    """GET each active HTTP feed when its interval is due. Only a PDL body is stored."""

    global _HTTP_UNREAD, _HTTP_UNREAD_NAMES
    feeds = db.scalars(
        select(SourceFeed).where(SourceFeed.kind == "http_api", SourceFeed.status == "active")
    ).all()
    current = {feed.id for feed in feeds}
    for gone in [key for key in _FAILED if key not in current]:
        del _FAILED[gone]
    if not feeds:
        _remember_failures()
        return PollReport("unused", 0, 0, 0, 0, 0)
    created = unchanged = revised = skipped = 0
    for feed in feeds:
        options = feed.options or {}
        interval = int(options.get("poll_seconds") or 15)
        previous = last_polled.get(feed.id)
        if previous is not None and (now - previous).total_seconds() < interval:
            continue
        channel = db.get(SourceChannel, feed.source_channel_id)
        if channel is None or channel.status != "active" or channel.segment != "equity":
            skipped += 1
            continue
        url = str(options.get("url") or "")
        headers = _auth_header(options.get("auth_env"))
        name = _scanner_name(db, channel)
        if headers is None:
            skipped += 1
            _FAILED[feed.id] = name
            last_polled[feed.id] = now
            continue
        try:
            payload = fetch(url, headers)
        except Exception:
            logger.warning("http feed unread host=%s", _host(url))
            skipped += 1
            _FAILED[feed.id] = name
            continue
        last_polled[feed.id] = now
        if not isinstance(payload, dict) or ("today" not in payload and "history" not in payload):
            logger.info("http feed skipped host=%s reason=not_pdl_sweep", _host(url))
            skipped += 1
            _FAILED[feed.id] = name
            continue
        _FAILED.pop(feed.id, None)
        _remember_desk_warning(payload)
        tally = {"created": 0, "unchanged": 0, "revised": 0, "skipped": 0}
        for draft in calls_from_payload(payload, channel=channel):
            draft = keep_historical_pdl_identity(db, channel.scanner_id, draft)
            outcome = ingest(
                db,
                scanner_id=channel.scanner_id,
                draft=draft,
                correlation_id="pdl-sweep",
            )
            if outcome is IngestOutcome.CREATED:
                tally["created"] += 1
            elif outcome is IngestOutcome.REVISED:
                tally["revised"] += 1
            else:
                tally["unchanged"] += 1
        created += tally["created"]
        unchanged += tally["unchanged"]
        revised += tally["revised"]
        skipped += tally["skipped"]
    _remember_failures()
    return PollReport("used", len(feeds), created, unchanged, revised, skipped)


def _remember_failures() -> None:
    global _HTTP_UNREAD, _HTTP_UNREAD_NAMES
    names: list[str] = []
    for name in _FAILED.values():
        if name not in names:
            names.append(name)
    _HTTP_UNREAD = len(_FAILED)
    _HTTP_UNREAD_NAMES = names


def _scanner_name(db: Session, channel: SourceChannel) -> str:
    from app.modules.scanners.models import Scanner

    scanner = db.get(Scanner, channel.scanner_id)
    if scanner is None or not str(scanner.name).strip():
        return "Q Scanner"
    return str(scanner.name).strip()


def historical_pdl_ref(external_ref: str) -> str | None:
    """Former-ticker identity for the same desk call, or None when the ticker did not change."""

    parts = str(external_ref or "").split(":")
    if len(parts) != 5 or parts[0] != "pdl":
        return None
    former = _CURRENT_TO_FORMER.get(parts[1])
    if not former:
        return None
    return f"pdl:{former}:{parts[2]}:{parts[3]}:{parts[4]}"


def keep_historical_pdl_identity(db: Session, scanner_id: UUID, draft: NormalizedSignal) -> NormalizedSignal:
    """Keep the stored historical ref when the desk now posts the current listing."""

    historical = historical_pdl_ref(draft.external_ref)
    if historical is None:
        return draft
    found = db.scalar(
        select(Signal.id).where(
            Signal.scanner_id == scanner_id,
            Signal.external_ref == historical,
        )
    )
    if found is None:
        return draft
    extra = db.scalar(
        select(Signal).where(
            Signal.scanner_id == scanner_id,
            Signal.external_ref == draft.external_ref,
        )
    )
    if extra is not None and extra.id != found:
        _drop_unused_pdl_duplicate(db, extra)
    return replace(draft, external_ref=historical)


def _drop_unused_pdl_duplicate(db: Session, extra: Signal) -> None:
    """Remove a later current-listing copy when the historical call is already stored."""

    from app.modules.orders.models import OrderIntent

    blocked = db.scalar(select(OrderIntent.id).where(OrderIntent.signal_id == extra.id).limit(1))
    if blocked is not None:
        logger.warning(
            "pdl duplicate kept id=%s ref=%s reason=order_intent",
            extra.id,
            extra.external_ref,
        )
        return
    logger.info("pdl duplicate removed ref=%s", extra.external_ref)
    db.delete(extra)
    db.flush()


def _call(row: object, *, channel: SourceChannel) -> NormalizedSignal | None:
    if not isinstance(row, dict):
        return None
    posted = str(row.get("symbol") or "").strip().upper()
    if not posted or len(posted) > 32 or any(char.isspace() for char in posted):
        return None
    side = _SIDES.get(str(row.get("signal") or "").strip().upper())
    trigger = _money(row.get("entry"))
    stop = _money(row.get("stop"))
    target = _money(row.get("target"))
    if side is None or trigger is None or stop is None or target is None:
        return None
    targets = _targets(side, trigger, target, _money(row.get("target_15")))
    trade_day = _day(row.get("trade_date"))
    clock = _hhmm(str(row.get("signal_time") or ""))
    if trade_day is None or clock is None:
        return None
    # Desk identity stays on the posted ticker; display/quote/Buy use the current NSE listing.
    symbol, match_status, _note_match = match_posted_name(posted, get_equity_directory())
    published = datetime(trade_day.year, trade_day.month, trade_day.day, *clock, tzinfo=IST)
    horizon = _horizon(row)
    intraday = session_horizon(horizon)
    return NormalizedSignal(
        external_ref=(
            f"pdl:{posted}:{trade_day.isoformat()}:{clock[0]:02d}:{clock[1]:02d}"[:128]
        ),
        symbol=symbol,
        exchange="NSE",
        side=side,
        timeframe="INTRADAY" if intraday else "POSITIONAL",
        product_hint="MIS" if intraday else "CNC",
        trigger_price=trigger,
        stop_loss=stop,
        targets=targets,
        provider_note=_note(row),
        status="active",
        published_at=published,
        expires_at=_expires(horizon, published, trade_day),
        segment=channel.segment,
        channel_code=channel.code,
        horizon_raw=horizon,
        lot_size=1,
        match_status=match_status,
        origin="channel",
    )


def outcome_guide(
    note: str | None,
    guide: str,
    *,
    now: datetime | None = None,
) -> tuple[str, str, str] | None:
    """Desk HIT closes the call. Board target is 1.75R; 1.5R is the earlier touch."""

    if guide == "no_symbol":
        return None
    found = _HIT_LINE.search(note or "")
    if found is not None:
        return "final", _final_label(found.group(1), found.group(2), now, prefix="Final"), _FINAL_HINT
    early = _EARLY_LINE.search(note or "")
    if early is not None:
        # Not "Final" — that word is reserved for the 1.75R board hit.
        return (
            "final",
            _final_label(early.group(1), early.group(2), now, prefix="T1 done"),
            "The 1.5R (T1) target was touched. That is an exit on the phone; board Final is 1.75R.",
        )
    return None


def _final_label(day_raw: str, clock: str, now: datetime | None, *, prefix: str) -> str:
    label = f"{prefix} {clock}"
    if now is None:
        return label
    hit_day = date.fromisoformat(day_raw)
    today = now.astimezone(IST).date() if now.tzinfo is not None else now.date()
    if hit_day != today:
        return f"{prefix} {hit_day.day} {_MONTHS[hit_day.month - 1]} {clock}"
    return label


@dataclass(frozen=True)
class DeskFacts:
    hit_rate: int | None = None
    sweep_time: str | None = None
    from_entry_percent: str | None = None
    target_gain_percent: str | None = None
    earlier_hit_label: str | None = None


def desk_facts(note: str | None, *, now: datetime | None = None) -> DeskFacts:
    """Desk columns this app shows beside the call. Missing lines stay off."""

    rate = _RATE_LINE.search(note or "")
    sweep = _SWEEP_LINE.search(note or "")
    move = _FROM_LINE.search(note or "")
    gain = _GAIN_LINE.search(note or "")
    early = _EARLY_LINE.search(note or "")
    earlier = None
    if early is not None:
        hit_day = date.fromisoformat(early.group(1))
        earlier = f"1.5R {_when(hit_day, early.group(2), now)}"
    return DeskFacts(
        hit_rate=None if rate is None else int(rate.group(1)),
        sweep_time=None if sweep is None else sweep.group(1),
        from_entry_percent=None if move is None else move.group(1),
        target_gain_percent=None if gain is None else gain.group(1),
        earlier_hit_label=earlier,
    )


def desk_stars(note: str | None) -> tuple[int, str] | None:
    """The desk's 1 to 5 mark. None when this row did not send one."""

    found = _STARS_LINE.search(note or "")
    if found is None:
        return None
    parts: list[str] = []
    history = _HISTORY_LINE.search(note or "")
    if history is not None:
        parts.append(
            f"{int(history.group(1))} of {int(history.group(2))} "
            "reached the target within 7 days"
        )
    rate = _RATE_LINE.search(note or "")
    if rate is not None:
        parts.append(f"{rate.group(1)}% 7-day target touch rate")
    hint = ". ".join(parts) + "." if parts else "The desk's 7-day target touch rating."
    return int(found.group(1)), hint


def visible_note(note: str | None) -> str | None:
    if not note:
        return None
    lines = [line for line in note.splitlines() if not line.startswith(_HIDDEN_NOTE)]
    cleaned = "\n".join(lines).strip()
    return cleaned or None


def _note(row: dict) -> str | None:
    lines: list[str] = []
    company = str(row.get("company_name") or "").strip()
    if company:
        lines.append(company[:240])
    hit_day = _day(row.get("target_hit_date"))
    hit_clock = _hhmm(str(row.get("target_hit_time") or ""))
    if hit_day is not None and hit_clock is not None:
        lines.append(f"target_hit={hit_day.isoformat()} {hit_clock[0]:02d}:{hit_clock[1]:02d}")
    stars = _stars(row.get("stars"))
    if stars is not None:
        lines.append(f"stars={stars}")
    rate = _percent(row.get("hit_rate"))
    if rate is not None:
        lines.append(f"hit_rate={rate}")
    hits = _count(row.get("history_hits"))
    trades = _count(row.get("history_trades"))
    if hits is not None and trades is not None and trades > 0:
        lines.append(f"history={hits}/{trades}")
    sweep = _hhmm(str(row.get("sweep_time") or ""))
    if sweep is not None:
        lines.append(f"sweep={sweep[0]:02d}:{sweep[1]:02d}")
    move = _signed_percent(row.get("change_from_entry_pct"))
    if move is not None:
        lines.append(f"from_entry={move}")
    gain = _signed_percent(row.get("target_gain_pct"))
    if gain is not None:
        lines.append(f"target_gain={gain}")
    early_day = _day(row.get("target_15_hit_date"))
    early_clock = _hhmm(str(row.get("target_15_hit_time") or ""))
    if early_day is not None and early_clock is not None:
        lines.append(
            f"target_15_hit={early_day.isoformat()} {early_clock[0]:02d}:{early_clock[1]:02d}"
        )
    return "\n".join(lines) or None


def _stars(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    if 1 <= value <= 5:
        return value
    return None


def _when(day: date, clock: str, now: datetime | None) -> str:
    if now is not None:
        today = now.astimezone(IST).date() if now.tzinfo is not None else now.date()
        if day == today:
            return clock
    return f"{day.day} {_MONTHS[day.month - 1]} {clock}"


def move_from_entry(trigger: Decimal, price: Decimal) -> str | None:
    """Signed percent of the last price on the row against the trigger."""
    if trigger <= 0 or price <= 0:
        return None
    return _signed_percent((price - trigger) / trigger * Decimal(100))


def _signed_percent(value: object) -> str | None:
    if isinstance(value, bool) or value is None or isinstance(value, str) and not value.strip():
        return None
    try:
        amount = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if amount.copy_abs() > Decimal("1000"):
        return None
    text = f"{amount.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"
    return text if text.startswith("-") else f"+{text}"


def _percent(value: object) -> int | None:
    if isinstance(value, bool) or value is None or isinstance(value, str) and not value.strip():
        return None
    try:
        amount = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if amount < 0 or amount > 100:
        return None
    return int(amount.quantize(Decimal("1"), rounding="ROUND_HALF_UP"))


def _count(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return None
    return value


def _horizon(row: dict) -> str:
    raw = row.get("horizon", row.get("horizon_raw"))
    if isinstance(raw, str) and raw.strip():
        return " ".join(raw.split())[:80]
    return _DEFAULT_HORIZON


def _expires(horizon: str, published: datetime, trade_day: date) -> datetime:
    """Intraday lasts until the cash close. Any other horizon uses its own clock."""

    if not session_horizon(horizon):
        return _expires_at(horizon, published)
    close = datetime(trade_day.year, trade_day.month, trade_day.day, 15, 30, tzinfo=IST)
    if published >= close:
        return published
    return close


def _targets(
    side: str,
    trigger: Decimal,
    board: Decimal,
    early: Decimal | None,
) -> tuple[tuple[str, Decimal], ...]:
    """T1 is the 1.5R price. The board 1.75R price is the last target."""

    if early is None or early == board:
        return (("T1", board),)
    if side == "BUY" and trigger < early < board:
        return (("T1", early), ("T2", board))
    if side == "SELL" and board < early < trigger:
        return (("T1", early), ("T2", board))
    return (("T1", board),)


def _money(value: object) -> Decimal | None:
    if isinstance(value, bool) or value is None or isinstance(value, str) and not value.strip():
        return None
    try:
        amount = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if amount <= 0:
        return None
    return amount.quantize(_MONEY)


def _day(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str) and len(value) >= 10:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _hhmm(raw: str) -> tuple[int, int] | None:
    parts = raw.strip().split(":")
    if len(parts) < 2:
        return None
    try:
        hour, minute = int(parts[0]), int(parts[1])
    except ValueError:
        return None
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    return hour, minute


def _auth_header(name: object) -> dict | None:
    if name in (None, ""):
        return {}
    secret = os.environ.get(str(name))
    if not secret:
        logger.info("http feed missing env %s", name)
        return None
    return {"Authorization": f"Bearer {secret}"}


def _host(url: str) -> str:
    from urllib.parse import urlparse

    return urlparse(url).hostname or "unknown"
