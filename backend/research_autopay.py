"""AutoPay for TFD Research Desk — daily market-day debits and 2-instalment plans, via Cashfree Subscriptions.

Model: one ON_DEMAND mandate per customer (they authorise once, max amount = the biggest single debit).
A daily cron (the existing /api/internal/run-scheduled-tasks) raises each charge at least one day before it is due,
because Cashfree needs the debit date to be >= 1 day ahead. Daily plans are charged on market days only
(Mon-Fri, excluding exchange holidays) — Cashfree's own periodic DAY plan would also debit weekends.

COMPLIANCE GATE: production mandates are refused unless RESEARCH_PAYMENTS_ENABLED=true (SEBI RA registration first).
Needs Cashfree Subscriptions activated on the account.
"""
import json
from html import escape
import logging
import os
import secrets
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

import research_cashfree as rcf
from research_cashfree import CashfreeError
from database import research_state_collection, research_subscriptions_collection
from rate_limit import limiter
from research_pricing import PricingError, compute_price, instalment_amounts
from auth_utils import require_admin
from research_kyc import KycFields, vet_client
import research_ledger
from research_routes import kyc_block, partner_cc, _team, SITE_URL, TEAM_EMAIL, _email, _fire, _payments_open, _rows, _validate_contact, _wrap
from whatsapp_service import send_template, whatsapp_configured

from research_partner import current_account as _current_account

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/research/autopay", tags=["research-autopay"])
IST = ZoneInfo("Asia/Kolkata")
HORIZON_DAYS = 14          # Cashfree allows scheduling up to 14 days ahead
INSTALMENT_COUNT = 2
DEFAULT_HOLIDAYS = "2026-11-24,2026-12-25"
ACTIVE_STATES = {"ACTIVE"}


def holidays() -> set[str]:
    return {h.strip() for h in os.environ.get("RESEARCH_HOLIDAYS", DEFAULT_HOLIDAYS).split(",") if h.strip()}


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d.isoformat() not in holidays()


def next_trading_day(after: date) -> date:
    d = after + timedelta(days=1)
    while not is_trading_day(d):
        d += timedelta(days=1)
    return d


def instalment_schedule(total: int, months: int, start: date) -> list[dict]:
    """First instalment is taken today, at mandate set-up (authorisation payment, not refunded);
    the rest are raised by the cron every months/2*30 days after that."""
    step = months / INSTALMENT_COUNT * 30
    return [{"date": (start + timedelta(days=round(step * i))).isoformat(), "amount": a}
            for i, a in enumerate(instalment_amounts(total, INSTALMENT_COUNT))]


def charges_due(sub: dict, today: date) -> list[dict]:
    """Charges that should be raised now (not yet raised, due date within the horizon and >= tomorrow)."""
    raised = {c["date"] for c in sub.get("charges", [])}
    horizon = today + timedelta(days=HORIZON_DAYS)
    tomorrow = today + timedelta(days=1)
    out = []
    if sub["kind"] == "daily":
        d = next_trading_day(today)               # strictly after today => at least 1 day ahead
        if d.isoformat() not in raised and d <= horizon and datetime.fromisoformat(sub["expires_at"]).date() >= d:
            out.append({"date": d.isoformat(), "amount": sub["amount"]})
    else:
        for item in sub["schedule"]:
            dd = date.fromisoformat(item["date"])
            if item["date"] not in raised and tomorrow <= dd <= horizon:
                out.append(item)
    return out


class SubscribeIn(KycFields):
    plan_id: str
    months: int
    mode: str = Field(default="daily", pattern="^(daily|inst)$")
    coupon: Optional[str] = None
    name: str = Field(max_length=100)
    mobile: str
    email: str
    city: Optional[str] = Field(default=None, max_length=80)
    state: Optional[str] = Field(default=None, max_length=60)
    referral: Optional[str] = Field(default=None, max_length=20)
    consent: bool = False


