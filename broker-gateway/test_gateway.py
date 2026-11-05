"""The egress probe reports an address and refuses an order."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request

import gateway


class _Body:
    def __init__(self, raw: bytes) -> None:
        self.raw = raw

    def read(self, _size: int = -1) -> bytes:
        return self.raw

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> bool:
        return False


def _opener(raw: bytes, calls: list[str]):
    def open_url(url, timeout):
        calls.append(url)
        assert timeout == 5
        return _Body(raw)

    return open_url


def _server(token: str = "", raw: bytes = b"203.0.113.10\n", calls: list[str] | None = None):
    seen = calls if calls is not None else []
    server = gateway.listening("127.0.0.1", 0, token, _opener(raw, seen))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def _get(server, path: str, token: str = "") -> tuple[int, dict]:
    host, port = server.server_address
    request = urllib.request.Request(f"http://{host}:{port}{path}")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode())


def test_health_says_live_trading_is_off():
    server = _server()
    try:
        status, body = _get(server, "/health")
    finally:
        server.shutdown()
    assert status == 200
    assert body == {"status": "ok", "live_trading": False}


def test_egress_returns_the_outbound_address():
    calls: list[str] = []
    server = _server(calls=calls)
    try:
        status, body = _get(server, "/egress")
    finally:
        server.shutdown()
    assert status == 200
    assert body == {"address": "203.0.113.10"}
    assert calls == [gateway._EGRESS_URL]


def test_an_order_is_refused_without_an_outbound_call():
    calls: list[str] = []

    def outbound(request, timeout):
        calls.append(getattr(request, "full_url", str(request)))
        assert timeout
        raise AssertionError("an order path called Zerodha")

    server = gateway.listening("127.0.0.1", 0, "", outbound, margin_opener=outbound)
    host, port = server.server_address
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    secret = "access-token-value"
    base = {
        "api_key": "kitekey12345678",
        "access_token": secret,
        "exchange": "NSE",
        "tradingsymbol": "SBIN",
        "transaction_type": "BUY",
        "product": "MIS",
        "quantity": 1,
        "tag": "abc123def456",
        "variety": "regular",
    }
    market = {**base, "order_type": "MARKET", "market_protection": 1}
    limit = {**base, "order_type": "LIMIT", "price": "2450.50"}
    lookup = {"api_key": base["api_key"], "access_token": secret, "tag": base["tag"]}
    cancel = {
        "api_key": base["api_key"],
        "access_token": secret,
        "order_id": "151220000000001",
        "variety": "regular",
    }
    modify = {**cancel, "quantity": 2}
    cases = (
        ("/orders", market, 403, "trading_disabled"),
        ("/orders", limit, 403, "trading_disabled"),
        ("/orders", {**market, "market_protection": 0}, 422, "invalid_order_request"),
        ("/orders", {**limit, "price": "0"}, 422, "invalid_order_request"),
        ("/orders", {**market, "variety": "amo"}, 422, "invalid_order_request"),
        ("/orders/lookup", lookup, 403, "trading_disabled"),
        (
            "/orders/lookup",
            {"api_key": base["api_key"], "access_token": secret},
            422,
            "invalid_order_request",
        ),
        ("/orders/cancel", cancel, 403, "trading_disabled"),
        ("/orders/modify", modify, 403, "trading_disabled"),
        ("/orders/modify", cancel, 422, "invalid_order_request"),
    )
    try:
        for path, payload, expected, code in cases:
            status, body = _post(host, port, path, payload)
            assert status == expected, path
            assert body["error"] == code
            assert secret not in json.dumps(body)
    finally:
        server.shutdown()
    assert calls == []


def _post(host: str, port: int, path: str, payload: dict) -> tuple[int, dict]:
    request = urllib.request.Request(
        f"http://{host}:{port}{path}",
        data=json.dumps(payload).encode(),
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode())


def test_a_bad_address_check_does_not_invent_an_ip():
    server = _server(raw=b"not-an-address")
    try:
        status, body = _get(server, "/egress")
    finally:
        server.shutdown()
    assert status == 502
    assert body["error"] == "egress_unread"
    assert "address" not in body


def test_a_public_bind_without_a_token_does_not_start():
    try:
        gateway.listening("0.0.0.0", 0, "")
    except SystemExit as stopped:
        assert "GATEWAY_TOKEN" in str(stopped)
    else:
        raise AssertionError("public bind started")


def test_live_trading_does_not_start():
    try:
        gateway.listening("127.0.0.1", 0, "", live_trading=True)
    except SystemExit as stopped:
        assert "LIVE_TRADING_ENABLED" in str(stopped)
    else:
        raise AssertionError("live trading started")


def test_margin_returns_the_equity_net_without_the_token():
    secret = "access-token-value"
    seen: list[str] = []

    def margin_opener(request, timeout):
        seen.append(request.full_url)
        assert timeout == 15
        assert secret in request.get_header("Authorization")
        return _Body(b'{"status":"success","data":{"equity":{"net":"15000.5"}}}')

    server = gateway.listening("127.0.0.1", 0, "", margin_opener=margin_opener)
    host, port = server.server_address
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    body = json.dumps({"api_key": "kitekey12345678", "access_token": secret}).encode()
    request = urllib.request.Request(
        f"http://{host}:{port}/margins",
        data=body,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            status, payload = response.status, json.loads(response.read().decode())
            raw = json.dumps(payload)
    finally:
        server.shutdown()
    assert status == 200
    assert payload == {"equity_net": "15000.50"}
    assert secret not in raw
    assert seen == [gateway._MARGINS_URL]


def test_a_margin_failure_does_not_echo_the_token():
    secret = "access-token-value"

    def margin_opener(_request, timeout):
        assert timeout == 15
        raise TimeoutError

    server = gateway.listening("127.0.0.1", 0, "", margin_opener=margin_opener)
    host, port = server.server_address
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    body = json.dumps({"api_key": "kitekey12345678", "access_token": secret}).encode()
    request = urllib.request.Request(f"http://{host}:{port}/margins", data=body, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            status, payload = response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        status, payload = error.code, json.loads(error.read().decode())
    finally:
        server.shutdown()
    assert status == 502
    assert payload["error"] == "margin_unread"
    assert secret not in json.dumps(payload)


def test_a_wrong_token_does_not_report_the_address():
    calls: list[str] = []
    server = _server(token="test-gateway-token", calls=calls)
    try:
        status, body = _get(server, "/egress", token="other-gateway-token")
    finally:
        server.shutdown()
    assert status == 401
    assert body["error"] == "unauthorized"
    assert calls == []
