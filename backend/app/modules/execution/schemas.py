from typing import Literal

from pydantic import BaseModel, Field


class FyersBuyConfigIn(BaseModel):
    buy_app_id: str = ""
    mode: Literal["connect", "api"] = "connect"


class FyersBuyConfigOut(BaseModel):
    buy_app_id: str = ""
    mode: Literal["connect", "api"] = "connect"
    configured: bool = False
    detail: str = ""


class FyersBuySymbolOut(BaseModel):
    exchange: str
    symbol: str
    fyers_symbol: str | None = None


class FyersBuyPlaceQuery(BaseModel):
    app_id: str = Field(min_length=4, max_length=64)
    fyers_symbol: str = Field(min_length=4, max_length=64)
    quantity: int = Field(ge=1, le=100_000)
    order_type: Literal["MARKET", "LIMIT"] = "MARKET"
    product: Literal["INTRADAY", "CNC"] = "INTRADAY"
    price: float = 0
