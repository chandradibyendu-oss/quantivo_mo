"""Ask the egress to look up a tag, and place only when that tag is absent.

The probe still refuses while live trading is off. A refusal does not place
and does not create a broker order. The access token is not logged.
"""

from __future__ import annotations

import json
import subprocess

from app.core.config import get_settings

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
        raw = (runner or _ssh)(path, payload)
        return _split(raw)
    except (OSError, subprocess.TimeoutExpired, TimeoutError, UnicodeError, json.JSONDecodeError):
        raise OSError(_UNREAD) from None


def _ssh(path: str, payload: bytes) -> bytes:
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
        "ConnectTimeout=8",
        f"{user}@{settings.broker_gateway_host.strip()}",
        "curl -sS --max-time 12 -H Content-Type:application/json "
        "--data-binary @- -w $'\\n%{http_code}' "
        + _PATHS[path],
    ]
    try:
        completed = subprocess.run(
            command,
            input=payload,
            capture_output=True,
            timeout=20,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(_UNREAD) from exc
    if not completed.stdout:
        raise OSError(_UNREAD)
    return completed.stdout


def _split(raw: bytes) -> tuple[int, dict]:
    text = raw.decode().strip()
    head, _, code = text.rpartition("\n")
    if not code.isdigit():
        raise OSError(_UNREAD)
    body = json.loads(head or "{}")
    if not isinstance(body, dict):
        raise OSError(_UNREAD)
    return int(code), body
