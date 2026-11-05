"""Look up a saved tag on the probe before any place.

A refusal or an unknown lookup does not place. A lost place is retried once,
and only after a later lookup says the tag is absent. The token is not stored.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_session_factory
from app.modules.audit.service import record
from app.modules.brokers.gateway_orders import post_json
from app.modules.brokers.kite_store import read_access_token
from app.modules.brokers.service import get_zerodha_connection
from app.modules.orders.models import BrokerOrder, OrderIntent
from app.modules.signals.models import Signal

_FAILED = "Zerodha did not confirm this order. No second order was sent."


@dataclass(frozen=True)
class DispatchResult:
    name: str
    order_id: str | None = None


def run_dispatch(
    status: str,
    lookup_body: dict,
    place_body: dict,
    post,
    before_place=None,
) -> DispatchResult:
    """Ask for the tag, then place at most once when this attempt is allowed to."""

    looked = _read_lookup(_call(post, "/orders/lookup", lookup_body))
    if looked == "disabled":
        return DispatchResult("not_sent")
    if looked == "unknown":
        if status == "submitting":
            return DispatchResult("failed")
        return DispatchResult("unknown")
    if isinstance(looked, tuple):
        return DispatchResult("found", looked[1])
    if status not in {"proposed", "submitting"}:
        return DispatchResult("unknown")
    if before_place is not None:
        before_place()
    placed = _read_place(_call(post, "/orders", place_body))
    if placed == "disabled":
        return DispatchResult("not_sent")
    if isinstance(placed, tuple):
        return DispatchResult("placed", placed[1])
    if status == "submitting":
        return DispatchResult("failed")
    return DispatchResult("unknown")


def schedule_dispatch(intent_id: UUID) -> None:
    """Ask the probe after the intent is committed. Tests do not open SSH."""

    settings = get_settings()
    if settings.environment == "test":
        return
    if not settings.broker_gateway_host.strip() or not settings.broker_gateway_key.strip():
        return
    threading.Thread(
        target=_quiet,
        args=(str(intent_id),),
        name="quantivo-order-dispatch",
        daemon=True,
    ).start()


def apply_dispatch(db: Session, intent_id: UUID, *, post=None) -> DispatchResult | None:
    """Run one dispatch against an open session. A refusal leaves the row proposed."""

    intent = db.get(OrderIntent, intent_id)
    if intent is None or intent.status not in {"proposed", "submitting"}:
        return None
    if _broker_order(db, intent.id) is not None:
        return None
    signal = db.get(Signal, intent.signal_id)
    connection = get_zerodha_connection(db, intent.user_id)
    token = read_access_token(str(intent.user_id))
    api_key = get_settings().kite_api_key.strip()
    if signal is None or signal.exchange != "NSE" or connection is None or not token or not api_key:
        return None
    sender = post or post_json

    def before_place() -> None:
        if intent.status == "proposed":
            intent.status = "submitting"
            db.commit()

    result = run_dispatch(
        intent.status,
        _lookup_body(api_key, token, intent.broker_tag),
        _place_body(api_key, token, intent, signal),
        sender,
        before_place,
    )
    if result.name == "found" or result.name == "placed":
        _store(db, intent, connection.id, result.order_id or "")
    elif result.name == "failed":
        intent.status = "failed"
        intent.rejection_reason = _FAILED
    elif result.name == "not_sent" and intent.status == "submitting":
        intent.status = "proposed"
    record(
        db,
        action="order.dispatch",
        entity_type="order_intent",
        entity_id=intent.id,
        payload={"result": result.name, "broker_tag": intent.broker_tag},
        actor_user_id=intent.user_id,
        correlation_id=None,
    )
    return result


def _quiet(intent_id: str) -> None:
    db = get_session_factory()()
    try:
        apply_dispatch(db, UUID(intent_id))
        db.commit()
    except Exception:
        db.rollback()
    finally:
        db.close()


def _call(post, path: str, body: dict):
    try:
        status, payload = post(path, body)
    except (OSError, TimeoutError):
        return None
    if not isinstance(payload, dict):
        return None
    return status, payload


def _read_lookup(reply) -> str | tuple[str, str]:
    if reply is None:
        return "unknown"
    status, body = reply
    if status == 403 and body.get("error") == "trading_disabled":
        return "disabled"
    if status != 200:
        return "unknown"
    order_id = _order_id(body)
    if order_id is None:
        return "absent"
    return ("found", order_id)


def _read_place(reply) -> str | tuple[str, str]:
    if reply is None:
        return "unknown"
    status, body = reply
    if status == 403 and body.get("error") == "trading_disabled":
        return "disabled"
    order_id = _order_id(body)
    if status == 200 and order_id is not None:
        return ("placed", order_id)
    return "unknown"


def _order_id(body: dict) -> str | None:
    direct = body.get("order_id")
    if isinstance(direct, str) and direct.strip():
        return direct.strip()
    orders = body.get("orders")
    if not isinstance(orders, list):
        return None
    for item in orders:
        if not isinstance(item, dict):
            continue
        found = item.get("order_id")
        if isinstance(found, str) and found.strip():
            return found.strip()
    return None


def _lookup_body(api_key: str, token: str, tag: str) -> dict:
    return {"api_key": api_key, "access_token": token, "tag": tag}


def _place_body(api_key: str, token: str, intent: OrderIntent, signal: Signal) -> dict:
    body = {
        "api_key": api_key,
        "access_token": token,
        "exchange": "NSE",
        "tradingsymbol": signal.symbol,
        "transaction_type": intent.side,
        "order_type": intent.order_type,
        "product": intent.product,
        "quantity": intent.validated_quantity or intent.requested_quantity,
        "tag": intent.broker_tag,
        "variety": "regular",
    }
    if intent.order_type == "MARKET":
        body["market_protection"] = 1
        body["price"] = "0"
        return body
    body["price"] = f"{Decimal(intent.trigger_price).quantize(Decimal('0.0001')):.4f}"
    return body


def _store(db: Session, intent: OrderIntent, connection_id: UUID, order_id: str) -> None:
    if not order_id or _broker_order(db, intent.id) is not None:
        return
    intent.status = "submitted"
    price = intent.trigger_price if intent.order_type == "LIMIT" else None
    db.add(
        BrokerOrder(
            order_intent_id=intent.id,
            broker_connection_id=connection_id,
            broker_order_id=order_id,
            role="entry",
            status="pending_submit",
            quantity=intent.validated_quantity or intent.requested_quantity,
            price=price,
        )
    )


def _broker_order(db: Session, intent_id: UUID) -> BrokerOrder | None:
    return db.scalar(select(BrokerOrder).where(BrokerOrder.order_intent_id == intent_id))
