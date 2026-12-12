from typing import Literal

from pydantic import BaseModel, Field

BuyBroker = Literal["fyers_connect", "kite_publisher", "fyers_api", "kite_api"]


class FyersBuyConfigIn(BaseModel):
    buy_app_id: str = ""
    mode: Literal["connect", "api"] = "connect"
    broker: BuyBroker | None = None
    kite_publisher_api_key: str | None = None


class FyersBuyConfigOut(BaseModel):
    buy_app_id: str = ""
    mode: Literal["connect", "api"] = "connect"
    configured: bool = False
    detail: str = ""
    broker: BuyBroker = "fyers_connect"
    fyers_buy_app_id: str = ""
    kite_publisher_api_key: str = ""
    kite_key_from_trading_app: bool = False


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
