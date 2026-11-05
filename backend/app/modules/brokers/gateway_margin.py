"""Ask the Vultr egress for Zerodha's equity margin.

The access token is sent over SSH to the probe and is not stored there.
This module does not place, modify, or cancel an order.
"""

from __future__ import annotations

import json
import subprocess
from decimal import Decimal, InvalidOperation

from app.core.config import get_settings
from app.modules.brokers.kite_store import read_access_token

_UNCONFIGURED = "The Vultr egress is not configured. Zerodha margin was not read."
_UNREAD = "Zerodha margin could not be read from the egress. No order was sent."


def account_equity_margin(user_id: str, *, runner=None) -> tuple[str | None, str | None]:
    """A display sentence and an error note. One of them is empty."""

    settings = get_settings()
    host = settings.broker_gateway_host.strip()
    key = settings.broker_gateway_key.strip()
    if not host or not key:
        return None, _UNCONFIGURED
    token = read_access_token(user_id)
    api_key = settings.kite_api_key.strip()
    if not token or not api_key:
        return None, _UNREAD
    payload = json.dumps({"api_key": api_key, "access_token": token}).encode()
    try:
        raw = (runner or _ssh)(payload)
        body = json.loads(raw)
        amount = Decimal(str(body["equity_net"]))
    except (
        OSError,
        subprocess.TimeoutExpired,
        json.JSONDecodeError,
        KeyError,
        TypeError,
        InvalidOperation,
        ValueError,
    ):
        return None, _UNREAD
    return f"Equity margin available {_inr(amount)}", None


def _ssh(payload: bytes) -> bytes:
    settings = get_settings()
    user = settings.broker_gateway_user.strip() or "root"
    command = [
        "ssh",
        "-i",
        settings.broker_gateway_key.strip(),
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ConnectTimeout=10",
        f"{user}@{settings.broker_gateway_host.strip()}",
        "curl -fsS --max-time 20 -H Content-Type:application/json --data-binary @- http://127.0.0.1:8010/margins",
    ]
    try:
        completed = subprocess.run(
            command,
            input=payload,
            capture_output=True,
            timeout=30,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(_UNREAD) from exc
    if completed.returncode != 0 or not completed.stdout:
        raise OSError(_UNREAD)
    return completed.stdout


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
