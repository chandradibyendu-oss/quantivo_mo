"""Public Fyers Buy App ID and execution mode live in the server environment.

Separate from quote login (FYERS_APP_ID / secret / tokens). No secrets on this path.
"""

from __future__ import annotations

import os
import re
import threading
from pathlib import Path
from typing import Literal

from app.core.config import get_settings
from app.core.errors import AppError

ENV_PATH = Path(__file__).resolve().parents[3] / ".env"
_KEYS = ("FYERS_BUY_APP_ID", "FYERS_EXECUTION_MODE")
_APP_ID = re.compile(r"^[A-Za-z0-9-]{4,64}$")
_MODES = frozenset({"connect", "api"})
_LOCK = threading.Lock()

ExecutionMode = Literal["connect", "api"]


def buy_status() -> tuple[str, ExecutionMode, bool]:
    settings = get_settings()
    app_id = settings.fyers_buy_app_id.strip()
    mode = _mode(settings.fyers_execution_mode)
    return app_id, mode, bool(app_id)


def save_buy_config(
    buy_app_id: str,
    mode: str = "connect",
    *,
    env_file: Path | None = None,
    apply: bool = True,
) -> None:
    cleaned = buy_app_id.strip()
    if cleaned and _APP_ID.fullmatch(cleaned) is None:
        raise AppError(
            422,
            "invalid_fyers_buy_config",
            "Enter the public Fyers App ID used for API Connect Buy.",
        )
    chosen_mode = mode.strip().lower() or "connect"
    if chosen_mode not in _MODES:
        raise AppError(
            422,
            "invalid_fyers_buy_config",
            "Execution mode must be connect or api.",
        )
    path = ENV_PATH if env_file is None else env_file
    _commit(
        path,
        {
            "FYERS_BUY_APP_ID": cleaned or None,
            "FYERS_EXECUTION_MODE": chosen_mode,
        },
        apply=apply,
    )


def _mode(raw: str) -> ExecutionMode:
    value = (raw or "connect").strip().lower()
    if value == "api":
        return "api"
    return "connect"


def _commit(path: Path, updates: dict[str, str | None], *, apply: bool) -> None:
    with _LOCK:
        _write(path, updates)
        if apply:
            for key, value in updates.items():
                os.environ[key] = value or ""
            get_settings.cache_clear()


def _write(path: Path, updates: dict[str, str | None]) -> None:
    original = path.read_text(encoding="utf-8") if path.is_file() else ""
    newline = "\r\n" if "\r\n" in original else "\n"
    seen: set[str] = set()
    rewritten: list[str] = []
    for line in original.splitlines():
        key = _env_key(line)
        if key is None or key not in updates:
            rewritten.append(line)
            continue
        if key in seen:
            continue
        seen.add(key)
        rewritten.append(_line(key, updates[key]))
    for key, value in updates.items():
        if key not in seen:
            rewritten.append(_line(key, value))
    body = newline.join(rewritten)
    if body and not body.endswith(newline):
        body += newline
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_text(body, encoding="utf-8")
    os.replace(temporary, path)


def _line(key: str, value: str | None) -> str:
    if value is None:
        return f"# {key}="
    return f"{key}={value}"


def _env_key(line: str) -> str | None:
    stripped = line.strip()
    if stripped.startswith("#"):
        stripped = stripped[1:].strip()
    if "=" not in stripped:
        return None
    key = stripped.split("=", 1)[0].strip()
    if key in _KEYS:
        return key
    return None