@router.post("/subscribe")
@limiter.limit("10/minute")
async def subscribe(request: Request, body: SubscribeIn):
    if not _payments_open():
        raise HTTPException(503, "Subscriptions will open after SEBI Research Analyst registration.")
    if not rcf.configured():
        raise HTTPException(503, "Payments aren't configured yet — please contact support.")
    if not body.consent:
        raise HTTPException(422, "Please accept the declarations (including the AutoPay authorisation) to continue.")
    _validate_contact(body.name, body.mobile, body.email)
    try:
        price = compute_price(body.plan_id, body.months, body.coupon)
    except PricingError as e:
        raise HTTPException(422, str(e))
    kyc = await vet_client(body, body.name)
    today = datetime.now(IST).date()
    if body.mode == "daily":
        if not price["daily"]:
            raise HTTPException(422, "Daily AutoPay is for the per-day plan.")
        kind, amount, max_amount, schedule = "daily", price["total"], price["total"], None
        auth_amount, auth_refund = 1, True                           # Re 1 verification, refunded
    else:
        if price["daily"] or body.months != 1:
            raise HTTPException(422, "Instalments are available on the 1-month plan only; 3 and 6 month plans are paid in full.")
        kind = "inst"
        schedule = instalment_schedule(price["total"], body.months, today)
        amount, max_amount = None, max(i["amount"] for i in schedule)
        auth_amount, auth_refund = schedule[0]["amount"], False   # first instalment is debited instantly at set-up

    sub_id = "RESS-" + uuid.uuid4().hex[:20]
    expires = datetime.now(IST) + timedelta(days=400 if kind == "daily" else 200)
    backend_return = f"{SITE_URL}/checkout.html?sub_id={sub_id}"
    try:
        cf = await rcf.create_subscription(sub_id, body.name.strip(), body.mobile, body.email, f"TFD {price['plan_name']}", max_amount,
                                           backend_return, expires.isoformat(timespec="seconds"), {"product": "research_desk"},
                                           auth_amount=auth_amount, auth_refund=auth_refund)
    except CashfreeError:
        logger.exception("Cashfree create_subscription failed")
        raise HTTPException(502, "Could not start AutoPay right now — please try again in a moment.")

    cancel_token = secrets.token_urlsafe(18)
    await research_subscriptions_collection.insert_one({
        "id": str(uuid.uuid4()), "subscription_id": sub_id, "cf_subscription_id": cf.get("cf_subscription_id"), "status": "pending",
        "kind": kind, "amount": amount, "schedule": schedule, "price": price, "charges": [], "cancel_token": cancel_token,
        "name": body.name.strip(), "mobile": body.mobile, "email": body.email.lower(), "city": body.city, "state": body.state,
        "referral": (body.referral or "").upper() or None, **kyc, "created_at": datetime.now(timezone.utc), "expires_at": expires.isoformat(timespec="seconds"),
    })
    return {"subscription_id": sub_id, "subscription_session_id": cf.get("subscription_session_id"), "cashfree_env": rcf.env(),
            "max_amount": max_amount, "pay_now": auth_amount if not auth_refund else 0, "kind": kind}


