import os
from datetime import datetime
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from app.core.config import get_settings
from app.core.money import money
from app.modules.audit.models import AuditEvent
from app.modules.brokers.kite import BookUnread, OrderMargin, read_orders_and_trades, session_end
from app.modules.brokers.kite_store import save_access_token
from app.modules.brokers.models import PositionSnapshot
from app.modules.brokers.service import record_zerodha
from app.modules.identity.models import User
from app.modules.orders.dispatch import apply_dispatch
from app.modules.orders.models import OrderIntent, TradeExecution
from app.modules.orders.reconcile import apply_zerodha_report, refresh_from_zerodha
from app.modules.progress.path import Progress
from app.modules.quotes.fyers import QuoteBatch
from sqlalchemy import func, select

from test_flow import _prepare, _row

_ENTRY = "151220000000001"
_STOP = "151220000000002"
_OTHER_STOP = "151220000000003"


def test_a_fill_and_a_stop_come_only_from_zerodha(client, db, tmp_path, monkeypatch):
    def quiet(*_args, **_kwargs):
        return QuoteBatch("unavailable", {})

    monkeypatch.setattr("app.modules.quotes.fyers.read_last_prices", quiet)
    monkeypatch.setattr("app.modules.signals.views.read_last_prices", quiet)
    monkeypatch.setattr(
        "app.modules.progress.marks.assess_path",
        lambda **_kwargs: Progress("waiting", None),
    )
    headers, _scanner, _activation, _synced = _prepare(client, "9876543216")
    by_symbol = {
        item["symbol"]: item
        for item in client.get("/api/v1/signals?view=actionable", headers=headers).json()["signals"]
    }
    monkeypatch.setattr("app.modules.brokers.kite_store.SECRET_ROOT", tmp_path)
    os.environ["KITE_API_KEY"] = "kiteapi01"
    os.environ["KITE_API_SECRET"] = "kitesecret01"
    get_settings.cache_clear()
    try:
        user = db.scalar(select(User).where(User.phone_e164 == "+919876543216"))
        assert user is not None
        monkeypatch.setattr(
            "app.modules.orders.service.equity_order_margin",
            lambda *_args, **_kwargs: OrderMargin(Decimal("10.00"), Decimal("1000000.00")),
        )
        save_access_token(str(user.id), "kiteAccessTokenValue123", secret_root=tmp_path)
        record_zerodha(
            db,
            user.id,
            client_id="NXJ652",
            exchanges=["NSE"],
            session_end=session_end(datetime.now(ZoneInfo("Asia/Kolkata"))),
            correlation_id=None,
        )
        saved = client.post(
            "/api/v1/orders",
            headers=headers,
            json={
                "signal_id": by_symbol["RELIANCE"]["id"],
                "idempotency_key": "reliance-fill",
                "product": "MIS",
                "quantity": 27,
            },
        )
        assert saved.status_code == 200, saved.text
        tag = saved.json()["broker_tag"]
        intent = db.get(OrderIntent, UUID(saved.json()["id"]))
        assert intent is not None

        def found(path, _body):
            assert path == "/orders/lookup"
            return 200, {"order_id": _ENTRY}

        assert apply_dispatch(db, intent.id, post=found).name == "found"
        db.commit()

        apply_zerodha_report(
            db,
            intent,
            [_entry("INFY", "COMPLETE", tag)],
            [_trade("9001", "10", "2451.00")],
        )
        db.commit()
        assert _fills(db) == 0

        apply_zerodha_report(db, intent, [_entry("RELIANCE", "COMPLETE", tag)], [])
        db.commit()
        waiting = _row(client, headers, "RELIANCE")
        assert waiting["status"] == "submitted"
        assert waiting["filled_quantity"] == 0
        assert waiting["average_fill_price"] is None
        assert waiting["protection"] == "not_active"
        assert "not in yet" in waiting["message"]
        assert "9999" not in waiting["message"]

        apply_zerodha_report(
            db,
            intent,
            [_entry("RELIANCE", "COMPLETE", tag)],
            [_trade("9001", "10", "2451.00")],
        )
        db.commit()
        partial = _row(client, headers, "RELIANCE")
        assert partial["status"] == "partially_filled"
        assert partial["filled_quantity"] == 10
        assert partial["average_fill_price"] == "2451.00"
        assert partial["average_fill_price"] != partial["trigger_price"]
        assert partial["protection"] == "not_active"
        assert "not active" in partial["message"]

        apply_zerodha_report(
            db,
            intent,
            [_entry("RELIANCE", "COMPLETE", tag)],
            [
                _trade("9001", "10", "2451.00"),
                _trade("9002", "17", "2460.00"),
                _trade("9003", "1", "0"),
                _trade("9004", "1", "2455.00", "not-a-time"),
            ],
        )
        db.commit()
        filled = _row(client, headers, "RELIANCE")
        expected = money((Decimal("2451.00") * 10 + Decimal("2460.00") * 17) / Decimal(27))
        assert _fills(db) == 2
        assert filled["status"] == "filled"
        assert filled["filled_quantity"] == 27
        assert filled["average_fill_price"] == expected
        assert expected != filled["trigger_price"]
        assert "9999" not in filled["message"]
        apply_zerodha_report(
            db,
            intent,
            [_entry("RELIANCE", "COMPLETE", tag)],
            [_trade("9001", "10", "2451.00"), _trade("9002", "17", "2460.00")],
        )
        db.commit()
        assert _fills(db) == 2

        apply_zerodha_report(
            db,
            intent,
            [_entry("RELIANCE", "COMPLETE", tag), _stop(tag, _STOP, "10")],
            [_trade("9001", "10", "2451.00"), _trade("9002", "17", "2460.00")],
        )
        db.commit()
        mismatch = _row(client, headers, "RELIANCE")
        assert mismatch["protection"] == "not_active"
        assert mismatch["status"] == "filled"
        assert "different quantity" in mismatch["message"]

        apply_zerodha_report(
            db,
            intent,
            [_entry("RELIANCE", "COMPLETE", tag), _stop(tag, _STOP, "27")],
            [_trade("9001", "10", "2451.00"), _trade("9002", "17", "2460.00")],
        )
        db.commit()
        protected = _row(client, headers, "RELIANCE")
        assert protected["status"] == "protected"
        assert protected["protection"] == "active"
        assert protected["broker_order_id"] == _ENTRY
        assert f"Zerodha stop {_STOP} is active" in protected["message"]
        assert "targets are not active" in protected["message"]
        assert db.scalar(select(func.count()).select_from(PositionSnapshot)) == 0

        apply_zerodha_report(
            db,
            intent,
            [
                _entry("RELIANCE", "COMPLETE", tag),
                _stop(tag, _STOP, "27"),
                _stop(tag, _OTHER_STOP, "27"),
            ],
            [_trade("9001", "10", "2451.00"), _trade("9002", "17", "2460.00")],
        )
        db.commit()
        ambiguous = _row(client, headers, "RELIANCE")
        assert ambiguous["protection"] == "not_active"
        assert ambiguous["status"] == "filled"
        assert "is active" not in ambiguous["message"]

        def boom(_user_id):
            raise TimeoutError("secret-token-value")

        refresh_from_zerodha(db, user.id, reader=boom)
        db.commit()
        kept = _row(client, headers, "RELIANCE")
        assert kept["protection"] == "not_active"
        assert "secret-token-value" not in kept["message"]
        for event in db.scalars(select(AuditEvent).where(AuditEvent.action == "order.reconciled")):
            assert "token" not in event.payload
            assert "secret-token-value" not in str(event.payload)
    finally:
        for key in ("KITE_API_KEY", "KITE_API_SECRET"):
            os.environ.pop(key, None)
        get_settings.cache_clear()


