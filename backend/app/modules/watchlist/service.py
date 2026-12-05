import re
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.modules.feeds.service import scanner_feed_mode
from app.modules.orders.models import OrderIntent
from app.modules.scanners.channels import visible_channel_ids
from app.modules.scanners.models import Scanner
from app.modules.signals.models import Signal
from app.modules.signals.views import present_cards
from app.modules.subscriptions.service import entitled_scanner_ids
from app.modules.watchlist.models import WatchPin
from app.modules.watchlist.schemas import WatchItem, WatchListOut, WatchPinOut

IST = ZoneInfo("Asia/Kolkata")
_SYMBOL = re.compile(r"^[A-Z0-9&._-]{1,32}$")
_SAVED_SKIP = ("cancelled", "failed")


def _stock(symbol: str, exchange: str) -> tuple[str, str]:
    cleaned_symbol = symbol.strip().upper()
    cleaned_exchange = exchange.strip().upper()
    if _SYMBOL.fullmatch(cleaned_symbol) is None or cleaned_exchange not in {"NSE", "BSE"}:
        raise AppError(422, "invalid_stock", "Name the stock and NSE or BSE.")
    return cleaned_symbol, cleaned_exchange


def _today_start() -> datetime:
    now = datetime.now(IST)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def pin_stock(db: Session, user_id: UUID, symbol: str, exchange: str) -> WatchPinOut:
    cleaned_symbol, cleaned_exchange = _stock(symbol, exchange)
    existing = db.scalar(
        select(WatchPin).where(
            WatchPin.user_id == user_id,
            WatchPin.symbol == cleaned_symbol,
            WatchPin.exchange == cleaned_exchange,
        )
    )
    if existing is None:
        db.add(WatchPin(user_id=user_id, symbol=cleaned_symbol, exchange=cleaned_exchange))
        db.commit()
    return WatchPinOut(symbol=cleaned_symbol, exchange=cleaned_exchange)


def unpin_stock(db: Session, user_id: UUID, symbol: str, exchange: str) -> None:
    cleaned_symbol, cleaned_exchange = _stock(symbol, exchange)
    row = db.scalar(
        select(WatchPin).where(
            WatchPin.user_id == user_id,
            WatchPin.symbol == cleaned_symbol,
            WatchPin.exchange == cleaned_exchange,
        )
    )
    if row is not None:
        db.delete(row)
        db.commit()


def list_pins(db: Session, user_id: UUID) -> list[WatchPinOut]:
    rows = db.scalars(
        select(WatchPin).where(WatchPin.user_id == user_id).order_by(WatchPin.symbol, WatchPin.exchange)
    ).all()
    return [WatchPinOut(symbol=row.symbol, exchange=row.exchange) for row in rows]


def list_watch(db: Session, user_id: UUID) -> WatchListOut:
    pins = {
        (row.symbol, row.exchange): row
        for row in db.scalars(select(WatchPin).where(WatchPin.user_id == user_id)).all()
    }
    saved: dict[tuple[str, str], str] = {}
    saved_scanners: dict[tuple[str, str], str] = {}
    orders = db.execute(
        select(OrderIntent, Signal, Scanner.name)
        .join(Signal, Signal.id == OrderIntent.signal_id)
        .join(Scanner, Scanner.id == Signal.scanner_id)
        .where(
            OrderIntent.user_id == user_id,
            OrderIntent.created_at >= _today_start(),
            OrderIntent.status.notin_(_SAVED_SKIP),
        )
        .order_by(OrderIntent.created_at.desc(), OrderIntent.id.desc())
    ).all()
    for _intent, signal, scanner_name in orders:
        key = (signal.symbol, signal.exchange)
        if key not in saved:
            saved[key] = _intent.side
            saved_scanners[key] = scanner_name
    keys = set(pins) | set(saved)
    visible = _visible_calls(db, user_id, keys)
    latest = [rows[0] for rows in visible.values()]
    cards = {card.id: card for card in present_cards(db, user_id, latest)}
    items: list[WatchItem] = []
    for key in sorted(keys):
        calls = visible.get(key, [])
        scanner_names = _names_for(db, calls)
        if key in saved_scanners and saved_scanners[key] not in scanner_names:
            scanner_names.append(saved_scanners[key])
        call = cards.get(calls[0].id) if calls else None
        items.append(
            WatchItem(
                symbol=key[0],
                exchange=key[1],
                pinned=key in pins,
                saved_today=key in saved,
                saved_side=saved.get(key),
                scanners=scanner_names,
                call=call,
            )
        )
    return WatchListOut(items=items)


def _names_for(db: Session, calls: list[Signal]) -> list[str]:
    if not calls:
        return []
    names = {
        row.id: row.name
        for row in db.scalars(select(Scanner).where(Scanner.id.in_({call.scanner_id for call in calls}))).all()
    }
    ordered: list[str] = []
    for call in calls:
        name = names.get(call.scanner_id)
        if name and name not in ordered:
            ordered.append(name)
    return ordered


def _visible_calls(db: Session, user_id: UUID, keys: set[tuple[str, str]]) -> dict[tuple[str, str], list[Signal]]:
    if not keys:
        return {}
    entitled = entitled_scanner_ids(db, user_id)
    if not entitled:
        return {}
    symbols = {symbol for symbol, _exchange in keys}
    rows = list(
        db.scalars(
            select(Signal)
            .where(Signal.symbol.in_(symbols), Signal.scanner_id.in_(entitled))
            .order_by(Signal.published_at.desc(), Signal.id.desc())
        ).all()
    )
    allowed = {scanner_id: visible_channel_ids(db, user_id=user_id, scanner_id=scanner_id) for scanner_id in entitled}
    modes = {scanner_id: scanner_feed_mode(db, scanner_id) for scanner_id in entitled}
    grouped: dict[tuple[str, str], list[Signal]] = {}
    for signal in rows:
        key = (signal.symbol, signal.exchange)
        if key not in keys:
            continue
        if signal.source_channel_id not in allowed.get(signal.scanner_id, set()):
            continue
        if modes.get(signal.scanner_id) != "mock" and signal.origin != "channel":
            continue
        grouped.setdefault(key, []).append(signal)
    return grouped
