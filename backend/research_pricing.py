"""Server-side price calculation for TFD Research Desk subscriptions.

The browser's price is NEVER trusted — the order amount sent to Cashfree is always
computed here from plan id + billing period + coupon. Keep in sync with
frontend/public/research/assets/js/config.js (PLANS / BILLING / COUPONS / GST).
"""
import math
from typing import Optional


def _js_round(x: float) -> int:
    """JavaScript Math.round semantics (half rounds up) so server == browser."""
    return int(math.floor(x + 0.5))

GST_RATE = 0.18

# plan id -> (daily price, monthly price, display name)
PLANS = {
    "swing":    (399, 5999,  "Swing Research"),
    "intraday": (499, 7999,  "Intraday Research"),
    "options":  (699, 9999,  "Index Options"),
    "combo":    (999, 14999, "Complete Combo"),
}
# months -> discount (0 = daily plan)
BILLING_DISCOUNT = {0: 0.0, 1: 0.0, 3: 0.10, 6: 0.20}

# code -> (type, value, min_fee)
COUPONS = {
    "WELCOME10": ("pct", 10, 0),
    "TFD500": ("flat", 500, 5999),
}


class PricingError(ValueError):
    pass


def compute_price(plan_id: str, months: int, coupon_code: Optional[str] = None) -> dict:
    if plan_id not in PLANS:
        raise PricingError("Unknown plan")
    if months not in BILLING_DISCOUNT:
        raise PricingError("Unknown billing period")
    daily_price, monthly_price, name = PLANS[plan_id]
    daily = months == 0
    if daily:
        full = fee = daily_price
    else:
        full = monthly_price * months
        disc = BILLING_DISCOUNT[months]
        fee = _js_round(full * (1 - disc) / 100) * 100 - 1 if disc else full

    coupon_off = 0
    applied = None
    code = (coupon_code or "").strip().upper()
    if code:
        c = COUPONS.get(code)
        if not c:
            raise PricingError("This coupon code is not valid.")
        if daily:
            raise PricingError("Coupons are not valid on daily plans.")
        ctype, value, min_fee = c
        if min_fee and fee < min_fee:
            raise PricingError(f"This coupon needs a minimum fee of Rs {min_fee}.")
        coupon_off = _js_round(fee * value / 100) if ctype == "pct" else min(value, fee)
        applied = code

    net = fee - coupon_off
    gst = _js_round(net * GST_RATE)
    total = net + gst
    return {
        "plan_id": plan_id, "plan_name": name, "months": months, "daily": daily,
        "fee": fee, "coupon": applied, "coupon_off": coupon_off,
        "net": net, "gst": gst, "total": total,
    }


def instalment_amounts(total: int, count: int = 3) -> list[int]:
    """Split like the browser: equal parts, last one takes the rounding remainder."""
    part = _js_round(total / count)
    return [part] * (count - 1) + [total - part * (count - 1)]
