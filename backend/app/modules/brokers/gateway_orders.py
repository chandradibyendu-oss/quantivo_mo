"""Ask the egress to look up a tag, and place only when that tag is absent.

The probe still refuses while live trading is off. A refusal does not place
and does not create a broker order. The access token is not logged.
"""

from __future__ import annotations

import json
import subprocess
from urllib import error

from app.modules.brokers.gateway_transport import post_with_status

_UNREAD = "The egress did not answer. No order was sent."
_PATHS = {
    "/orders": "http://127.0.0.1:8010/orders",
    "/orders/lookup": "http://127.0.0.1:8010/orders/lookup",
    "/orders/modify": "http://127.0.0.1:8010/orders/modify",
    "/orders/cancel": "http://127.0.0.1:8010/orders/cancel",
}


def post_json(path: str, body: dict, *, runner=None) -> tuple[int, dict]:
    """POST one order path on the probe. The token stays in the request body."""

    if path not in _PATHS:
        raise ValueError(_UNREAD)
    payload = json.dumps(body).encode()
    try:
        raw = (runner or _call)(path, payload)
        return _split(raw)
    except (
        OSError,
        subprocess.TimeoutExpired,
        TimeoutError,
        UnicodeError,
        json.JSONDecodeError,
        error.URLError,
        error.HTTPError,
    ):
        raise OSError(_UNREAD) from None


def _call(path: str, payload: bytes) -> bytes:
    return post_with_status(_PATHS[path], payload)


def _split(raw: bytes) -> tuple[int, dict]:
    text = raw.decode().strip()
    head, _, code = text.rpartition("\n")
    if not code.isdigit():
        raise OSError(_UNREAD)
    body = json.loads(head or "{}")
    if not isinstance(body, dict):
        raise OSError(_UNREAD)
    return int(code), body
