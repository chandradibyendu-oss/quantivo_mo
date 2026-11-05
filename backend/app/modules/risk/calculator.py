"""Quantity model.

The default quantity is floor(maximum rupee risk / per-share risk). A trader can
instead choose a fixed rupee amount, and the quantity is floor(that amount / trigger).
Either result is rounded down to the lot size and reduced by the optional caps.

Capital allocation is the cash set aside for the trade. It is not the numerator.
"""

from dataclasses import dataclass
from decimal import ROUND_FLOOR, Decimal

FORMULA = (
    "Suggested quantity = floor(maximum rupee risk / per-share risk), then rounded down to the "
    "lot size and capped by the quantity and exposure limits. Capital allocation is cash set "
    "aside for the trade, not the amount at risk."
)
AMOUNT_FORMULA = (
    "Suggested quantity = floor(fixed amount / trigger), then rounded down to the "
    "lot size and capped by the quantity and exposure limits. Capital set aside is not that amount."
)
FUNDS_NOTE = (
    "Another whole number of lots can be entered while the call can be confirmed. When Zerodha "
    "is signed in, the quantity is kept only if Zerodha shows enough margin. This build still "
    "does not send the order."
)


@dataclass(frozen=True)
class RiskInputs:
    side: str
    trigger_price: Decimal
    stop_loss: Decimal
    lot_size: int
    max_risk_inr: Decimal
    max_quantity: int | None
    max_exposure_inr: Decimal | None
    capital_allocation_inr: Decimal
    quantity_basis: str = "risk"
    trade_amount_inr: Decimal | None = None


@dataclass(frozen=True)
class RiskResult:
    ok: bool
    reason: str | None
    per_share_risk: Decimal | None
    quantity: int | None
    risk_amount: Decimal | None
    notional: Decimal | None


def _floor_to_lot(quantity: int, lot_size: int) -> int:
    if quantity < lot_size:
        return 0
    return quantity - (quantity % lot_size)


def quantity_refusal(requested: int, lot_size: int) -> str | None:
    """Refuse a quantity that is not a whole number of lots."""

    if lot_size < 1 or requested < lot_size or requested % lot_size != 0:
        return f"Quantity must be a whole number of lots of {lot_size}."
    return None


def formula_for(quantity_basis: str) -> str:
    """The sentence shown with the suggested quantity."""

    if quantity_basis == "amount":
        return AMOUNT_FORMULA
    return FORMULA


def inputs_from_profile(
    profile,
    *,
    side: str,
    trigger_price: Decimal,
    stop_loss: Decimal,
    lot_size: int,
) -> RiskInputs:
    """Build the calculator inputs from the saved profile."""

    amount = getattr(profile, "trade_amount_inr", None)
    return RiskInputs(
        side=side,
        trigger_price=trigger_price,
        stop_loss=stop_loss,
        lot_size=lot_size,
        max_risk_inr=Decimal(profile.max_risk_inr),
        max_quantity=profile.max_quantity,
        max_exposure_inr=(
            None if profile.max_exposure_inr is None else Decimal(profile.max_exposure_inr)
        ),
        capital_allocation_inr=Decimal(profile.capital_allocation_inr),
        quantity_basis=getattr(profile, "quantity_basis", None) or "risk",
        trade_amount_inr=None if amount is None else Decimal(amount),
    )


def calculate(inputs: RiskInputs) -> RiskResult:
    if inputs.trigger_price <= 0 or inputs.stop_loss <= 0:
        return RiskResult(False, "Prices must be positive.", None, None, None, None)
    if inputs.lot_size < 1:
        return RiskResult(False, "Lot size is invalid.", None, None, None, None)
    if inputs.side == "BUY" and inputs.stop_loss >= inputs.trigger_price:
        return RiskResult(
            False, "For a buy, the stop-loss must be below the trigger.", None, None, None, None
        )
    if inputs.side == "SELL" and inputs.stop_loss <= inputs.trigger_price:
        return RiskResult(
            False, "For a sell, the stop-loss must be above the trigger.", None, None, None, None
        )
    if inputs.side not in {"BUY", "SELL"}:
        return RiskResult(False, "Signal side is not supported.", None, None, None, None)

    per_share = abs(inputs.trigger_price - inputs.stop_loss)
    if per_share <= 0:
        return RiskResult(False, "Per-share risk must be greater than zero.", None, None, None, None)

    if inputs.quantity_basis == "amount":
        if inputs.trade_amount_inr is None or inputs.trade_amount_inr <= 0:
            return RiskResult(
                False, "Enter the fixed amount for each trade.", per_share, None, None, None
            )
        raw = int(
            (inputs.trade_amount_inr / inputs.trigger_price).to_integral_value(rounding=ROUND_FLOOR)
        )
    else:
        raw = int((inputs.max_risk_inr / per_share).to_integral_value(rounding=ROUND_FLOOR))
    quantity = _floor_to_lot(raw, inputs.lot_size)
    if inputs.max_quantity is not None:
        quantity = min(quantity, _floor_to_lot(inputs.max_quantity, inputs.lot_size))
    if inputs.max_exposure_inr is not None:
        exposure_qty = int(
            (inputs.max_exposure_inr / inputs.trigger_price).to_integral_value(rounding=ROUND_FLOOR)
        )
        quantity = min(quantity, _floor_to_lot(exposure_qty, inputs.lot_size))
    if quantity < inputs.lot_size:
        lot_loss = (per_share * inputs.lot_size).quantize(Decimal("0.01"))
        if raw < inputs.lot_size and inputs.quantity_basis == "amount":
            lot_cost = (inputs.trigger_price * inputs.lot_size).quantize(Decimal("0.01"))
            reason = f"One lot costs ₹{format(lot_cost, 'f')}, which is more than the fixed amount."
        elif raw < inputs.lot_size:
            reason = (
                f"One lot would lose ₹{format(lot_loss, 'f')}, which is more than the maximum risk."
            )
        else:
            reason = "Risk limits do not allow the minimum tradable quantity."
        return RiskResult(False, reason, per_share, 0, None, None)
    return RiskResult(
        True,
        None,
        per_share,
        quantity,
        per_share * quantity,
        inputs.trigger_price * quantity,
    )
