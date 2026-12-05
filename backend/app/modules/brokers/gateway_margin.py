"""Ask the Vultr egress for Zerodha's equity margin.

The access token is sent to the probe and is not stored there.
This module does not place, modify, or cancel an order.
"""

from __future__ import annotations

import json
from decimal import Decimal, InvalidOperation
from urllib import error

from app.core.config import get_settings
from app.modules.brokers.gateway_transport import gateway_configured, post_bytes
from app.modules.brokers.kite_store import read_access_token

_UNCONFIGURED = "The Vultr egress is not configured. Zerodha margin was not read."
_UNREAD = "Zerodha margin could not be read from the egress. No order was sent."
_MARGINS_URL = "http://127.0.0.1:8010/margins"


def account_equity_margin(user_id: str, *, runner=None) -> tuple[str | None, str | None]:
    """A display sentence and an error note. One of them is empty."""

    if not gateway_configured():
        return None, _UNCONFIGURED
    settings = get_settings()
    token = read_access_token(user_id)
    api_key = settings.kite_api_key.strip()
    if not token or not api_key:
        return None, _UNREAD
    payload = json.dumps({"api_key": api_key, "access_token": token}).encode()
    try:
        raw = (runner or _post)(payload)
        body = json.loads(raw)
        amount = Decimal(str(body["equity_net"]))
    except (
        OSError,
        TimeoutError,
        error.URLError,
        error.HTTPError,
        json.JSONDecodeError,
        KeyError,
        TypeError,
        InvalidOperation,
        ValueError,
    ):
        return None, _UNREAD
    return f"Equity margin available {_inr(amount)}", None


def _post(payload: bytes) -> bytes:
    return post_bytes(_MARGINS_URL, payload)


def _inr(amount: Decimal) -> str:
    quantized = amount.quantize(Decimal("0.01"))
    sign = "-" if quantized < 0 else ""
    whole, frac = f"{abs(quantized):.2f}".split(".")
    if len(whole) <= 3:
        grouped = whole
    else:
        head, tail = whole[:-3], whole[-3:]
        parts: list[str] = []
        while head:
            parts.append(head[-2:])
            head = head[:-2]
        grouped = ",".join(reversed(parts)) + "," + tail
    return f"₹{sign}{grouped}.{frac}"
