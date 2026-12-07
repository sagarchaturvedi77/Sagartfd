"""Cashfree client dedicated to TFD Research Desk.

Uses RESEARCH_CASHFREE_APP_ID / RESEARCH_CASHFREE_SECRET_KEY / RESEARCH_CASHFREE_ENV when set, so research can be
tested in Cashfree *sandbox* without touching the production keys the internship/certificate payments use. If the
RESEARCH_* variables are absent it falls back to the shared CASHFREE_* ones (same account).
Covers: PG orders (pay in full) and Subscriptions (UPI AutoPay / eNACH / card mandates, merchant-raised charges).
"""
import base64
import hashlib
import hmac
import os
from typing import Optional

import httpx

ORDERS_API_VERSION = "2023-08-01"
SUBS_API_VERSION = "2026-01-01"


class CashfreeError(Exception):
    pass


def _creds() -> tuple[str, str, str]:
    r_app, r_sec = os.environ.get("RESEARCH_CASHFREE_APP_ID", ""), os.environ.get("RESEARCH_CASHFREE_SECRET_KEY", "")
    if r_app and r_sec:
        # dedicated research keys: default to sandbox unless explicitly production (fail safe)
        return r_app, r_sec, os.environ.get("RESEARCH_CASHFREE_ENV", "sandbox").strip().lower()
    return os.environ.get("CASHFREE_APP_ID", ""), os.environ.get("CASHFREE_SECRET_KEY", ""), os.environ.get("CASHFREE_ENV", "sandbox").strip().lower()


def env() -> str:
    return "production" if _creds()[2] == "production" else "sandbox"


def configured() -> bool:
    a, s, _ = _creds()
    return bool(a and s)


def _base() -> str:
    return "https://api.cashfree.com/pg" if env() == "production" else "https://sandbox.cashfree.com/pg"


async def _call(method: str, path: str, body: Optional[dict] = None, version: str = ORDERS_API_VERSION, ok=(200, 201)) -> dict:
    app, sec, _ = _creds()
    if not (app and sec):
        raise CashfreeError("Cashfree is not configured")
    headers = {"x-client-id": app, "x-client-secret": sec, "x-api-version": version, "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=30.0) as cli:
        resp = await cli.request(method, f"{_base()}{path}", headers=headers, json=body)
    if resp.status_code not in ok:
        raise CashfreeError(f"Cashfree {method} {path} failed {resp.status_code}: {resp.text[:400]}")
    return resp.json() if resp.content else {}


# ---- orders (pay in full) ----
async def create_order(order_id: str, amount: float, customer_id: str, phone: str, email: Optional[str], return_url: str, notify_url: str, note: str = "") -> dict:
    body = {"order_id": order_id, "order_amount": round(amount, 2), "order_currency": "INR",
            "customer_details": {"customer_id": customer_id, "customer_phone": phone, **({"customer_email": email} if email else {})},
            "order_meta": {"return_url": return_url, "notify_url": notify_url}}
    if note:
        body["order_note"] = note
    return await _call("POST", "/orders", body)


async def create_refund(order_id: str, refund_id: str, amount: float, note: str = "") -> dict:
    """Refund (part of) a paid order to the original payment source. refund_id must be unique per refund."""
    return await _call("POST", f"/orders/{order_id}/refunds", {"refund_amount": round(amount, 2), "refund_id": refund_id, "refund_note": note[:100] or "Refund"}, ok=(200, 201))


async def get_order(order_id: str) -> dict:
    return await _call("GET", f"/orders/{order_id}", ok=(200,))


# ---- subscriptions (AutoPay) ----
async def create_subscription(subscription_id: str, name: str, phone: str, email: str, plan_name: str, max_amount: int,
                              return_url: str, expiry_iso: str, tags: Optional[dict] = None, auth_amount: int = 1, auth_refund: bool = True) -> dict:
    body = {
        "subscription_id": subscription_id,
        "customer_details": {"customer_name": name[:100], "customer_phone": phone, "customer_email": email},
        "plan_details": {"plan_name": plan_name[:40], "plan_type": "ON_DEMAND", "plan_currency": "INR", "plan_max_amount": int(max_amount),
                         "plan_note": "TFD Research Desk"},
        "authorization_details": {"authorization_amount": int(auth_amount), "authorization_amount_refund": bool(auth_refund), "payment_methods": ["upi", "card", "enach"]},
        "subscription_meta": {"return_url": return_url, "notification_channel": ["EMAIL", "SMS"]},
        "subscription_expiry_time": expiry_iso,
    }
    if tags:
        body["subscription_tags"] = tags
    return await _call("POST", "/subscriptions", body, SUBS_API_VERSION)


async def get_subscription(subscription_id: str) -> dict:
    return await _call("GET", f"/subscriptions/{subscription_id}", version=SUBS_API_VERSION, ok=(200,))


async def raise_charge(subscription_id: str, payment_id: str, amount: float, schedule_date_iso: str, remarks: str = "") -> dict:
    body = {"subscription_id": subscription_id, "payment_id": payment_id, "payment_type": "CHARGE",
            "payment_amount": round(amount, 2), "payment_schedule_date": schedule_date_iso}
    if remarks:
        body["payment_remarks"] = remarks[:100]
    return await _call("POST", "/subscriptions/pay", body, SUBS_API_VERSION)


async def manage_subscription(subscription_id: str, action: str) -> dict:
    return await _call("POST", f"/subscriptions/{subscription_id}/manage", {"subscription_id": subscription_id, "action": action}, SUBS_API_VERSION)


def verify_webhook_signature(raw_body: bytes, timestamp: str, signature: str) -> bool:
    _, sec, _ = _creds()
    if not sec or not signature or not timestamp:
        return False
    computed = base64.b64encode(hmac.new(sec.encode(), timestamp.encode() + raw_body, hashlib.sha256).digest()).decode()
    return hmac.compare_digest(computed, signature)