async def _activate(sub: dict):
    res = await research_subscriptions_collection.find_one_and_update(
        {"subscription_id": sub["subscription_id"], "status": {"$ne": "active"}}, {"$set": {"status": "active", "activated_at": datetime.now(timezone.utc)}})
    if not res:
        return
    p = res["price"]
    try:
        if res["kind"] == "inst" and res.get("schedule"):
            await research_ledger.record(f"sub:{res['subscription_id']}:0", res.get("referral"), research_ledger.net_from_total(res["schedule"][0]["amount"]), res["subscription_id"], "autopay")
    except Exception:
        logger.exception("commission record failed for %s", res["subscription_id"])
    info = {"Plan": p["plan_name"], "Mode": "Daily AutoPay (market days)" if res["kind"] == "daily" else "2 instalments",
            "Reference": res["subscription_id"]}
    cancel = f"{os.environ.get('BACKEND_PUBLIC_URL', '').rstrip('/')}/api/research/autopay/{res['subscription_id']}/cancel?token={res['cancel_token']}"
    cc = await partner_cc(res.get("referral"))
    _fire(_email(res["email"], "Your TFD Research Desk AutoPay is active",
                 _wrap(f'You\'re all set, {res["name"].split()[0]}!',
                       f'<p style="color:#33425c;line-height:1.6">Your AutoPay mandate is active. You will receive a pre-debit notification before each debit. '
                       f'You can stop AutoPay any time, with no questions asked: (1) <a href="{cancel}">stop it here</a>, (2) reply STOP on WhatsApp, '
                       f'(3) cancel the mandate directly in your UPI app, or (4) write to {TEAM_EMAIL}.</p>'
                       + kyc_block(res) +
                       f'<table>{_rows(info)}</table>'), cc))
    _team("autopay", "New AutoPay subscriber", _wrap("New AutoPay", f'<table>{_rows({**info, "Name": res["name"], "Mobile": res["mobile"], "Email": res["email"], "Referral": res.get("referral") or "-", "Cancel link (keep private)": cancel})}</table>'))
    if whatsapp_configured():
        tpl = os.environ.get("WHATSAPP_WELCOME_TEMPLATE", "hello_world")
        _fire(send_template(res["mobile"], tpl, "en_US" if tpl == "hello_world" else os.environ.get("WHATSAPP_WELCOME_LANG", "en"),
                            None if tpl == "hello_world" else [res["name"].split()[0], p["plan_name"]]))


async def _sync(sub: dict) -> dict:
    """Ask Cashfree for the real status (webhooks can be late/missed) and update our record."""
    try:
        cf = await rcf.get_subscription(sub["subscription_id"])
    except CashfreeError:
        return sub
    status = str(cf.get("subscription_status", "")).upper()
    if status in ACTIVE_STATES:
        await _activate(sub)
        sub["status"] = "active"
    elif status in {"CANCELLED", "COMPLETED", "LINK_EXPIRED", "CUSTOMER_CANCELLED", "EXPIRED"}:
        await research_subscriptions_collection.update_one({"subscription_id": sub["subscription_id"]}, {"$set": {"status": status.lower()}})
        sub["status"] = status.lower()
    else:
        sub["cf_status"] = status
    return sub


@router.get("/{subscription_id}/status")
@limiter.limit("30/minute")
async def status(request: Request, subscription_id: str):
    sub = await research_subscriptions_collection.find_one({"subscription_id": subscription_id}, {"_id": 0, "cancel_token": 0, "mobile": 0, "email": 0, "pan_enc": 0, "pan_masked": 0, "dob": 0, "address": 0, "pin": 0, "profile": 0})
    if not sub:
        raise HTTPException(404, "Not found")
    if sub["status"] == "pending":
        sub = await _sync(sub)
    return {"subscription_id": subscription_id, "status": sub["status"], "plan": sub["price"]["plan_name"], "kind": sub["kind"],
            "bank_pending": sub.get("cf_status") == "BANK_APPROVAL_PENDING"}


async def _cancel_sub(sub: dict, by: str) -> bool:
    """Cancel the Cashfree mandate, mark it cancelled, tell the client (copy to partner). Idempotent."""
    if sub.get("status") == "cancelled":
        return True
    try:
        await rcf.manage_subscription(sub["subscription_id"], "CANCEL")
    except CashfreeError:
        return False
    await research_subscriptions_collection.update_one({"subscription_id": sub["subscription_id"]},
                                                       {"$set": {"status": "cancelled", "cancelled_at": datetime.now(timezone.utc), "cancelled_by": by}})
    cc = await partner_cc(sub.get("referral"))
    _fire(_email(sub["email"], "Your TFD Research Desk AutoPay has been stopped",
                 _wrap("AutoPay stopped", f'<p style="color:#33425c;line-height:1.6">Hi {escape(sub["name"].split()[0])}, your AutoPay mandate '
                       f'({escape(sub["subscription_id"])}) has been stopped. No further debits will be made. '
                       f'If this was not you, please write to {escape(TEAM_EMAIL)}.</p>'), cc))
    _team("autopay", "AutoPay cancelled", _wrap("AutoPay cancelled", f"<p>{escape(sub['subscription_id'])} — {escape(sub['name'])} stopped by {escape(by)}.</p>"))
    return True


