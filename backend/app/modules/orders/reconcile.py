"""Write fills and a stop only from a Zerodha report.

A complete order with no trades is not a fill. The trigger is not a fill price.
This module does not place, modify, or cancel an order.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.modules.audit.service import record
from app.modules.brokers.kite import BookUnread, read_orders_and_trades
from app.modules.orders.models import BrokerOrder, OrderIntent, TradeExecution
from app.modules.signals.models import Signal

logger = logging.getLogger("quantivo.orders")

IST = ZoneInfo("Asia/Kolkata")
_ORDER_ID = re.compile(r"^[A-Za-z0-9]{1,32}$")
_TRADE_ID = re.compile(r"^[A-Za-z0-9]{1,128}$")
_OPEN_ENTRY = {
    "OPEN",
    "OPEN PENDING",
    "VALIDATION PENDING",
    "PUT ORDER REQ RECEIVED",
    "MODIFY PENDING",
    "MODIFY VALIDATION PENDING",
}
_REFRESH = (
    "submitted",
    "accepted",
    "partially_filled",
    "filled",
    "protection_pending",
    "protected",
)
_REJECTED = "Zerodha rejected this order. No fill was recorded."


def refresh_from_zerodha(db: Session, user_id, *, reader=None) -> None:
    """Apply the latest report. A failed read leaves stored rows unchanged."""

    if reader is None and get_settings().environment == "test":
        return
    pairs = db.execute(
        select(OrderIntent, BrokerOrder)
        .join(BrokerOrder, BrokerOrder.order_intent_id == OrderIntent.id)
        .where(
            OrderIntent.user_id == user_id,
            OrderIntent.status.in_(_REFRESH),
            BrokerOrder.role == "entry",
            BrokerOrder.broker_order_id.is_not(None),
        )
    ).all()
    if not pairs:
        return
    try:
        report = (reader or read_orders_and_trades)(str(user_id))
    except (BookUnread, OSError, TimeoutError):
        logger.warning("Zerodha order book was not read")
        return
    if not isinstance(report, tuple) or len(report) != 2:
        return
    orders, trades = report
    if not isinstance(orders, list) or not isinstance(trades, list):
        return
    for intent, _entry in pairs:
        apply_zerodha_report(db, intent, orders, trades)
    db.flush()


def apply_zerodha_report(
    db: Session,
    intent: OrderIntent,
    orders: list,
    trades: list,
) -> None:
    """Store trades and one reported stop. Does not send an order."""

    entry = db.scalar(
        select(BrokerOrder).where(
            BrokerOrder.order_intent_id == intent.id,
            BrokerOrder.role == "entry",
        )
    )
    if entry is None or not entry.broker_order_id:
        return
    signal = db.get(Signal, intent.signal_id)
    if signal is None:
        return
    before_status = intent.status
    before_fills = _stored_quantity(db, entry)
    before_stop = _stop_key(db, intent)
    reported = _order(orders, entry.broker_order_id, signal)
    if reported is False:
        return
    _store_trades(db, entry, _trades_for(trades, entry.broker_order_id))
    filled = _stored_quantity(db, entry)
    kite_status = None if reported is None else reported.get("status")
    entry_status = _entry_status(kite_status, filled, entry.quantity)
    if entry_status is not None:
        entry.status = entry_status
    _apply_stop(db, intent, entry, orders, signal)
    stop_active = protection_for(_open_stop(db, intent), filled) == "active"
    _sync_intent(intent, entry.status, filled, entry.quantity, stop_active)
    if (
        intent.status == before_status
        and filled == before_fills
        and _stop_key(db, intent) == before_stop
    ):
        return
    record(
        db,
        action="order.reconciled",
        entity_type="order_intent",
        entity_id=intent.id,
        payload={
            "status": intent.status,
            "filled_quantity": filled,
            "protection": "active" if stop_active else "not_active",
        },
        actor_user_id=intent.user_id,
    )


def protection_for(stop: BrokerOrder | None, filled_quantity: int) -> str:
    if stop is None or stop.status != "open" or stop.price is None or not stop.broker_order_id:
        return "not_active"
    if filled_quantity <= 0 or stop.quantity != filled_quantity:
        return "not_active"
    return "active"


def stop_quantity_differs(stop: BrokerOrder | None, filled_quantity: int) -> bool:
    return (
        stop is not None
        and stop.status == "open"
        and filled_quantity > 0
        and stop.quantity != filled_quantity
    )


def _sync_intent(
    intent: OrderIntent,
    entry_status: str,
    filled: int,
    requested: int,
    stop_active: bool,
) -> None:
    if filled > 0:
        if filled >= requested and stop_active:
            intent.status = "protected"
        elif filled >= requested:
            intent.status = "filled"
        else:
            intent.status = "partially_filled"
        return
    if entry_status == "rejected":
        intent.status = "rejected"
        intent.rejection_reason = intent.rejection_reason or _REJECTED
    elif entry_status == "cancelled":
        intent.status = "cancelled"


def _entry_status(kite_status: object, filled: int, ordered: int) -> str | None:
    if filled > 0:
        return "filled" if filled >= ordered else "partially_filled"
    if not isinstance(kite_status, str):
        return None
    status = kite_status.strip().upper()
    if status == "COMPLETE":
        return "unknown"
    if status == "CANCELLED":
        return "cancelled"
    if status == "REJECTED":
        return "rejected"
    if status in _OPEN_ENTRY:
        return "open"
    if status:
        return "unknown"
    return None


def _apply_stop(
    db: Session,
    intent: OrderIntent,
    entry: BrokerOrder,
    orders: list,
    signal: Signal,
) -> None:
    candidates = _stops(orders, intent, entry.broker_order_id or "", signal)
    existing = _stops_stored(db, intent)
    if len(candidates) > 1:
        for row in existing:
            if row.status == "open":
                row.status = "unknown"
        return
    if len(candidates) != 1:
        return
    reported = candidates[0]
    order_id = _order_id(reported)
    if order_id is None:
        return
    status = _stop_status(reported.get("status"))
    quantity = _whole(reported.get("quantity"))
    price = _price(reported.get("trigger_price"))
    if status is None or quantity is None:
        return
    row = next((item for item in existing if item.broker_order_id == order_id), None)
    if row is None:
        db.add(
            BrokerOrder(
                order_intent_id=intent.id,
                broker_connection_id=entry.broker_connection_id,
                broker_order_id=order_id,
                role="stop_loss",
                status=status,
                quantity=quantity,
                price=price,
            )
        )
        db.flush()
        return
    row.status = status
    row.quantity = quantity
    if price is not None:
        row.price = price


def _stops(orders: list, intent: OrderIntent, entry_id: str, signal: Signal) -> list[dict]:
    found = []
    exit_side = "SELL" if signal.side == "BUY" else "BUY"
    for item in orders:
        if not isinstance(item, dict):
            continue
        if item.get("tag") != intent.broker_tag:
            continue
        if item.get("order_type") not in {"SL", "SL-M"}:
            continue
        if item.get("transaction_type") != exit_side:
            continue
        if item.get("product") != intent.product:
            continue
        if item.get("exchange") != signal.exchange:
            continue
        if str(item.get("tradingsymbol", "")).upper() != signal.symbol.upper():
            continue
        order_id = _order_id(item)
        if order_id is None or order_id == entry_id:
            continue
        found.append(item)
    return found


def _stop_status(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    status = value.strip().upper()
    if status in {"TRIGGER PENDING", "OPEN"}:
        return "open"
    if status == "COMPLETE":
        return "filled"
    if status == "REJECTED":
        return "rejected"
    if status == "CANCELLED":
        return "cancelled"
    if status:
        return "unknown"
    return None


def _store_trades(db: Session, entry: BrokerOrder, trades: list[dict]) -> None:
    known = set(
        db.scalars(
            select(TradeExecution.external_trade_id).where(
                TradeExecution.broker_order_id == entry.id
            )
        )
    )
    for item in trades:
        trade_id = str(item.get("trade_id", "")).strip()
        if _TRADE_ID.fullmatch(trade_id) is None or trade_id in known:
            continue
        quantity = _whole(item.get("quantity"))
        price = _price(item.get("price"))
        executed_at = _executed_at(item.get("fill_timestamp"))
        if quantity is None or price is None or executed_at is None:
            continue
        db.add(
            TradeExecution(
                broker_order_id=entry.id,
                external_trade_id=trade_id,
                quantity=quantity,
                price=price,
                executed_at=executed_at,
            )
        )
        known.add(trade_id)
    db.flush()


def _order(orders: list, order_id: str, signal: Signal) -> dict | None | bool:
    """The matching order, None when the book omits it, or False when the symbol disagrees."""

    for item in orders:
        if not isinstance(item, dict) or _order_id(item) != order_id:
            continue
        symbol = str(item.get("tradingsymbol", "")).upper()
        if symbol and symbol != signal.symbol.upper():
            return False
        return item
    return None


def _trades_for(trades: list, order_id: str) -> list[dict]:
    found = []
    for item in trades:
        if isinstance(item, dict) and str(item.get("order_id", "")).strip() == order_id:
            found.append(item)
    return found


def _stored_quantity(db: Session, entry: BrokerOrder) -> int:
    quantities = db.scalars(
        select(TradeExecution.quantity).where(TradeExecution.broker_order_id == entry.id)
    ).all()
    return sum(quantities)


def _stops_stored(db: Session, intent: OrderIntent) -> list[BrokerOrder]:
    return list(
        db.scalars(
            select(BrokerOrder).where(
                BrokerOrder.order_intent_id == intent.id,
                BrokerOrder.role == "stop_loss",
            )
        )
    )


def _open_stop(db: Session, intent: OrderIntent) -> BrokerOrder | None:
    rows = _stops_stored(db, intent)
    for row in rows:
        if row.status == "open" and row.broker_order_id:
            return row
    for row in rows:
        if row.broker_order_id:
            return row
    return None


def _stop_key(db: Session, intent: OrderIntent) -> tuple:
    rows = _stops_stored(db, intent)
    return tuple(
        (
            row.broker_order_id,
            row.status,
            row.quantity,
            None if row.price is None else str(row.price),
        )
        for row in rows
    )


def _order_id(item: dict) -> str | None:
    order_id = str(item.get("order_id", "")).strip()
    if _ORDER_ID.fullmatch(order_id) is None:
        return None
    return order_id


def _whole(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and value.isdigit() and int(value) > 0:
        return int(value)
    return None


def _price(value: object) -> Decimal | None:
    if isinstance(value, bool) or isinstance(value, float):
        return None
    if not isinstance(value, (Decimal, int, str)):
        return None
    try:
        parsed = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    if parsed <= 0:
        return None
    return parsed.quantize(Decimal("0.0001"))


def _executed_at(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.strptime(value.strip(), "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None
    return parsed.replace(tzinfo=IST)
