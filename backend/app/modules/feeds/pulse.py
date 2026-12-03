"""One small file the scanner reader rewrites, so the API can see that it is alive.

The file holds counts and a clock. It does not hold a URL, a token, or a chat id.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path


def pulse_path() -> Path:
    return Path(__file__).resolve().parents[4] / ".quantivo" / "feed-pulse.json"


def write_pulse(
    moment: datetime,
    *,
    http_channels: int,
    http_unread: int,
    telegram: str,
    http_names: list[str] | None = None,
    desk_warning: str | None = None,
) -> None:
    path = pulse_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    warning = desk_warning.strip() if isinstance(desk_warning, str) and desk_warning.strip() else None
    path.write_text(
        json.dumps(
            {
                "at": moment.isoformat(),
                "http_channels": http_channels,
                "http_unread": http_unread,
                "http_names": [name for name in (http_names or []) if name.strip()],
                "telegram": telegram,
                "desk_warning": warning,
            }
        ),
        encoding="utf-8",
    )


def read_pulse() -> dict | None:
    path = pulse_path()
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("at"), str):
        return None
    return payload
