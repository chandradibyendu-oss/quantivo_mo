from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends

from app.core.deps import CorrelationId, Db, Principal, require_permission
from app.core.errors import AppError
from app.modules.scanners.channels import (
    default_product_for,
    preference_map,
    set_preference,
    set_registration,
    trader_channels,
)
from app.modules.scanners.models import SourceChannel
from app.modules.scanners.schemas import (
    ActivationOut,
    PreferenceIn,
    RegistrationIn,
    ScannerOut,
    TraderChannelOut,
)
from app.modules.scanners.service import list_catalogue
from app.modules.subscriptions.service import (
    activate_for_development,
    entitled_scanner_ids,
    is_entitled,
)

router = APIRouter(prefix="/api/v1", tags=["scanners"])
Reader = Annotated[Principal, Depends(require_permission("scanners.read"))]
Activator = Annotated[Principal, Depends(require_permission("subscriptions.activate"))]


@router.get("/scanners", response_model=list[ScannerOut])
def scanners(principal: Reader, db: Db) -> list[ScannerOut]:
    return list_catalogue(db, principal.user.id)


def _channel_out(
    channel: SourceChannel, registered: bool, default_product: str | None = None
) -> TraderChannelOut:
    return TraderChannelOut(
        id=channel.id,
        scanner_id=channel.scanner_id,
        name=channel.name,
        segment=channel.segment,
        registered=registered,
        default_product=default_product,  # type: ignore[arg-type]
    )


@router.get("/source-channels", response_model=list[TraderChannelOut])
def source_channels(
    principal: Reader, db: Db, scanner_id: UUID | None = None
) -> list[TraderChannelOut]:
    entitled = entitled_scanner_ids(db, principal.user.id)
    if not entitled:
        raise AppError(
            403,
            "entitlement_required",
            "Activate this scanner before reading its channels.",
        )
    if scanner_id is not None and scanner_id not in entitled:
        raise AppError(
            403,
            "entitlement_required",
            "Activate this scanner before reading its channels.",
        )
    chosen = [scanner_id] if scanner_id is not None else entitled
    collected: list[tuple[SourceChannel, bool]] = []
    for chosen_id in chosen:
        collected.extend(
            trader_channels(db, user_id=principal.user.id, scanner_id=chosen_id)
        )
    prefs = preference_map(
        db,
        user_id=principal.user.id,
        channel_ids=[channel.id for channel, _registered in collected],
    )
    return [
        _channel_out(channel, registered, prefs.get(channel.id))
        for channel, registered in collected
    ]


@router.put("/source-channels/{channel_id}/registration", response_model=TraderChannelOut)
def registration(
    channel_id: UUID,
    body: RegistrationIn,
    principal: Reader,
    db: Db,
    correlation_id: CorrelationId,
) -> TraderChannelOut:
    channel = db.get(SourceChannel, channel_id)
    entitled = channel is not None and channel.status == "active"
    if entitled and not is_entitled(db, principal.user.id, channel.scanner_id):
        entitled = False
    if not entitled or channel is None:
        raise AppError(404, "channel_not_found", "That source channel is not in the catalogue.")
    saved = set_registration(
        db,
        user_id=principal.user.id,
        scanner_id=channel.scanner_id,
        channel_id=channel_id,
        active=body.active,
        correlation_id=correlation_id,
    )
    return _channel_out(
        saved,
        body.active,
        default_product_for(db, user_id=principal.user.id, channel_id=saved.id),
    )


@router.put("/source-channels/{channel_id}/preferences", response_model=TraderChannelOut)
def preferences(
    channel_id: UUID,
    body: PreferenceIn,
    principal: Reader,
    db: Db,
    correlation_id: CorrelationId,
) -> TraderChannelOut:
    channel = db.get(SourceChannel, channel_id)
    if channel is None or channel.status != "active":
        raise AppError(404, "channel_not_found", "That source channel is not in the catalogue.")
    if not is_entitled(db, principal.user.id, channel.scanner_id):
        raise AppError(403, "not_entitled", "Activate the scanner before saving channel preferences.")
    saved = set_preference(
        db,
        user_id=principal.user.id,
        channel_id=channel_id,
        default_product=body.default_product,
        correlation_id=correlation_id,
    )
    registered = next(
        (
            is_registered
            for item, is_registered in trader_channels(
                db, user_id=principal.user.id, scanner_id=channel.scanner_id
            )
            if item.id == channel.id
        ),
        False,
    )
    return _channel_out(channel, registered, saved.default_product)


@router.post("/scanners/{scanner_id}/activate", response_model=ActivationOut)
def activate(
    scanner_id: UUID,
    principal: Activator,
    db: Db,
    correlation_id: CorrelationId,
) -> ActivationOut:
    subscription, entitlement = activate_for_development(
        db,
        user_id=principal.user.id,
        scanner_id=scanner_id,
        correlation_id=correlation_id,
    )
    return ActivationOut(
        subscription_id=subscription.id,
        entitlement_id=entitlement.id,
        status=subscription.status,
        activation_method=subscription.activation_method,
        payment_status=None,
    )
