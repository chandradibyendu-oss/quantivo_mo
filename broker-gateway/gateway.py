"""Broker egress probe.

Reports the outbound address, reads Zerodha's equity margin, and refuses every order.
Place, lookup, modify, and cancel check the request and then refuse it.
This process has no database. The phone does not call it.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import secrets
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import URLError
from urllib.request import Request, urlopen

_EGRESS_URL = "https://checkip.amazonaws.com"
_MARGINS_URL = "https://api.kite.trade/user/margins"
_REFUSAL = "This gateway does not place, modify, or cancel an order."
_UNAUTHORIZED = "The gateway token does not match."
_UNREADABLE = "The outbound address could not be read."
_MARGIN_UNREAD = "Zerodha did not return the equity margin."
_MARGIN_REJECTED = "Zerodha margin was not read."
_ORDER_INVALID = "The order request is not valid. No order was sent."
_LIVE = "LIVE_TRADING_ENABLED must stay false."
_TOKEN = "A public gateway requires GATEWAY_TOKEN of at least 16 characters."
_MISSING = "That path is not on this gateway."
_KEY = re.compile(r"^[A-Za-z0-9]{8,32}$")
_ACCESS = re.compile(r"^[A-Za-z0-9._~+/=-]{16,4096}$")
_SYMBOL = re.compile(r"^[A-Z][A-Z0-9&.\-]{0,31}$")
_TAG = re.compile(r"^[A-Za-z0-9]{1,20}$")
_ORDER_ID = re.compile(r"^[A-Za-z0-9]{1,32}$")
_ORDER_PATHS = {
    "/orders": "place",
    "/orders/lookup": "lookup",
    "/orders/modify": "modify",
    "/orders/cancel": "cancel",
}


class AddressUnread(Exception):
    """The outbound address check did not return an IP address."""


class MarginUnread(Exception):
    """Zerodha did not return an equity margin. The message stays empty of secrets."""


def read_egress(opener=None) -> str:
    open_url = opener or urlopen
    try:
        with open_url(_EGRESS_URL, timeout=5) as response:
            body = response.read(64).decode("ascii", errors="replace").strip()
        address = ipaddress.ip_address(body)
    except (URLError, TimeoutError, OSError, ValueError, UnicodeError) as exc:
        raise AddressUnread(_UNREADABLE) from exc
    return str(address)


def read_equity_net(api_key: str, access_token: str, opener=None) -> str:
    """The equity net from Zerodha. The token is not included in an error."""

    if _KEY.fullmatch(api_key) is None or _ACCESS.fullmatch(access_token) is None:
        raise ValueError(_MARGIN_REJECTED)
    open_url = opener or urlopen
    request = Request(
        _MARGINS_URL,
        method="GET",
        headers={"X-Kite-Version": "3", "Authorization": f"token {api_key}:{access_token}"},
    )
    try:
        with open_url(request, timeout=15) as response:
            payload = json.loads(response.read().decode(), parse_float=Decimal)
        data = payload.get("data") if isinstance(payload, dict) else None
        equity = data.get("equity") if isinstance(data, dict) else None
        net = equity.get("net") if isinstance(equity, dict) else None
        amount = Decimal(str(net)).quantize(Decimal("0.01"))
    except (
        URLError,
        TimeoutError,
        OSError,
        ValueError,
        InvalidOperation,
        json.JSONDecodeError,
    ) as exc:
        raise MarginUnread(_MARGIN_UNREAD) from exc
    return f"{amount:.2f}"


def prepare_order(kind: str, body: dict) -> dict:
    """Check one order request. The returned fields are not sent anywhere."""

    if kind == "place":
        return _prepare_place(body)
    if kind == "lookup":
        return _prepare_lookup(body)
    if kind == "modify":
        return _prepare_modify(body)
    if kind == "cancel":
        return _prepare_cancel(body)
    raise ValueError(_ORDER_INVALID)


def _prepare_place(body: dict) -> dict:
    _credentials(body)
    _regular(body)
    order_type = body.get("order_type")
    product = body.get("product")
    side = body.get("transaction_type")
    exchange = body.get("exchange")
    symbol = str(body.get("tradingsymbol", ""))
    tag = str(body.get("tag", ""))
    if order_type not in {"MARKET", "LIMIT"} or product not in {"MIS", "CNC"}:
        raise ValueError(_ORDER_INVALID)
    if side not in {"BUY", "SELL"} or exchange != "NSE" or _SYMBOL.fullmatch(symbol) is None:
        raise ValueError(_ORDER_INVALID)
    if _TAG.fullmatch(tag) is None:
        raise ValueError(_ORDER_INVALID)
    prepared = {
        "variety": "regular",
        "exchange": "NSE",
        "tradingsymbol": symbol,
        "transaction_type": side,
        "order_type": order_type,
        "product": product,
        "quantity": _quantity(body.get("quantity")),
        "validity": "DAY",
        "tag": tag,
    }
    if order_type == "MARKET":
        prepared["market_protection"] = _protection(body.get("market_protection"))
        prepared["price"] = "0"
        return prepared
    if body.get("market_protection") is not None:
        raise ValueError(_ORDER_INVALID)
    prepared["price"] = _price(body.get("price"))
    return prepared


def _prepare_lookup(body: dict) -> dict:
    _credentials(body)
    tag = str(body.get("tag", ""))
    if _TAG.fullmatch(tag) is None:
        raise ValueError(_ORDER_INVALID)
    return {"tag": tag}


def _prepare_modify(body: dict) -> dict:
    _credentials(body)
    _regular(body)
    prepared = {"variety": "regular", "order_id": _order_id(body)}
    if "quantity" in body:
        prepared["quantity"] = _quantity(body.get("quantity"))
    if "price" in body:
        prepared["price"] = _price(body.get("price"))
    if "order_type" in body and body.get("order_type") not in {"MARKET", "LIMIT"}:
        raise ValueError(_ORDER_INVALID)
    if "order_type" in body:
        prepared["order_type"] = body["order_type"]
    if not any(key in prepared for key in ("quantity", "price", "order_type")):
        raise ValueError(_ORDER_INVALID)
    return prepared


def _prepare_cancel(body: dict) -> dict:
    _credentials(body)
    _regular(body)
    return {"variety": "regular", "order_id": _order_id(body)}


def _credentials(body: dict) -> None:
    if not isinstance(body, dict):
        raise ValueError(_ORDER_INVALID)
    api_key = str(body.get("api_key", ""))
    access_token = str(body.get("access_token", ""))
    if _KEY.fullmatch(api_key) is None or _ACCESS.fullmatch(access_token) is None:
        raise ValueError(_ORDER_INVALID)


def _regular(body: dict) -> None:
    if body.get("variety", "regular") != "regular":
        raise ValueError(_ORDER_INVALID)


def _quantity(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(_ORDER_INVALID)
    if value < 1 or value > 1_000_000:
        raise ValueError(_ORDER_INVALID)
    return value


def _protection(value: object) -> int:
    if isinstance(value, bool) or value != 1:
        raise ValueError(_ORDER_INVALID)
    return 1


def _price(value: object) -> str:
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValueError(_ORDER_INVALID) from None
    if amount <= 0 or amount != amount.quantize(Decimal("0.0001")):
        raise ValueError(_ORDER_INVALID)
    return f"{amount.quantize(Decimal('0.0001')):.4f}"


def _order_id(body: dict) -> str:
    order_id = str(body.get("order_id", ""))
    if _ORDER_ID.fullmatch(order_id) is None:
        raise ValueError(_ORDER_INVALID)
    return order_id


def listening(
    bind: str,
    port: int,
    token: str,
    opener=None,
    *,
    live_trading: bool = False,
    margin_opener=None,
) -> ThreadingHTTPServer:
    if live_trading:
        raise SystemExit(_LIVE)
    if not _loopback(bind) and len(token) < 16:
        raise SystemExit(_TOKEN)
    return ThreadingHTTPServer((bind, port), _handler(token, opener, margin_opener))


def main() -> None:
    bind = os.environ.get("GATEWAY_BIND", "127.0.0.1").strip() or "127.0.0.1"
    port = int(os.environ.get("GATEWAY_PORT", "8010"))
    token = os.environ.get("GATEWAY_TOKEN", "")
    live = os.environ.get("LIVE_TRADING_ENABLED", "false").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }
    server = listening(bind, port, token, live_trading=live)
    host, chosen = server.server_address
    print(f"Broker gateway listening on http://{host}:{chosen}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def _loopback(bind: str) -> bool:
    return bind in {"127.0.0.1", "::1", "localhost"}


def _handler(token: str, opener, margin_opener):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_GET(self) -> None:
            if not self._allowed():
                return
            path = self.path.split("?", 1)[0]
            if path == "/health":
                self._json(200, {"status": "ok", "live_trading": False})
                return
            if path == "/egress":
                try:
                    address = read_egress(opener)
                except AddressUnread:
                    self._json(502, {"error": "egress_unread", "message": _UNREADABLE})
                    return
                self._json(200, {"address": address})
                return
            self._json(404, {"error": "not_found", "message": _MISSING})

        def do_POST(self) -> None:
            if not self._allowed():
                return
            path = self.path.split("?", 1)[0]
            if path == "/margins":
                self._margins()
                return
            if path in _ORDER_PATHS:
                self._refused_order(_ORDER_PATHS[path])
                return
            self._json(403, {"error": "trading_disabled", "message": _REFUSAL})

        def _margins(self) -> None:
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 8192:
                self._json(422, {"error": "invalid_margin_request", "message": _MARGIN_REJECTED})
                return
            try:
                body = json.loads(self.rfile.read(length))
                api_key = str(body["api_key"])
                access_token = str(body["access_token"])
            except (KeyError, TypeError, ValueError, json.JSONDecodeError):
                self._json(422, {"error": "invalid_margin_request", "message": _MARGIN_REJECTED})
                return
            try:
                net = read_equity_net(api_key, access_token, margin_opener)
            except (MarginUnread, ValueError):
                self._json(502, {"error": "margin_unread", "message": _MARGIN_UNREAD})
                return
            self._json(200, {"equity_net": net})

        def _refused_order(self, kind: str) -> None:
            try:
                prepare_order(kind, self._object())
            except ValueError:
                self._json(422, {"error": "invalid_order_request", "message": _ORDER_INVALID})
                return
            self._json(403, {"error": "trading_disabled", "message": _REFUSAL})

        def _object(self) -> dict:
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 8192:
                raise ValueError(_ORDER_INVALID)
            try:
                body = json.loads(self.rfile.read(length))
            except json.JSONDecodeError:
                raise ValueError(_ORDER_INVALID) from None
            if not isinstance(body, dict):
                raise ValueError(_ORDER_INVALID)
            return body

        def do_PUT(self) -> None:
            self._refuse()

        def do_PATCH(self) -> None:
            self._refuse()

        def do_DELETE(self) -> None:
            self._refuse()

        def _refuse(self) -> None:
            if not self._allowed():
                return
            self._json(403, {"error": "trading_disabled", "message": _REFUSAL})

        def _allowed(self) -> bool:
            if not token:
                return True
            header = self.headers.get("Authorization", "")
            presented = header.removeprefix("Bearer ").strip() if header.startswith("Bearer ") else ""
            if presented and secrets.compare_digest(presented, token):
                return True
            self._json(401, {"error": "unauthorized", "message": _UNAUTHORIZED})
            return False

        def _json(self, status: int, payload: dict) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, format: str, *args) -> None:
            return

    return Handler


if __name__ == "__main__":
    main()
