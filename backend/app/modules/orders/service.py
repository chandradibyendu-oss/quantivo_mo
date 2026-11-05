import re
import uuid
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.core.deps import Principal
from app.core.errors import AppError
from app.core.money import money
from app.modules.audit.service import commit_and_raise, record
from app.modules.brokers.kite import MarginUnavailable, equity_order_margin
from app.modules.brokers.service import broker_for_trader
from app.modules.feeds.equity_parser import align_prices
from app.modules.feeds.window import in_equity_window
from app.modules.identity.models import User
from app.modules.orders.dispatch import schedule_dispatch
from app.modules.orders.models import BrokerOrder, OrderIntent, TradeExecution
from app.modules.orders.reconcile import (
    protection_for,
    refresh_from_zerodha,
    stop_quantity_differs,
)
from app.modules.orders.schemas import AdminOrderOut, OrderBookOut, OrderIntentOut, OrderPreviewOut
from app.modules.progress.marks import quoted_past_entry, terminal_mark
from app.modules.risk.calculator import RiskResult, calculate, inputs_from_profile, quantity_refusal
from app.modules.risk.service import get_profile
from app.modules.signals.clocks import load_clocks
from app.modules.signals.models import Signal
from app.modules.signals.schemas import OrderPreviewIn, OrderRequest, TargetOut
from app.modules.signals.status import derived_status, is_executable
from app.modules.subscriptions.service import is_entitled

_PRICE = re.compile(r"^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$")
_TICKER = re.compile(r"^[A-Z][A-Z0-9&.\-]{0,31}$")
_MARGIN_UNAVAILABLE = "Zerodha did not return the available margin. No order was saved."
_MARGIN_CASH = "Zerodha margin is checked for an NSE cash symbol. No order was saved."
SAVED = (
    "Saved. Zerodha was not sent this order. "
    "The stop and targets stay inactive until Zerodha confirms them."
)
MARKET_PROTECTION_PERCENT = 1
SESSION_CLOSED = (
    "The cash session is closed. This order is saved only. "
    "It is not sent, and it is not an after-market order."
)


@dataclass(frozen=True)
class _MarginCheck:
    required: Decimal | None
    available: Decimal | None
    code: str | None
    message: str | None


@dataclass(frozen=True)
class _Ticket:
    side: str
    trigger: Decimal
    stop: Decimal
    targets: list[dict[str, str]]
    quantity: int
    result: RiskResult
    order_type: str = "MARKET"


def preview_order(db: Session, principal: Principal, body: OrderPreviewIn) -> OrderPreviewOut:
    """Recalculate quantity for the ticket. Nothing is stored."""

    signal = _signal(db, principal, body.signal_id)
    _executable(
        db,
        principal,
        signal,
        _audit_base(signal, body.product, 0, "preview"),
        correlation_id=None,
    )
    profile = get_profile(db, principal.user.id)
    if body.product not in profile.allowed_products:
        raise AppError(422, "product_not_allowed", "Your risk profile does not allow this product.")
    side, trigger, stop, targets = _prices(signal, body)
    result = _risk(signal, profile, side, trigger, stop)
    margin = _MarginCheck(None, None, None, None)
    if result.ok and body.quantity is not None:
        margin = _margin(db, principal.user.id, signal, body.product, side, trigger, body.quantity)
    return OrderPreviewOut(
        ok=result.ok,
        quantity=result.quantity if result.ok else None,
        reason=result.reason,
        side=side,  # type: ignore[arg-type]
        product=body.product,
        trigger_price=money(trigger) or "0.00",
        stop_loss=money(stop) or "0.00",
        targets=[TargetOut(label=item["label"], price=item["price"]) for item in targets],
        margin_required=None if margin.required is None else money(margin.required),
        margin_available=None if margin.available is None else money(margin.available),
        margin_reason=margin.message,
        cash_session_open=in_equity_window(utcnow()),
        session_message=None if in_equity_window(utcnow()) else SESSION_CLOSED,
    )


