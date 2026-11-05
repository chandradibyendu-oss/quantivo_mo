"""A saved order asks the probe for its tag before any place."""

from decimal import Decimal
from types import SimpleNamespace

import pytest
from app.modules.brokers.gateway_orders import post_json
from app.modules.orders.dispatch import DispatchResult, _place_body, run_dispatch

_SECRET = "secret-token-value"


def test_a_refusal_does_not_place():
    calls: list[str] = []

    def post(path: str, body: dict):
        calls.append(path)
        assert body["access_token"] == _SECRET
        return 403, {"error": "trading_disabled"}

    result = run_dispatch("proposed", _lookup(), _place(), post, _fail_if_called)
    assert result == DispatchResult("not_sent")
    assert calls == ["/orders/lookup"]


def test_an_absent_tag_places_once_and_a_refusal_is_not_a_broker_order():
    calls: list[str] = []
    started: list[str] = []

    def post(path: str, _body: dict):
        calls.append(path)
        if path == "/orders/lookup":
            return 200, {"orders": []}
        assert started == ["before"]
        return 403, {"error": "trading_disabled"}

    result = run_dispatch("proposed", _lookup(), _place(), post, lambda: started.append("before"))
    assert result == DispatchResult("not_sent")
    assert calls == ["/orders/lookup", "/orders"]


def test_a_found_tag_is_kept_without_a_second_place():
    def post(path: str, _body: dict):
        assert path == "/orders/lookup"
        return 200, {"orders": [{"order_id": "151220000000001"}]}

    result = run_dispatch("submitting", _lookup(), _place(), post, _fail_if_called)
    assert result == DispatchResult("found", "151220000000001")


def test_the_first_unknown_lookup_does_not_place_or_fail():
    def post(_path: str, _body: dict):
        raise OSError(_SECRET)

    result = run_dispatch("proposed", _lookup(), _place(), post, _fail_if_called)
    assert result.name == "unknown"
    assert _SECRET not in str(result)


def test_a_lost_place_can_be_retried_once_after_another_lookup():
    def post(path: str, _body: dict):
        if path == "/orders/lookup":
            return 200, {}
        raise TimeoutError(_SECRET)

    first = run_dispatch("proposed", _lookup(), _place(), post)
    second = run_dispatch("submitting", _lookup(), _place(), post)
    assert first.name == "unknown"
    assert second.name == "failed"
    assert _SECRET not in str(second)


def test_a_limit_body_uses_the_trigger_and_a_market_body_uses_one_percent():
    limit = _place_body("kitekey12345678", _SECRET, _intent("LIMIT"), _signal())
    market = _place_body("kitekey12345678", _SECRET, _intent("MARKET"), _signal())
    assert limit["price"] == "2450.5000"
    assert "market_protection" not in limit
    assert limit["variety"] == "regular"
    assert market["market_protection"] == 1
    assert market["price"] == "0"


def test_the_probe_reply_is_split_and_a_transport_error_hides_the_token():
    def runner(path: str, payload: bytes) -> bytes:
        assert path == "/orders/lookup"
        assert _SECRET.encode() in payload
        return b'{"error":"trading_disabled"}\n403'

    status, body = post_json("/orders/lookup", {"access_token": _SECRET}, runner=runner)
    assert status == 403
    assert body["error"] == "trading_disabled"

    def broken(_path: str, _payload: bytes) -> bytes:
        raise TimeoutError(_SECRET)

    with pytest.raises(OSError) as caught:
        post_json("/orders", {"access_token": _SECRET}, runner=broken)
    assert _SECRET not in str(caught.value)


def _fail_if_called() -> None:
    raise AssertionError("place started")


def _lookup() -> dict:
    return {"access_token": _SECRET, "tag": "abc123"}


def _place() -> dict:
    return {"access_token": _SECRET}


def _intent(order_type: str):
    return SimpleNamespace(
        side="BUY",
        order_type=order_type,
        product="MIS",
        validated_quantity=3,
        requested_quantity=3,
        broker_tag="abc123",
        trigger_price=Decimal("2450.5"),
    )


def _signal():
    return SimpleNamespace(symbol="SBIN", exchange="NSE")
