from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.core.deps import Db, Principal, require_permission
from app.modules.watchlist.schemas import WatchListOut, WatchPinIn, WatchPinOut
from app.modules.watchlist.service import list_pins, list_watch, pin_stock, unpin_stock

router = APIRouter(prefix="/api/v1", tags=["watchlist"])
Reader = Annotated[Principal, Depends(require_permission("signals.read"))]


@router.get("/watchlist", response_model=WatchListOut)
def read_watchlist(principal: Reader, db: Db) -> WatchListOut:
    return list_watch(db, principal.user.id)


@router.get("/watchlist/pins", response_model=list[WatchPinOut])
def read_pins(principal: Reader, db: Db) -> list[WatchPinOut]:
    return list_pins(db, principal.user.id)


@router.put("/watchlist", response_model=WatchPinOut)
def add_pin(body: WatchPinIn, principal: Reader, db: Db) -> WatchPinOut:
    return pin_stock(db, principal.user.id, body.symbol, body.exchange)


@router.delete("/watchlist", status_code=204)
def remove_pin(symbol: str, exchange: str, principal: Reader, db: Db) -> Response:
    unpin_stock(db, principal.user.id, symbol, exchange)
    return Response(status_code=204)
