from pydantic import BaseModel, Field

from app.modules.signals.schemas import SignalCard


class WatchPinIn(BaseModel):
    symbol: str = Field(min_length=1, max_length=32)
    exchange: str = Field(min_length=3, max_length=16)


class WatchPinOut(BaseModel):
    symbol: str
    exchange: str


class WatchItem(BaseModel):
    symbol: str
    exchange: str
    pinned: bool
    saved_today: bool
    saved_side: str | None = None
    scanners: list[str]
    call: SignalCard | None = None


class WatchListOut(BaseModel):
    items: list[WatchItem]
