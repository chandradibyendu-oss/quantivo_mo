from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from app.core.deps import CorrelationId, Db, Principal, require_permission
from app.core.errors import AppError
from app.modules.audit.service import record
from app.modules.desk_ops import quantivo as quantivo_ops
from app.modules.quotes.credentials import (
    clear_fyers_credentials,
    clear_fyers_session,
    save_fyers_app,
)
from app.modules.quotes.schemas import (
    FyersConfigIn,
    FyersConfigOut,
    FyersConnectIn,
    FyersConnectOut,
    QuantivoDeskOut,
    QuantivoGapRepairOut,
)
from app.modules.quotes.session import begin_login, complete_login, fyers_status

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])
Reader = Annotated[Principal, Depends(require_permission("admin.feeds.read"))]
Writer = Annotated[Principal, Depends(require_permission("admin.feeds.write"))]

_CONNECTED = """<!DOCTYPE html>
<html><body><p>Fyers is connected. Close this window and return to Admin.</p></body></html>
"""
_FAILED = """<!DOCTYPE html>
<html><body><p>Fyers did not connect. Return to Admin and sign in again.</p></body></html>
"""


def _status() -> FyersConfigOut:
    current = fyers_status()
    return FyersConfigOut(
        configured=current.configured,
        app_saved=current.app_saved,
        connected=current.connected,
        app_id=current.app_id,
        client_id=current.client_id,
        totp_saved=current.totp_saved,
        refresh_until=current.refresh_until,
        detail=current.detail,
    )


@router.get("/fyers", response_model=FyersConfigOut)
def read_fyers(principal: Reader) -> FyersConfigOut:
    del principal
    return _status()


@router.put("/fyers", response_model=FyersConfigOut)
def update_fyers(
    body: FyersConfigIn,
    principal: Writer,
    db: Db,
    correlation_id: CorrelationId,
) -> FyersConfigOut:
    save_fyers_app(
        body.app_id,
        body.app_secret,
        body.pin,
        body.redirect_uri,
        client_id=body.client_id,
        totp_key=body.totp_key,
    )
    record(
        db,
        action="quotes.fyers_saved",
        entity_type="quote_feed",
        entity_id=None,
        payload={
            "app_saved": True,
            "morning_login": bool(body.client_id.strip() and body.totp_key.strip()),
        },
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _status()


@router.post("/fyers/connect", response_model=FyersConnectOut)
def connect_fyers(principal: Writer, body: FyersConnectIn | None = None) -> FyersConnectOut:
    return_to = "" if body is None else body.return_to
    return FyersConnectOut(url=begin_login(str(principal.user.id), return_to=return_to))


@router.get("/fyers/callback", response_class=HTMLResponse, response_model=None)
def fyers_callback(
    db: Db,
    correlation_id: CorrelationId,
    auth_code: str = "",
    state: str = "",
) -> HTMLResponse | RedirectResponse:
    try:
        user_id, refresh_end, return_to = complete_login(state, auth_code)
    except AppError:
        return HTMLResponse(_FAILED, status_code=400)
    record(
        db,
        action="quotes.fyers_connected",
        entity_type="quote_feed",
        entity_id=None,
        payload={"connected": True, "refresh_until": refresh_end.date().isoformat()},
        actor_user_id=UUID(user_id),
        correlation_id=correlation_id,
    )
    if return_to:
        return RedirectResponse(return_to, status_code=303)
    return HTMLResponse(_CONNECTED)


@router.post("/fyers/disconnect", response_model=FyersConfigOut)
def disconnect_fyers(
    principal: Writer,
    db: Db,
    correlation_id: CorrelationId,
) -> FyersConfigOut:
    clear_fyers_session()
    record(
        db,
        action="quotes.fyers_disconnected",
        entity_type="quote_feed",
        entity_id=None,
        payload={"connected": False, "app_saved": True},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _status()


@router.delete("/fyers", response_model=FyersConfigOut)
def remove_fyers(
    principal: Writer,
    db: Db,
    correlation_id: CorrelationId,
) -> FyersConfigOut:
    clear_fyers_credentials()
    record(
        db,
        action="quotes.fyers_cleared",
        entity_type="quote_feed",
        entity_id=None,
        payload={"configured": False},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _status()


def _quantivo_desk(payload: dict) -> QuantivoDeskOut:
    gap = payload.get("gap_repair") if isinstance(payload.get("gap_repair"), dict) else {}
    return QuantivoDeskOut(
        ops_base_url=str(payload.get("ops_base_url") or ""),
        session_active=bool(payload.get("session_active")),
        totp_ready=bool(payload.get("totp_ready")),
        totp_blocked=bool(payload.get("totp_blocked")),
        totp_blocked_until=payload.get("totp_blocked_until"),
        access_until=payload.get("access_until"),
        detail=str(payload.get("detail") or ""),
        last_error=payload.get("last_error"),
        gap_repair=QuantivoGapRepairOut(
            running=bool(gap.get("running")),
            started_at=gap.get("started_at"),
            finished_at=gap.get("finished_at"),
            ok=gap.get("ok"),
            detail=gap.get("detail"),
            success_count=gap.get("success_count"),
            failed_count=gap.get("failed_count"),
            already_present_count=gap.get("already_present_count"),
        ),
    )


@router.get("/quantivo-desk", response_model=QuantivoDeskOut)
def read_quantivo_desk(principal: Reader, db: Db) -> QuantivoDeskOut:
    del principal
    return _quantivo_desk(quantivo_ops.fetch_status(db))


@router.post("/quantivo-desk/sign-in", response_model=QuantivoDeskOut)
def sign_in_quantivo_desk(
    principal: Writer,
    db: Db,
    correlation_id: CorrelationId,
) -> QuantivoDeskOut:
    payload = quantivo_ops.mint_session(db)
    record(
        db,
        action="quantivo.desk_sign_in",
        entity_type="quantivo_desk",
        entity_id=None,
        payload={"session_active": bool(payload.get("session_active"))},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _quantivo_desk(payload)


@router.post("/quantivo-desk/gap-repair", response_model=QuantivoDeskOut)
def repair_quantivo_desk(
    principal: Writer,
    db: Db,
    correlation_id: CorrelationId,
) -> QuantivoDeskOut:
    payload = quantivo_ops.start_gap_repair(db)
    record(
        db,
        action="quantivo.desk_gap_repair",
        entity_type="quantivo_desk",
        entity_id=None,
        payload={"running": bool((payload.get("gap_repair") or {}).get("running"))},
        actor_user_id=principal.user.id,
        correlation_id=correlation_id,
    )
    return _quantivo_desk(payload)
