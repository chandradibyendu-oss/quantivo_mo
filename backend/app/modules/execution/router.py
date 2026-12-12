from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import HTMLResponse

from app.core.deps import CorrelationId, CurrentPrincipal, Db, Principal, require_permission
from app.core.errors import AppError
from app.modules.audit.service import record
from app.modules.execution.buy_config import active_buy_config, save_buy_config
from app.modules.execution.schemas import FyersBuyConfigIn, FyersBuyConfigOut, FyersBuySymbolOut
from app.modules.execution.symbols import fyers_buy_symbol

router = APIRouter(tags=["execution"])
AdminReader = Annotated[Principal, Depends(require_permission("admin.feeds.read"))]
AdminWriter = Annotated[Principal, Depends(require_permission("admin.feeds.write"))]

_PLACE_HTML = Path(__file__).with_name("place.html")


def _config_out() -> FyersBuyConfigOut:
    cfg = active_buy_config()
    if cfg.broker == "kite_publisher":
        if cfg.configured:
            source = " (using Zerodha trading API key)" if cfg.kite_key_from_trading_app else ""
            detail = f"Zerodha Kite Publisher is active{source}. Scanner chips open Zerodha confirm basket in the app."
        else:
            detail = "Save the Kite Publisher API key (or Zerodha trading API key below) to enable Zerodha Buy."
    elif cfg.broker == "fyers_connect":
        if cfg.configured:
            detail = "Fyers Connect Buy is active. Scanner chips open Fyers Place in the app."
        else:
            detail = "Save the public Fyers Buy App ID (API Connect). Separate from quote login."
    elif cfg.broker == "kite_api":
        detail = (
            "Zerodha direct API mode is reserved for later — "
            "switch to Zerodha Kite Publisher or Fyers Connect to buy from the app."
        )
    else:
        detail = (
            "Fyers direct API mode is reserved for later — "
            "switch to Fyers Connect or Zerodha Kite Publisher to buy from the app."
        )
    return FyersBuyConfigOut(
        buy_app_id=cfg.active_key,
        mode=cfg.mode,
        configured=cfg.configured,
        detail=detail,
        broker=cfg.broker,
        fyers_buy_app_id=cfg.fyers_buy_app_id,
        kite_publisher_api_key=cfg.kite_publisher_api_key,
        kite_key_from_trading_app=cfg.kite_key_from_trading_app,
    )


@router.get("/api/v1/execution/fyers-buy", response_model=FyersBuyConfigOut)
def read_fyers_buy(principal: CurrentPrincipal) -> FyersBuyConfigOut:
    del principal
    return _config_out()


@router.get("/api/v1/execution/fyers-buy/symbol", response_model=FyersBuySymbolOut)
def read_fyers_buy_symbol(
    principal: CurrentPrincipal,
    symbol: str = Query(min_length=1, max_length=32),
    exchange: str = Query(default="NSE", min_length=2, max_length=8),
) -> FyersBuySymbolOut:
    del principal
    mapped = fyers_buy_symbol(exchange, symbol)
    return FyersBuySymbolOut(exchange=exchange.strip().upper(), symbol=symbol.strip().upper(), fyers_symbol=mapped)


@router.get("/api/v1/execution/fyers-place", response_class=HTMLResponse)
def fyers_place_bridge(
    app_id: str = Query(min_length=4, max_length=64),
    fyers_symbol: str = Query(min_length=4, max_length=64),
    quantity: int = Query(ge=1, le=100_000),
    order_type: str = Query(default="MARKET"),
    product: str = Query(default="INTRADAY"),
    price: float = Query(default=0),
    ltp: str = Query(default=""),
    label: str = Query(default=""),
    side: str = Query(default="BUY"),
) -> HTMLResponse:
    """Public HTML bridge for the in-app WebView. No secrets — public App ID only.

    The WebView must open this path with the same query string; place.html reads location.search.
    """
    del price, ltp, label  # HTML reads these from the URL query
    order = (order_type or "MARKET").strip().upper()
    prod = (product or "INTRADAY").strip().upper()
    side_norm = (side or "BUY").strip().upper()
    if side_norm not in {"BUY", "SELL"}:
        raise AppError(422, "invalid_fyers_place", "Side must be BUY or SELL.")
    if order not in {"MARKET", "LIMIT"}:
        raise AppError(422, "invalid_fyers_place", "Order type must be MARKET or LIMIT.")
    if prod not in {"INTRADAY", "CNC"}:
        raise AppError(422, "invalid_fyers_place", "Product must be INTRADAY or CNC.")
    cfg = active_buy_config()
    if cfg.mode != "connect" or cfg.broker not in {"fyers_connect", "kite_publisher"}:
        raise AppError(
            422,
            "fyers_place_unavailable",
            "Active Buy mode is direct API (not enabled yet). Switch to Zerodha Kite Publisher or Fyers Connect on Admin.",
        )
    if not cfg.configured:
        raise AppError(
            422,
            "fyers_buy_not_configured",
            "Save the active broker Buy key on Admin first.",
        )
    if cfg.active_key and app_id.strip() != cfg.active_key:
        raise AppError(422, "invalid_fyers_place", "Buy key does not match the active broker on Admin.")
    if not fyers_symbol.strip():
        raise AppError(422, "invalid_fyers_place", "Symbol is required.")
    if quantity < 1:
        raise AppError(422, "invalid_fyers_place", "Quantity must be at least 1.")
    html = _PLACE_HTML.read_text(encoding="utf-8")
    html = html.replace("__QUANTIVO_BUY_BROKER__", cfg.broker)
    return HTMLResponse(html)


@router.get("/api/v1/admin/fyers-buy", response_model=FyersBuyConfigOut)
def admin_read_fyers_buy(principal: AdminReader) -> FyersBuyConfigOut:
    del principal
    return _config_out()


@router.put("/api/v1/admin/fyers-buy", response_model=FyersBuyConfigOut)
def admin_save_fyers_buy(
    body: FyersBuyConfigIn,
    principal: AdminWriter,
    db: Db,
    correlation_id: CorrelationId,
) -> FyersBuyConfigOut:
    save_buy_config(
        body.buy_app_id,
        body.mode,
        broker=body.broker,
        kite_publisher_api_key=body.kite_publisher_api_key,
    )
    cfg = active_buy_config()
    record(
        db,
        action="execution.fyers_buy_saved",
        entity_type="fyers_buy",
        entity_id=None,
        payload={"configured": cfg.configured, "mode": cfg.mode, "broker": cfg.broker},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _config_out()