async def cancel_by_mobile(mobile10: str, by: str) -> int:
    n = 0
    async for sub in research_subscriptions_collection.find({"mobile": mobile10, "status": {"$in": ["active", "pending", "initiated"]}}):
        if await _cancel_sub(sub, by):
            n += 1
    return n


def _page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(f'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                        f'<body style="font-family:Segoe UI,Arial,sans-serif;background:#F5F1EB;display:grid;place-items:center;min-height:100vh;margin:0">'
                        f'<div style="background:#fff;border:1px solid #E2D8C2;border-radius:14px;padding:28px;max-width:420px;text-align:center">'
                        f'<h2 style="color:#0E1B2C">{escape(title)}</h2>{body}</div>')


@router.get("/{subscription_id}/cancel")
@limiter.limit("20/minute")
async def cancel_page(request: Request, subscription_id: str, token: str = ""):
    """Confirmation page only (mail scanners open links, so a GET must never cancel by itself)."""
    sub = await research_subscriptions_collection.find_one({"subscription_id": subscription_id})
    if not sub or not token or not secrets.compare_digest(token, sub.get("cancel_token", "")):
        return _page("Invalid link", "<p>This link is not valid. Please write to " + escape(TEAM_EMAIL) + ".</p>")
    if sub.get("status") == "cancelled":
        return _page("Already stopped", "<p>This AutoPay is already stopped. No further debits will be made.</p>")
    return _page("Stop AutoPay?", f'<p style="color:#33425c">No further debits will be made after you confirm.</p>'
                 f'<form method="post"><input type="hidden" name="token" value="{escape(token)}">'
                 f'<button style="background:#b42318;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:15px;cursor:pointer">Yes, stop my AutoPay</button></form>')


@router.post("/{subscription_id}/cancel")
@limiter.limit("10/minute")
async def cancel(request: Request, subscription_id: str, token: str = ""):
    if not token:
        try:
            token = (await request.form()).get("token", "")
        except Exception:
            token = ""
    sub = await research_subscriptions_collection.find_one({"subscription_id": subscription_id})
    if not sub or not token or not secrets.compare_digest(token, sub.get("cancel_token", "")):
        raise HTTPException(403, "Invalid link")
    if not await _cancel_sub(sub, "client"):
        raise HTTPException(502, "Could not cancel right now — please write to " + TEAM_EMAIL)
    if "text/html" in request.headers.get("accept", ""):
        return _page("AutoPay stopped", "<p>Your AutoPay has been stopped. No further debits will be made.</p>")
    return {"ok": True, "status": "cancelled"}


@router.post("/admin/{subscription_id}/cancel")
async def admin_cancel(subscription_id: str, admin: dict = Depends(require_admin)):
    sub = await research_subscriptions_collection.find_one({"subscription_id": subscription_id})
    if not sub:
        raise HTTPException(404, "Not found")
    if not await _cancel_sub(sub, "admin"):
        raise HTTPException(502, "Cashfree could not cancel right now.")
    return {"ok": True, "status": "cancelled"}


@router.post("/partner/{subscription_id}/cancel")
async def partner_cancel(subscription_id: str, acc: dict = Depends(_current_account)):
    """A partner may stop AutoPay only for clients who came through their own referral code."""
    if acc.get("role") != "partner":
        raise HTTPException(403, "Partners only.")
    sub = await research_subscriptions_collection.find_one({"subscription_id": subscription_id})
    if not sub or (sub.get("referral") or "").upper() != (acc.get("code") or "").upper():
        raise HTTPException(404, "Not found")
    if not await _cancel_sub(sub, f"partner {acc['id']}"):
        raise HTTPException(502, "Cashfree could not cancel right now.")
    return {"ok": True, "status": "cancelled"}