def test_the_order_book_read_does_not_place(monkeypatch, tmp_path):
    user_id = str(uuid4())
    monkeypatch.setattr("app.modules.brokers.kite_store.SECRET_ROOT", tmp_path)
    os.environ["KITE_API_KEY"] = "kiteapi01"
    get_settings.cache_clear()
    save_access_token(user_id, "kiteAccessTokenValue123", secret_root=tmp_path)
    calls = []

    class _Body:
        def read(self):
            return b'{"status":"success","data":[]}'

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    def opener(request, timeout=15):
        calls.append((request.get_method(), request.full_url))
        assert timeout == 15
        header = request.get_header("Authorization")
        assert header is not None and "kiteAccessTokenValue123" in header
        return _Body()

    try:
        orders, trades = read_orders_and_trades(user_id, opener=opener, secret_root=tmp_path)
        assert orders == []
        assert trades == []
        assert calls == [
            ("GET", "https://api.kite.trade/orders"),
            ("GET", "https://api.kite.trade/trades"),
        ]

        def fail(_request, timeout=15):
            raise TimeoutError("secret-token-value")

        try:
            read_orders_and_trades(user_id, opener=fail, secret_root=tmp_path)
        except BookUnread as exc:
            assert "secret" not in str(exc)
        else:
            raise AssertionError("A failed book read must not look like an empty book.")
    finally:
        os.environ.pop("KITE_API_KEY", None)
        get_settings.cache_clear()


def _entry(symbol: str, status: str, tag: str) -> dict:
    return {
        "order_id": _ENTRY,
        "tradingsymbol": symbol,
        "exchange": "NSE",
        "status": status,
        "order_type": "MARKET",
        "tag": tag,
        "filled_quantity": 27,
        "average_price": "9999.00",
        "quantity": 27,
    }


def _stop(tag: str, order_id: str, quantity: str) -> dict:
    return {
        "order_id": order_id,
        "tradingsymbol": "RELIANCE",
        "exchange": "NSE",
        "transaction_type": "SELL",
        "product": "MIS",
        "order_type": "SL",
        "status": "TRIGGER PENDING",
        "tag": tag,
        "quantity": quantity,
        "trigger_price": "2400.50",
    }


def _trade(trade_id: str, quantity: str, price: str, stamp: str = "2026-10-29 10:16:00") -> dict:
    return {
        "trade_id": trade_id,
        "order_id": _ENTRY,
        "quantity": quantity,
        "price": price,
        "fill_timestamp": stamp,
    }


def _fills(db) -> int:
    return db.scalar(select(func.count()).select_from(TradeExecution))
