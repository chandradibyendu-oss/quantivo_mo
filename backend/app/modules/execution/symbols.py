"""Map NSE cash tickers to Fyers API Connect symbols."""

from __future__ import annotations

from app.modules.quotes.fyers import fyers_code


def fyers_buy_symbol(exchange: str, symbol: str) -> str | None:
    """Return e.g. NSE:SBIN-EQ, or None when the name is not a cash Connect symbol."""
    return fyers_code(exchange, symbol)