def _find(obj, key):
    """Defensive search for a key anywhere in a webhook payload (Cashfree nests these differently per event)."""
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        for v in obj.values():
            r = _find(v, key)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _find(v, key)
            if r is not None:
                return r
    return None


@router.post("/webhook")
async def webhook(request: Request):
    raw = await request.body()
    if not rcf.verify_webhook_signature(raw, request.headers.get("x-webhook-timestamp", ""), request.headers.get("x-webhook-signature", "")):
        raise HTTPException(401, "Invalid signature")
    try:
        payload = json.loads(raw)
    except Exception:
        raise HTTPException(400, "Invalid payload")
    sub_id = _find(payload, "subscription_id")
    if not sub_id or not str(sub_id).startswith("RESS-"):
        return {"status": "ignored"}
    sub = await research_subscriptions_collection.find_one({"subscription_id": sub_id})
    if not sub:
        return {"status": "ignored"}
    etype = str(payload.get("type", ""))
    if etype in ("SUBSCRIPTION_STATUS_CHANGED", "SUBSCRIPTION_AUTH_STATUS"):
        await _sync(sub)                       # trust Cashfree's own API, not the webhook body
    elif etype in ("SUBSCRIPTION_PAYMENT_SUCCESS", "SUBSCRIPTION_PAYMENT_FAILED", "SUBSCRIPTION_PAYMENT_CANCELLED"):
        pid = _find(payload, "payment_id")
        newstat = {"SUBSCRIPTION_PAYMENT_SUCCESS": "paid", "SUBSCRIPTION_PAYMENT_FAILED": "failed"}.get(etype, "cancelled")
        await research_subscriptions_collection.update_one({"subscription_id": sub_id, "charges.payment_id": pid}, {"$set": {"charges.$.status": newstat}})
        if newstat == "paid":
            try:
                ch = next((c for c in (await research_subscriptions_collection.find_one({"subscription_id": sub_id}) or {}).get("charges", []) if c.get("payment_id") == pid), None)
                if ch:
                    await research_ledger.record(f"sub:{sub_id}:{pid}", sub.get("referral"), research_ledger.net_from_total(ch["amount"]), sub_id, "autopay")
            except Exception:
                logger.exception("commission record failed for %s", sub_id)
        if newstat == "failed":
            _team("autopay_fail", "AutoPay debit failed", _wrap("Debit failed", f"<p>{sub_id} — {sub['name']} ({sub['mobile']}). Payment {pid}. Pause their research and contact them.</p>"))
    return {"status": "processed"}


async def run_daily_charges() -> dict:
    """Called by the daily cron. Raises every charge that is due; idempotent (payment_id is derived from the date)."""
    if not rcf.configured() or not _payments_open():
        return {"status": "skipped"}
    today = datetime.now(IST).date()
    raised = failed = 0
    async for sub in research_subscriptions_collection.find({"status": "active"}):
        for item in charges_due(sub, today):
            pid = f"{sub['subscription_id']}-{item['date'].replace('-', '')}"
            try:
                await rcf.raise_charge(sub["subscription_id"], pid, item["amount"], f"{item['date']}T09:00:00+05:30", "TFD Research Desk")
                status_ = "raised"
                raised += 1
            except CashfreeError as e:
                logger.warning("raise_charge failed %s: %s", pid, e)
                if "already" in str(e).lower() or "duplicate" in str(e).lower():
                    status_ = "raised"
                else:
                    status_, failed = "error", failed + 1
                    continue                  # not recorded -> retried on the next cron tick
            await research_subscriptions_collection.update_one(
                {"subscription_id": sub["subscription_id"]}, {"$push": {"charges": {"date": item["date"], "amount": item["amount"], "payment_id": pid, "status": status_}}})
    await research_state_collection.update_one({"_id": "autopay_last_run"}, {"$set": {"at": datetime.now(timezone.utc), "raised": raised, "failed": failed}}, upsert=True)
    return {"status": "ok", "raised": raised, "failed": failed}