def confirm_order(
    db: Session,
    principal: Principal,
    body: OrderRequest,
    *,
    correlation_id: str | None,
) -> OrderIntentOut:
    """Store one proposed intent for this call. Do not call the broker."""

    signal = _signal(db, principal, body.signal_id)
    base = _audit_base(signal, body.product, body.quantity, body.idempotency_key)
    _executable(db, principal, signal, base, correlation_id=correlation_id)
    profile = get_profile(db, principal.user.id)
    if body.product not in profile.allowed_products:
        commit_and_raise(
            db,
            AppError(422, "product_not_allowed", "Your risk profile does not allow this product."),
            action="order.rejected_validation",
            entity_type="signal",
            entity_id=signal.id,
            payload={**base, "reason": "product_not_allowed"},
            actor_user_id=principal.user.id,
            correlation_id=correlation_id,
        )
    side, trigger, stop, targets = _prices(signal, body)
    result = _risk(signal, profile, side, trigger, stop)
    refusal = _quantity_refusal(body.quantity, result, signal.lot_size)
    if refusal is not None:
        code, message = refusal
        commit_and_raise(
            db,
            AppError(409, code, message),
            action="order.rejected_validation",
            entity_type="signal",
            entity_id=signal.id,
            payload={**base, "reason": code, "server_quantity": result.quantity},
            actor_user_id=principal.user.id,
            correlation_id=correlation_id,
        )
    account, _connection = broker_for_trader(db, principal.user.id, utcnow())
    if account.status == "connected":
        margin = _margin(db, principal.user.id, signal, body.product, side, trigger, body.quantity)
        if margin.message is not None:
            commit_and_raise(
                db,
                AppError(409, margin.code or "insufficient_margin", margin.message),
                action="order.rejected_validation",
                entity_type="signal",
                entity_id=signal.id,
                payload={
                    **base,
                    "reason": margin.code or "insufficient_margin",
                    "margin_required": (
                        None if margin.required is None else money(margin.required)
                    ),
                    "margin_available": (
                        None if margin.available is None else money(margin.available)
                    ),
                },
                actor_user_id=principal.user.id,
                correlation_id=correlation_id,
            )
    if account.status != "connected":
        commit_and_raise(
            db,
            AppError(
                409,
                "broker_not_connected",
                "Sign in on Zerodha before preparing an order. No order was created.",
            ),
            action="order.rejected_validation",
            entity_type="signal",
            entity_id=signal.id,
            payload={**base, "reason": "broker_not_connected"},
            actor_user_id=principal.user.id,
            correlation_id=correlation_id,
        )

    ticket = _Ticket(side, trigger, stop, targets, body.quantity, result, body.order_type)
    found = _by_key(db, body.idempotency_key)
    if found is not None:
        if found.user_id != principal.user.id or not _same(found, ticket, body.product):
            raise AppError(
                409,
                "idempotency_conflict",
                "This confirmation was already saved with different prices.",
            )
        return _saved(db, found)
    open_intent = _open_for_call(db, principal.user.id, signal.id)
    if open_intent is not None and _same(open_intent, ticket, body.product):
        return _saved(db, open_intent)
    intent = open_intent or OrderIntent(
        user_id=principal.user.id,
        signal_id=signal.id,
        idempotency_key=body.idempotency_key,
        status="proposed",
        side=ticket.side,
        product=body.product,
        trigger_price=ticket.trigger,
        stop_loss=ticket.stop,
        targets=ticket.targets,
        requested_quantity=ticket.quantity,
        validated_quantity=ticket.quantity,
    )
    _apply(intent, ticket, body)
    if open_intent is None:
        db.add(intent)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        found = _by_key(db, body.idempotency_key) or _open_for_call(
            db, principal.user.id, signal.id
        )
        if found is not None and _same(found, ticket, body.product):
            return _saved(db, found)
        raise AppError(
            409,
            "idempotency_conflict",
            "This confirmation was already saved with different prices.",
        ) from None
    record(
        db,
        action="order.confirmed",
        entity_type="order_intent",
        entity_id=intent.id,
        payload={**base, "side": ticket.side, "status": "proposed"},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _saved(db, intent)


def _saved(db: Session, intent: OrderIntent) -> OrderIntentOut:
    db.commit()
    schedule_dispatch(intent.id)
    return _out(intent)


def list_orders(db: Session, principal: Principal) -> list[OrderBookOut]:
    """Saved orders for this trader. A fill exists only when Zerodha reported a trade."""

    refresh_from_zerodha(db, principal.user.id)
    rows = db.execute(
        select(OrderIntent, Signal)
        .join(Signal, Signal.id == OrderIntent.signal_id)
        .where(OrderIntent.user_id == principal.user.id)
        .order_by(OrderIntent.created_at.desc(), OrderIntent.id.desc())
    ).all()
    ids = [intent.id for intent, _signal in rows]
    grouped: dict[UUID, list[BrokerOrder]] = {}
    if ids:
        for row in db.scalars(select(BrokerOrder).where(BrokerOrder.order_intent_id.in_(ids))):
            grouped.setdefault(row.order_intent_id, []).append(row)
    chosen = []
    for intent, signal in rows:
        rows_for_intent = grouped.get(intent.id, [])
        chosen.append(
            (
                intent,
                signal,
                _choose(rows_for_intent, "entry"),
                _choose(rows_for_intent, "stop_loss"),
            )
        )
    entry_ids = [entry.id for _intent, _signal, entry, _stop in chosen if entry is not None]
    fills: dict[UUID, list[TradeExecution]] = {}
    if entry_ids:
        found = db.scalars(
            select(TradeExecution).where(TradeExecution.broker_order_id.in_(entry_ids))
        )
        for item in found:
            fills.setdefault(item.broker_order_id, []).append(item)
    return [
        _book(intent, signal, entry, stop, fills.get(entry.id, []) if entry is not None else [])
        for intent, signal, entry, stop in chosen
    ]


def open_order(db: Session, principal: Principal, signal_id) -> OrderIntentOut:
    _signal(db, principal, signal_id)
    found = _open_for_call(db, principal.user.id, signal_id)
    if found is None:
        raise AppError(404, "order_not_found", "This call has no saved order.")
    return _out(found)


def _signal(db: Session, principal: Principal, signal_id) -> Signal:
    signal = db.get(Signal, signal_id)
    if signal is None or not is_entitled(db, principal.user.id, signal.scanner_id):
        raise AppError(404, "signal_not_found", "That signal is not available.")
    return signal


def _executable(
    db: Session,
    principal: Principal,
    signal: Signal,
    base: dict,
    *,
    correlation_id: str | None,
) -> None:
    moment = utcnow()
    status = derived_status(signal, moment, load_clocks(db))
    if signal.stop_loss is None or not signal.targets:
        commit_and_raise(
            db,
            AppError(
                409,
                "signal_not_actionable",
                "The stop or the targets have not arrived. No order was saved.",
            ),
            action="order.rejected_validation",
            entity_type="signal",
            entity_id=signal.id,
            payload={**base, "reason": "waiting_levels"},
            actor_user_id=principal.user.id,
            correlation_id=correlation_id,
        )
    blocked = not is_executable(status) or _finished_mark(signal, moment) is not None
    quoted = None if blocked else _quoted_block(signal)
    blocked = blocked or quoted is not None
    if not blocked:
        return
    reason = quoted or (status if not is_executable(status) else _finished_mark(signal, moment))
    commit_and_raise(
        db,
        AppError(409, "signal_not_actionable", "This signal is not executable."),
        action="order.rejected_validation",
        entity_type="signal",
        entity_id=signal.id,
        payload={**base, "reason": reason},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )


def _prices(signal: Signal, body: OrderPreviewIn | OrderRequest):
    side = getattr(body, "side", None) or signal.side
    if getattr(body, "trigger_price", None) is None:
        if signal.stop_loss is None:
            raise AppError(422, "invalid_price", "The stop has not arrived.")
        trigger = Decimal(signal.trigger_price)
        stop = Decimal(signal.stop_loss)
    else:
        trigger = _price(body.trigger_price)
        stop = _price(body.stop_loss)
    if getattr(body, "targets", None) is None:
        targets = [_stored_target(item) for item in signal.targets]
    else:
        targets = [
            _stored_target({"label": item.label, "price": item.price}) for item in body.targets
        ]
    if not targets:
        raise AppError(422, "invalid_price", "Enter at least one target.")
    return side, trigger, stop, targets


def _margin(db, user_id, signal: Signal, product: str, side: str, trigger: Decimal, quantity: int):
    account, _connection = broker_for_trader(db, user_id, utcnow())
    if account.status != "connected":
        return _MarginCheck(None, None, None, None)
    if signal.segment.casefold() != "equity" or signal.exchange != "NSE":
        return _MarginCheck(None, None, "margin_unavailable", _MARGIN_CASH)
    if _TICKER.fullmatch(signal.symbol) is None:
        return _MarginCheck(None, None, "margin_unavailable", _MARGIN_CASH)
    try:
        margin = equity_order_margin(
            str(user_id),
            exchange=signal.exchange,
            tradingsymbol=signal.symbol,
            transaction_type=side,
            product=product,
            quantity=quantity,
            price=trigger,
        )
    except MarginUnavailable:
        return _MarginCheck(None, None, "margin_unavailable", _MARGIN_UNAVAILABLE)
    if margin.required > margin.available:
        needed = money(margin.required) or "0.00"
        held = money(margin.available) or "0.00"
        return _MarginCheck(
            margin.required,
            margin.available,
            "insufficient_margin",
            f"This quantity needs ₹{needed}. Zerodha shows ₹{held} available. No order was saved.",
        )
    return _MarginCheck(margin.required, margin.available, None, None)


def _quantity_refusal(
    requested: int,
    result: RiskResult,
    lot_size: int,
) -> tuple[str, str] | None:
    if not result.ok or result.quantity is None:
        return (
            "quantity_mismatch",
            result.reason or "Quantity could not be calculated. Refresh the signal and try again.",
        )
    message = quantity_refusal(requested, lot_size)
    if message is None:
        return None
    return "quantity_not_a_lot", message


def _risk(signal: Signal, profile, side: str, trigger: Decimal, stop: Decimal) -> RiskResult:
    return calculate(
        inputs_from_profile(
            profile,
            side=side,
            trigger_price=trigger,
            stop_loss=stop,
            lot_size=signal.lot_size,
        )
    )


def _price(value: str | None) -> Decimal:
    if value is None or _PRICE.fullmatch(value) is None:
        raise AppError(422, "invalid_price", "Enter a price greater than zero.")
    try:
        parsed = Decimal(value)
    except InvalidOperation as error:
        raise AppError(422, "invalid_price", "Enter a price greater than zero.") from error
    if parsed <= 0:
        raise AppError(422, "invalid_price", "Enter a price greater than zero.")
    return parsed


def _stored_target(item: dict) -> dict[str, str]:
    label = str(item["label"]).strip()
    return {"label": label, "price": money(_price(str(item["price"]))) or "0.00"}


def _audit_base(signal: Signal, product: str, quantity: int, key: str) -> dict:
    return {
        "signal_id": str(signal.id),
        "product": product,
        "requested_quantity": quantity,
        "idempotency_key": key,
    }


def _by_key(db: Session, key: str) -> OrderIntent | None:
    return db.scalar(select(OrderIntent).where(OrderIntent.idempotency_key == key))


def _open_for_call(db: Session, user_id, signal_id) -> OrderIntent | None:
    return db.scalar(
        select(OrderIntent).where(
            OrderIntent.user_id == user_id,
            OrderIntent.signal_id == signal_id,
            OrderIntent.status == "proposed",
        )
    )


def _same(intent: OrderIntent, ticket: _Ticket, product: str) -> bool:
    return (
        intent.side == ticket.side
        and intent.product == product
        and intent.order_type == ticket.order_type
        and intent.requested_quantity == ticket.quantity
        and money(intent.trigger_price) == (money(ticket.trigger) or "0.00")
        and money(intent.stop_loss) == (money(ticket.stop) or "0.00")
        and list(intent.targets) == ticket.targets
    )


def _apply(intent: OrderIntent, ticket: _Ticket, body: OrderRequest) -> None:
    intent.idempotency_key = body.idempotency_key
    intent.status = "proposed"
    intent.side = ticket.side
    intent.product = body.product
    intent.order_type = ticket.order_type
    intent.market_protection_percent = (
        MARKET_PROTECTION_PERCENT if ticket.order_type == "MARKET" else None
    )
    if not intent.broker_tag:
        intent.broker_tag = uuid.uuid4().hex[:20]
    intent.trigger_price = ticket.trigger
    intent.stop_loss = ticket.stop
    intent.targets = ticket.targets
    intent.requested_quantity = ticket.quantity
    intent.validated_quantity = ticket.quantity
    intent.rejection_reason = None


def list_admin_orders(db: Session) -> list[AdminOrderOut]:
    """Proposed intents that have not been sent to a broker, newest first."""

    sent = select(BrokerOrder.id).where(BrokerOrder.order_intent_id == OrderIntent.id).exists()
    rows = db.execute(
        select(OrderIntent, Signal, User)
        .join(Signal, Signal.id == OrderIntent.signal_id)
        .join(User, User.id == OrderIntent.user_id)
        .where(OrderIntent.status == "proposed", ~sent)
        .order_by(OrderIntent.created_at.desc(), OrderIntent.id.desc())
    ).all()
    return [
        AdminOrderOut(
            id=intent.id,
            signal_id=intent.signal_id,
            symbol=signal.symbol,
            side=intent.side,  # type: ignore[arg-type]
            product=intent.product,  # type: ignore[arg-type]
            quantity=intent.validated_quantity or intent.requested_quantity,
            trigger_price=money(intent.trigger_price) or "0.00",
            stop_loss=money(intent.stop_loss) or "0.00",
            status="proposed",
            phone_e164=user.phone_e164,
            saved_at=intent.created_at,
        )
        for intent, signal, user in rows
    ]


def delete_proposed_order(
    db: Session,
    *,
    order_id: UUID,
    actor_user_id: UUID,
    correlation_id: str | None,
) -> None:
    """Remove one unsent proposed intent. The call stays, and Zerodha is not called."""

    intent = db.get(OrderIntent, order_id)
    if intent is None:
        raise AppError(404, "order_not_found", "That saved order is not in the list.")
    sent = db.scalar(
        select(func.count())
        .select_from(BrokerOrder)
        .where(BrokerOrder.order_intent_id == intent.id)
    )
    if intent.status != "proposed" or sent:
        raise AppError(
            409,
            "order_already_sent",
            "This order was sent onward. It stays in the list.",
        )
    signal = db.get(Signal, intent.signal_id)
    record(
        db,
        action="order.deleted",
        entity_type="order_intent",
        entity_id=intent.id,
        payload={
            "signal_id": str(intent.signal_id),
            "symbol": "" if signal is None else signal.symbol,
            "side": intent.side,
            "product": intent.product,
            "quantity": intent.validated_quantity or intent.requested_quantity,
            "status": "proposed",
            "user_id": str(intent.user_id),
        },
        actor_user_id=actor_user_id,
        correlation_id=correlation_id,
    )
    db.delete(intent)
    db.flush()


def _choose(rows: list[BrokerOrder], role: str) -> BrokerOrder | None:
    chosen = [row for row in rows if row.role == role and row.broker_order_id]
    for row in chosen:
        if row.status == "open":
            return row
    return chosen[0] if chosen else None


def _fill_view(rows: list[TradeExecution]) -> tuple[int, str | None]:
    quantity = sum(row.quantity for row in rows)
    if quantity <= 0:
        return 0, None
    total = sum((row.price * row.quantity for row in rows), Decimal(0))
    average = (total / Decimal(quantity)).quantize(Decimal("0.01"))
    return quantity, money(average)


def _book(
    intent: OrderIntent,
    signal: Signal,
    broker: BrokerOrder | None,
    stop: BrokerOrder | None,
    executions: list[TradeExecution],
) -> OrderBookOut:
    order_id = None if broker is None else broker.broker_order_id
    filled_quantity, average_fill = _fill_view(executions)
    protection = protection_for(stop, filled_quantity)
    stop_id = None if stop is None else stop.broker_order_id
    return OrderBookOut(
        id=intent.id,
        signal_id=intent.signal_id,
        symbol=signal.symbol,
        exchange=signal.exchange,
        status=intent.status,
        side=intent.side,  # type: ignore[arg-type]
        product=intent.product,  # type: ignore[arg-type]
        order_type=intent.order_type,  # type: ignore[arg-type]
        market_protection_percent=intent.market_protection_percent,
        broker_tag=intent.broker_tag,
        broker_order_id=order_id,
        quantity=intent.validated_quantity or intent.requested_quantity,
        filled_quantity=filled_quantity,
        average_fill_price=average_fill,
        trigger_price=money(intent.trigger_price) or "0.00",
        stop_loss=money(intent.stop_loss) or "0.00",
        targets=[TargetOut(label=item["label"], price=item["price"]) for item in intent.targets],
        sent_to_broker=bool(order_id),
        protection=protection,  # type: ignore[arg-type]
        saved_at=intent.created_at,
        message=_order_message(
            intent,
            order_id,
            filled_quantity=filled_quantity,
            average_fill=average_fill,
            protection=protection,
            stop_order_id=stop_id,
            entry_status=None if broker is None else broker.status,
            stop_mismatch=stop_quantity_differs(stop, filled_quantity),
        ),
    )


def _order_message(
    intent: OrderIntent,
    order_id: str | None,
    *,
    filled_quantity: int = 0,
    average_fill: str | None = None,
    protection: str = "not_active",
    stop_order_id: str | None = None,
    entry_status: str | None = None,
    stop_mismatch: bool = False,
) -> str:
    if filled_quantity > 0 and average_fill:
        fill = f"Zerodha filled {filled_quantity} at {average_fill}."
        if protection == "active" and stop_order_id:
            return f"{fill} Zerodha stop {stop_order_id} is active. The targets are not active."
        if stop_mismatch:
            return (
                f"{fill} Zerodha reported a stop for a different quantity. "
                "It is not shown as active."
            )
        return f"{fill} The stop and targets are not active."
    if intent.status == "rejected":
        return intent.rejection_reason or "Zerodha rejected this order. No fill was recorded."
    if intent.status == "cancelled":
        return "Zerodha cancelled this order. No fill was recorded."
    if entry_status == "unknown" and order_id:
        return (
            f"Zerodha order {order_id} is complete. The fill prices are not in yet. "
            "The stop and targets are not active."
        )
    if order_id:
        return (
            f"Zerodha order {order_id}. This is not a fill. "
            "The stop and targets are not active."
        )
    if intent.status == "failed":
        return (
            intent.rejection_reason
            or "Zerodha did not confirm this order. No second order was sent."
        )
    if intent.status == "submitting":
        return (
            "This order is waiting for a tag lookup before another place. "
            "The stop and targets are not active."
        )
    return SAVED


def _out(intent: OrderIntent) -> OrderIntentOut:
    return OrderIntentOut(
        id=intent.id,
        signal_id=intent.signal_id,
        status="proposed",
        side=intent.side,  # type: ignore[arg-type]
        product=intent.product,  # type: ignore[arg-type]
        order_type=intent.order_type,  # type: ignore[arg-type]
        market_protection_percent=intent.market_protection_percent,
        broker_tag=intent.broker_tag,
        quantity=intent.validated_quantity or intent.requested_quantity,
        trigger_price=money(intent.trigger_price) or "0.00",
        stop_loss=money(intent.stop_loss) or "0.00",
        targets=[TargetOut(label=item["label"], price=item["price"]) for item in intent.targets],
        message=SAVED,
    )


def _quoted_block(signal: Signal) -> str | None:
    if signal.segment.casefold() != "equity" or not signal.targets:
        return None
    try:
        stop = Decimal(signal.stop_loss)
        targets = [Decimal(item["price"]) for item in signal.targets]
        trigger = Decimal(signal.trigger_price)
    except (InvalidOperation, KeyError, TypeError, IndexError):
        return None
    from app.modules.quotes.fyers import read_last_prices

    batch = read_last_prices([(signal.exchange, signal.symbol)])
    price = batch.prices.get((signal.exchange, signal.symbol))
    _trigger, stop, targets = align_prices(signal.side, trigger, stop, targets, price)
    if not targets:
        return None
    return quoted_past_entry(signal.side, price, stop, targets[0])


def _finished_mark(signal: Signal, moment) -> str | None:
    try:
        targets = [Decimal(item["price"]) for item in signal.targets]
        trigger = Decimal(signal.trigger_price)
        stop = Decimal(signal.stop_loss)
        trigger, stop, targets = align_prices(signal.side, trigger, stop, targets)
    except (InvalidOperation, KeyError, TypeError):
        return None
    return terminal_mark(
        exchange=signal.exchange,
        symbol=signal.symbol,
        segment=signal.segment,
        side=signal.side,
        trigger=trigger,
        stop=stop,
        targets=targets,
        published_at=signal.published_at,
        now=moment,
    )
