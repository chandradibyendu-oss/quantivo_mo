"""Words for whether prices, Zerodha, and new calls are live.

The phone paints one light from the price line. A lost adapter adds one line
under the bar. The sheet lists every adapter. No secret is included.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import utcnow
from app.modules.brokers.service import broker_for_trader
from app.modules.feeds.models import SourceFeed
from app.modules.feeds.pulse import read_pulse
from app.modules.feeds.window import in_equity_window
from app.modules.quotes.budget import data_paused
from app.modules.quotes.fyers import newest_quote_age, quote_read_failed
from app.modules.quotes.live import newest_tick_age, socket_phase
from app.modules.quotes.schemas import LinkOut, LinksOut
from app.modules.quotes.session import fyers_status
from app.modules.scanners.models import Scanner, SourceChannel
from app.modules.subscriptions.service import entitled_scanner_ids

Light = Literal["green", "amber", "red"]
State = Literal["live", "last", "delayed", "down", "quiet"]
_FRESH_TICK = 35
_FRESH_QUOTE = 75
_PULSE_STALE = 180
_WORDS = {"live": "Live", "last": "Last", "delayed": "Slow", "down": "Off", "quiet": "In"}


@dataclass(frozen=True)
class LinkLine:
    code: str
    name: str
    state: State
    light: Light
    banner: str | None
    detail: str

    def out(self) -> LinkOut:
        return LinkOut(
            code=self.code,
            name=self.name,
            state=self.state,
            light=self.light,
            word=_WORDS[self.state],
            banner=self.banner,
            detail=self.detail,
        )


def price_link(
    *,
    configured: bool,
    connected: bool,
    session_open: bool,
    socket: str,
    tick_age: float | None,
    quote_age: float | None,
    paused: bool,
    read_failed: bool,
) -> LinkLine:
    if not configured:
        return _price("down", "red", "Prices are not live. Fyers is not set up.")
    if not connected:
        return _price("down", "red", "Prices are not live. Fyers is signed out.")
    if not session_open:
        return LinkLine(
            "fyers",
            "Prices",
            "last",
            "green",
            None,
            "Fyers is connected. The market is closed, so these are the last prices.",
        )
    tick_fresh = tick_age is not None and tick_age <= _FRESH_TICK
    if tick_fresh:
        return LinkLine(
            "fyers",
            "Prices",
            "live",
            "green",
            None,
            "Fyers is connected. Prices are live.",
        )
    if paused:
        return _price(
            "delayed",
            "amber",
            "Prices are running late. Fyers is limiting how often they can be read.",
        )
    quote_fresh = quote_age is not None and quote_age <= _FRESH_QUOTE
    if quote_fresh and socket in {"down", "absent"}:
        return _price(
            "delayed",
            "amber",
            "Prices are a little behind. The Fyers live stream is down.",
        )
    if quote_fresh:
        return LinkLine(
            "fyers",
            "Prices",
            "live",
            "green",
            None,
            "Fyers is connected. Prices are live.",
        )
    if read_failed:
        return _price("down", "red", "Prices are not live. Fyers could not be read.")
    return _price("delayed", "amber", "Prices are not in yet. Fyers is signed in.")


def broker_link(*, status: str, known: bool) -> LinkLine:
    if status == "connected":
        return LinkLine(
            "zerodha",
            "Zerodha",
            "quiet",
            "green",
            None,
            "Zerodha is signed in until 6:00 AM IST. Margin uses that session.",
        )
    if status == "expired":
        text = "Zerodha signed out at 6:00 AM. Margin is not live. Sign in again from Broker."
        return LinkLine("zerodha", "Zerodha", "down", "red", text, text)
    if status == "not_set" or not known:
        return LinkLine(
            "zerodha",
            "Zerodha",
            "quiet",
            "green",
            None,
            "Zerodha is not signed in. Prices do not use it.",
        )
    text = "Zerodha is signed out. Margin is not live. Sign in again from Broker."
    return LinkLine("zerodha", "Zerodha", "down", "red", text, text)


def call_link(
    *,
    http_feeds: int,
    telegram_feeds: int,
    telegram_ready: bool,
    pulse_age: float | None,
    http_unread: int,
    http_names: list[str] | None = None,
    failed_names: list[str] | None = None,
    desk_warning: str | None = None,
) -> LinkLine:
    if http_feeds + telegram_feeds == 0:
        return LinkLine(
            "calls",
            "Calls",
            "quiet",
            "green",
            None,
            "No live scanner feed is turned on. Stored calls stay on the list.",
        )
    if telegram_feeds and not telegram_ready:
        text = "New calls are not coming in. Telegram is not signed in."
        return LinkLine("calls", "Calls", "down", "red", text, text)
    stale = pulse_age is None or pulse_age > _PULSE_STALE
    if stale:
        named = _joined(http_names)
        text = (
            f"New calls are not coming in. {named} is not being read."
            if named
            else "New calls are not coming in. The scanner reader is not running."
        )
        return LinkLine("calls", "Calls", "down", "red", text, text)
    if http_feeds and http_unread:
        named = _joined(failed_names) or _joined(http_names) or "Q Scanner"
        text = f"New calls are not coming in. {named} could not be read."
        return LinkLine("calls", "Calls", "down", "red", text, text)
    if desk_warning:
        # Auth / prior-session only — ignore PDL Nifty-100 "0/102 bars ready" catch-up on Mani's tab.
        from app.modules.feeds.pdl_sweep import auth_desk_warning

        text = auth_desk_warning(desk_warning)
        if text:
            return LinkLine("calls", "Calls", "delayed", "amber", text, text)
    return LinkLine("calls", "Calls", "quiet", "green", None, "New calls are coming in.")


def _joined(names: list[str] | None) -> str:
    if not names:
        return ""
    return ", ".join(name.strip() for name in names if name.strip())


def _price(state: State, light: Light, text: str) -> LinkLine:
    return LinkLine("fyers", "Prices", state, light, text, text)


def current_links(db: Session, user_id: UUID, now: datetime | None = None) -> LinksOut:
    moment = now or utcnow()
    prices = _prices(moment)
    broker = _broker(db, user_id, moment)
    calls = _calls(db, user_id, moment)
    return LinksOut(light=prices.light, word=_WORDS[prices.state], links=[prices.out(), broker.out(), calls.out()])


def _prices(moment: datetime) -> LinkLine:
    status = fyers_status(moment)
    return price_link(
        configured=status.configured,
        connected=status.connected,
        session_open=in_equity_window(moment),
        socket=socket_phase(),
        tick_age=newest_tick_age(moment),
        quote_age=newest_quote_age(moment),
        paused=data_paused(moment),
        read_failed=quote_read_failed(),
    )


def _broker(db: Session, user_id: UUID, moment: datetime) -> LinkLine:
    account, connection = broker_for_trader(db, user_id, moment)
    known = bool(connection is not None and connection.external_account_ref)
    return broker_link(status=account.status, known=known)


def _calls(db: Session, user_id: UUID, moment: datetime) -> LinkLine:
    entitled = entitled_scanner_ids(db, user_id)
    http_names: list[str] = []
    telegram_feeds = 0
    if entitled:
        rows = db.execute(
            select(SourceFeed.kind, Scanner.name)
            .join(SourceChannel, SourceChannel.id == SourceFeed.source_channel_id)
            .join(Scanner, Scanner.id == SourceChannel.scanner_id)
            .where(
                SourceChannel.scanner_id.in_(entitled),
                SourceChannel.status == "active",
                SourceFeed.status == "active",
                SourceFeed.kind.in_(("http_api", "telegram")),
            )
        ).all()
        http_names = [name for kind, name in rows if kind == "http_api" and name]
        telegram_feeds = sum(1 for kind, _name in rows if kind == "telegram")
    pulse = read_pulse()
    age = None
    unread = 0
    failed: list[str] = []
    desk_warn: str | None = None
    if pulse is not None:
        try:
            stamp = datetime.fromisoformat(pulse["at"])
            age = (moment - stamp).total_seconds()
            unread = int(pulse.get("http_unread") or 0)
            raw = pulse.get("http_names")
            if isinstance(raw, list):
                failed = [name for name in raw if isinstance(name, str) and name.strip()]
            warn = pulse.get("desk_warning")
            if isinstance(warn, str) and warn.strip():
                desk_warn = warn.strip()
        except (KeyError, TypeError, ValueError):
            age = None
    return call_link(
        http_feeds=len(http_names),
        telegram_feeds=telegram_feeds,
        telegram_ready=get_settings().telegram_login_configured,
        pulse_age=age,
        http_unread=unread,
        http_names=http_names,
        failed_names=failed,
        desk_warning=desk_warn,
    )
