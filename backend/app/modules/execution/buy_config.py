"""Public Buy execution config (Fyers Connect or Zerodha Kite Publisher) in server env.

Only one Buy option is active at any point. Separate from quote login. No secrets on this path.
"""

from __future__ import annotations

import os
import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from app.core.config import get_settings
from app.core.errors import AppError

ENV_PATH = Path(__file__).resolve().parents[3] / ".env"
_KEYS = ("FYERS_BUY_APP_ID", "FYERS_EXECUTION_MODE", "BUY_BROKER", "KITE_PUBLISHER_API_KEY")
_APP_ID = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_MODES = frozenset({"connect", "api"})
_BROKERS = frozenset({"fyers_connect", "kite_publisher", "fyers_api", "kite_api"})
_LOCK = threading.Lock()

ExecutionMode = Literal["connect", "api"]
BuyBroker = Literal["fyers_connect", "kite_publisher", "fyers_api", "kite_api"]


@dataclass(frozen=True)
class ActiveBuyConfig:
    broker: BuyBroker
    mode: ExecutionMode
    active_key: str
    configured: bool
    fyers_buy_app_id: str
    kite_publisher_api_key: str
    kite_key_from_trading_app: bool


def active_buy_config() -> ActiveBuyConfig:
    settings = get_settings()
    fyers_key = settings.fyers_buy_app_id.strip()
    raw_kite_pub = settings.kite_publisher_api_key.strip()
    trading_kite = settings.kite_api_key.strip()
    effective_kite = raw_kite_pub or trading_kite
    kite_from_trading = bool(not raw_kite_pub and trading_kite)
    broker = _broker(settings.buy_broker, settings.fyers_execution_mode)
    mode: ExecutionMode = "api" if broker in {"fyers_api", "kite_api"} else "connect"
    if broker == "kite_publisher":
        active_key = effective_kite
        configured = bool(effective_kite)
    elif broker == "fyers_connect":
        active_key = fyers_key
        configured = bool(fyers_key)
    elif broker == "kite_api":
        active_key = effective_kite
        configured = False
    else:
        active_key = fyers_key
        configured = False
    return ActiveBuyConfig(
        broker=broker,
        mode=mode,
        active_key=active_key,
        configured=configured,
        fyers_buy_app_id=fyers_key,
        kite_publisher_api_key=effective_kite,
        kite_key_from_trading_app=kite_from_trading,
    )


def buy_status() -> tuple[str, ExecutionMode, bool]:
    cfg = active_buy_config()
    return cfg.active_key, cfg.mode, cfg.configured


def save_buy_config(
    buy_app_id: str = "",
    mode: str = "connect",
    *,
    broker: str | None = None,
    kite_publisher_api_key: str | None = None,
    env_file: Path | None = None,
    apply: bool = True,
) -> None:
    cleaned_fyers = buy_app_id.strip()
    if cleaned_fyers and _APP_ID.fullmatch(cleaned_fyers) is None:
        raise AppError(
            422,
            "invalid_fyers_buy_config",
            "Enter the public Fyers App ID used for API Connect Buy.",
        )
    cleaned_kite = (kite_publisher_api_key or "").strip()
    if cleaned_kite and _APP_ID.fullmatch(cleaned_kite) is None:
        raise AppError(
            422,
            "invalid_fyers_buy_config",
            "Enter a valid Zerodha Kite Publisher API key.",
        )
    chosen_mode = mode.strip().lower() or "connect"
    if chosen_mode not in _MODES:
        raise AppError(
            422,
            "invalid_fyers_buy_config",
            "Execution mode must be connect or api.",
        )
    if broker is None:
        chosen_broker: BuyBroker = "fyers_api" if chosen_mode == "api" else "fyers_connect"
    else:
        raw_broker = broker.strip().lower()
        if raw_broker not in _BROKERS:
            raise AppError(
                422,
                "invalid_fyers_buy_config",
                "Buy broker must be fyers_connect, kite_publisher, fyers_api, or kite_api.",
            )
        chosen_broker = raw_broker  # type: ignore[assignment]
        chosen_mode = "api" if chosen_broker in {"fyers_api", "kite_api"} else "connect"

    updates: dict[str, str | None] = {
        "BUY_BROKER": chosen_broker,
        "FYERS_EXECUTION_MODE": chosen_mode,
        "FYERS_BUY_APP_ID": cleaned_fyers or None,
    }
    if kite_publisher_api_key is not None:
        updates["KITE_PUBLISHER_API_KEY"] = cleaned_kite or None

    path = ENV_PATH if env_file is None else env_file
    _commit(path, updates, apply=apply)


def _broker(raw_broker: str, raw_mode: str) -> BuyBroker:
    value = (raw_broker or "").strip().lower()
    if value in _BROKERS:
        return value  # type: ignore[return-value]
    if (raw_mode or "").strip().lower() == "api":
        return "fyers_api"
    return "fyers_connect"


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
