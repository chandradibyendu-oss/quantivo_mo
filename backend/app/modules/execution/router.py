from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import HTMLResponse

from app.core.deps import CorrelationId, CurrentPrincipal, Db, Principal, require_permission
from app.core.errors import AppError
from app.modules.audit.service import record
from app.modules.execution.buy_config import buy_status, save_buy_config
from app.modules.execution.schemas import FyersBuyConfigIn, FyersBuyConfigOut, FyersBuySymbolOut
from app.modules.execution.symbols import fyers_buy_symbol

router = APIRouter(tags=["execution"])
AdminReader = Annotated[Principal, Depends(require_permission("admin.feeds.read"))]
AdminWriter = Annotated[Principal, Depends(require_permission("admin.feeds.write"))]

_PLACE_HTML = Path(__file__).with_name("place.html")


def _config_out() -> FyersBuyConfigOut:
    app_id, mode, configured = buy_status()
    if mode == "api":
        detail = (
            "Execution mode is api (server place). That path is not available yet — "
            "switch to connect to use Fyers Place."
        )
    elif configured:
        detail = "API Connect Buy is ready. Scanner chips open Fyers Place in the app."
    else:
        detail = "Save the public Fyers Buy App ID (API Connect). Separate from quote login."
    return FyersBuyConfigOut(
        buy_app_id=app_id,
        mode=mode,
        configured=configured,
        detail=detail,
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
    saved, mode, configured = buy_status()
    if mode != "connect":
        raise AppError(
            422,
            "fyers_place_unavailable",
            "Execution mode is not connect. Fyers Place is not available.",
        )
    if not configured:
        raise AppError(422, "fyers_buy_not_configured", "Save the Fyers Buy App ID on Admin first.")
    if saved and app_id.strip() != saved:
        raise AppError(422, "invalid_fyers_place", "Buy App ID does not match Admin.")
    if not fyers_symbol.strip():
        raise AppError(422, "invalid_fyers_place", "Fyers symbol is required.")
    if quantity < 1:
        raise AppError(422, "invalid_fyers_place", "Quantity must be at least 1.")
    return HTMLResponse(_PLACE_HTML.read_text(encoding="utf-8"))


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
    save_buy_config(body.buy_app_id, body.mode)
    record(
        db,
        action="execution.fyers_buy_saved",
        entity_type="fyers_buy",
        entity_id=None,
        payload={"configured": bool(body.buy_app_id.strip()), "mode": body.mode},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _config_out()
