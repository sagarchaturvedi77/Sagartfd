"""TFD Research Desk backend — subscriptions (Cashfree), partner/lead capture,
transactional email and WhatsApp messages.

COMPLIANCE GATE: real (production) payments are refused unless
RESEARCH_PAYMENTS_ENABLED=true. Do not switch this on before SEBI Research Analyst
registration is granted. In Cashfree *sandbox* the flow can be tested freely.

Env: CASHFREE_APP_ID / CASHFREE_SECRET_KEY / CASHFREE_ENV (shared with internship),
BACKEND_PUBLIC_URL, RESEARCH_SITE_URL (default https://thefinancialdoctor.in/research),
RESEARCH_TEAM_EMAIL (default wecare@thefinancialdoctor.in), RESEARCH_PAYMENTS_ENABLED,
WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, WHATSAPP_WELCOME_TEMPLATE.
"""
import asyncio
import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from html import escape
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

import research_cashfree as rcf
from research_kyc import KycFields, vet_client
import research_ledger
from research_cashfree import CashfreeError
from cashfree_client import new_order_id
from database import payment_orders_collection, research_leads_collection, research_orders_collection, research_partners_collection
from email_service import _send_email, email_configured
from rate_limit import limiter
from research_pricing import PricingError, compute_price
from whatsapp_service import send_template, whatsapp_configured

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/research", tags=["research"])

SITE_URL = os.environ.get("RESEARCH_SITE_URL", "https://thefinancialdoctor.in/research").rstrip("/")
TEAM_EMAIL = os.environ.get("RESEARCH_TEAM_EMAIL", "wecare@thefinancialdoctor.in")
PHONE_RE = re.compile(r"^[6-9]\d{9}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _payments_open() -> bool:
    return rcf.env() != "production" or os.environ.get("RESEARCH_PAYMENTS_ENABLED", "").lower() == "true"


def _now():
    return datetime.now(timezone.utc)


_TEAM_KINDS = lambda: {k.strip() for k in os.environ.get("RESEARCH_TEAM_NOTIFY", "partner").split(",") if k.strip()}


def team_notify_enabled(kind: str) -> bool:
    """Which internal alerts reach TEAM_EMAIL. Default: only new-partner registrations.
    Set RESEARCH_TEAM_NOTIFY=partner,order,autopay,autopay_fail,lead,kyc,stop (any mix) to switch more on."""
    k = _TEAM_KINDS()
    return kind in k or "all" in k


def _team(kind: str, subject: str, html: str):
    if team_notify_enabled(kind):
        _fire(_email(TEAM_EMAIL, subject, html))


def _fire(coro):
    """Run a side-effect (email/WhatsApp) without making the request wait or fail."""
    async def _safe():
        try:
            await coro
        except Exception:
            logger.exception("research side-effect failed")
    asyncio.ensure_future(_safe())


def kyc_block(rec: dict) -> str:
    """Mail paragraph for a client whose KYC was not found in the KRA records; empty when KYC is fine or was not checked."""
    if rec.get("kyc_ok") or rec.get("kra_status") in (None, "unchecked") or not rec.get("kyc_token"):
        return ""
    ref = rec.get("order_id") or rec.get("subscription_id") or ""
    url = f"{SITE_URL}/client-kyc.html?ref={ref}&t={rec['kyc_token']}"
    return ('<p style="color:#33425c;line-height:1.6">One more step: we could not find a completed KYC for your PAN in the KYC Registration Agency (KRA) records. '
            f'As required by SEBI, please complete it here: <a href="{escape(url)}">complete my KYC</a>. Research delivery continues once it is verified.</p>')


async def partner_cc(referral: Optional[str]) -> list[str]:
    """E-mail of the active partner who owns this referral code, so every client mail is copied to them."""
    code = (referral or "").strip().upper()
    if not code:
        return []
    from database import research_accounts_collection
    acc = await research_accounts_collection.find_one({"role": "partner", "code": code, "status": "active"}, {"email": 1})
    return [acc["email"]] if acc and acc.get("email") else []


async def _email(to: str, subject: str, html: str, cc: Optional[list[str]] = None):
    if not email_configured():
        logger.warning("Email not configured; skipped '%s' to %s", subject, to)
        return
    ok, msg = await asyncio.to_thread(_send_email, to, subject, html, None, cc or None)
    if not ok:
        logger.warning("Email to %s failed: %s", to, msg)


def _wrap(title: str, body: str) -> str:
    return (f'<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;background:#F5F1EB;padding:22px">'
            f'<div style="text-align:center;margin-bottom:16px"><img src="https://thefinancialdoctor.in/assets/logos/TFD-MAIN-LOGO.png" alt="The Financial Doctor" style="height:52px;background:#fff;border-radius:8px;padding:6px"></div>'
            f'<div style="background:#fff;border:1px solid #E2D8C2;border-radius:14px;padding:26px">'
            f'<h2 style="margin:0 0 12px;color:#0E1B2C;font-size:20px">{escape(title)}</h2>{body}'
            f'<p style="color:#8a93a6;font-size:11.5px;margin-top:22px;line-height:1.6">Research views are the analyst\'s opinion and do not guarantee profit. '
            f'Investments in securities markets are subject to market risk. SEBI RA registration is in process. '
            f'— The Financial Doctor · {escape(TEAM_EMAIL)}</p></div></div>')


def _rows(d: dict) -> str:
    return "".join(f'<tr><td style="padding:5px 12px 5px 0;color:#5C677D">{escape(str(k))}</td><td style="padding:5px 0"><b>{escape(str(v))}</b></td></tr>' for k, v in d.items())


def _validate_contact(name: str, mobile: str, email: Optional[str]):
    if len((name or "").strip()) < 2:
        raise HTTPException(422, "Enter your full name.")
    if not PHONE_RE.match(mobile or ""):
        raise HTTPException(422, "Enter a valid 10-digit mobile number.")
    if email and not EMAIL_RE.match(email):
        raise HTTPException(422, "Enter a valid email.")


# ───────────────────────── subscriptions (Cashfree) ─────────────────────────

class OrderIn(KycFields):
    plan_id: str
    months: int
    coupon: Optional[str] = None
    name: str = Field(max_length=100)
    mobile: str
    email: str
    city: Optional[str] = Field(default=None, max_length=80)
    state: Optional[str] = Field(default=None, max_length=60)
    referral: Optional[str] = Field(default=None, max_length=20)
    consent: bool = False


class OrderOut(BaseModel):
    order_id: str
    payment_session_id: str
    cashfree_env: str
    amount: int


@router.post("/orders", response_model=OrderOut)
@limiter.limit("10/minute")
async def create_research_order(request: Request, body: OrderIn):
    if not _payments_open():
        raise HTTPException(503, "Subscriptions will open after SEBI Research Analyst registration.")
    if not rcf.configured():
        raise HTTPException(503, "Payments aren't configured yet — please contact support.")
    if not body.consent:
        raise HTTPException(422, "Please accept the declarations to continue.")
    _validate_contact(body.name, body.mobile, body.email)
    try:
        price = compute_price(body.plan_id, body.months, body.coupon)
    except PricingError as e:
        raise HTTPException(422, str(e))
    if price["daily"]:
        raise HTTPException(422, "Daily AutoPay plans need Cashfree Subscriptions — please choose a monthly plan for now.")

    kyc = await vet_client(body, body.name)
    order_id = new_order_id("RES")
    customer_id = "res_" + uuid.uuid4().hex[:16]
    backend = os.environ.get("BACKEND_PUBLIC_URL", "").rstrip("/")
    try:
        cf = await rcf.create_order(
            order_id=order_id, amount=price["total"], customer_id=customer_id,
            phone=body.mobile, email=body.email,
            return_url=f"{SITE_URL}/checkout.html?order_id={order_id}",
            notify_url=f"{backend}/api/research/payment/webhook",
            note=f"TFD Research Desk — {price['plan_name']} — {price['months']}m",
        )
    except CashfreeError:
        logger.exception("Cashfree create_order failed (research)")
        raise HTTPException(502, "Could not start payment right now — please try again in a moment.")

    now = _now()
    doc = {"id": str(uuid.uuid4()), "order_id": order_id, "status": "created", "created_at": now, "paid_at": None,
           "price": price, "name": body.name.strip(), "mobile": body.mobile, "email": body.email.lower(),
           "city": body.city, "state": body.state, "referral": (body.referral or "").upper() or None, **kyc}
    await research_orders_collection.insert_one(doc)
    await payment_orders_collection.insert_one({
        "id": str(uuid.uuid4()), "order_id": order_id, "cf_order_id": cf.get("cf_order_id"),
        "payment_session_id": cf.get("payment_session_id"), "payment_type": "research_subscription",
        "amount": price["total"], "currency": "INR", "status": "created", "linked_id": doc["id"],
        "customer_email": body.email, "customer_phone": body.mobile, "cf_payment_id": None, "created_at": now, "paid_at": None})
    return OrderOut(order_id=order_id, payment_session_id=cf["payment_session_id"],
                    cashfree_env=rcf.env(), amount=price["total"])


async def _mark_paid(order_id: str, cf_payment_id: Optional[str]):
    res = await research_orders_collection.find_one_and_update(
        {"order_id": order_id, "status": {"$ne": "paid"}},
        {"$set": {"status": "paid", "paid_at": _now()}})
    if not res:
        return  # already processed -> idempotent
    p = res["price"]
    try:
        await research_ledger.record(f"order:{order_id}", res.get("referral"), p["net"], order_id, "order")
    except Exception:
        logger.exception("commission record failed for %s", order_id)
    summary = {"Order": order_id, "Plan": p["plan_name"], "Period": "Daily" if p["daily"] else f'{p["months"]} month(s)',
               "Amount paid (incl. GST)": f'Rs {p["total"]}'}
    cc = await partner_cc(res.get("referral"))
    _fire(_email(res["email"], "Your TFD Research Desk subscription is confirmed",
                 _wrap(f'Thank you, {res["name"].split()[0]}!',
                       f'<p style="color:#33425c;line-height:1.6">Your payment was received. Research views will be sent to your WhatsApp number ending {escape(res["mobile"][-2:])}.</p>'
                       + kyc_block(res) +
                       f'<table>{_rows(summary)}</table>'), cc))
    _team("order", f'New paid research subscription — {p["plan_name"]}',
                 _wrap("New subscription", f'<table>{_rows({**summary, "Name": res["name"], "Mobile": res["mobile"], "Email": res["email"], "City": res.get("city") or "-", "Referral": res.get("referral") or "-"})}</table>'))
    if whatsapp_configured():
        tpl = os.environ.get("WHATSAPP_WELCOME_TEMPLATE", "hello_world")
        params = None if tpl == "hello_world" else [res["name"].split()[0], p["plan_name"]]
        lang = "en_US" if tpl == "hello_world" else os.environ.get("WHATSAPP_WELCOME_LANG", "en")
        _fire(send_template(res["mobile"], tpl, lang, params))


@router.post("/payment/webhook")
async def research_payment_webhook(request: Request):
    """Server-to-server from Cashfree. Signature check is mandatory."""
    raw = await request.body()
    if not rcf.verify_webhook_signature(raw, request.headers.get("x-webhook-timestamp", ""), request.headers.get("x-webhook-signature", "")):
        logger.warning("Research Cashfree webhook: bad signature")
        raise HTTPException(401, "Invalid signature")
    try:
        payload = json.loads(raw)
    except Exception:
        raise HTTPException(400, "Invalid payload")
    data = payload.get("data") or {}
    order_id = (data.get("order") or {}).get("order_id")
    pay = data.get("payment") or {}
    if not order_id or not str(order_id).startswith("RES-"):
        return {"status": "ignored"}
    if not await payment_orders_collection.find_one({"order_id": order_id}):
        return {"status": "ignored", "reason": "unknown order"}
    ok = payload.get("type") == "PAYMENT_SUCCESS_WEBHOOK" or pay.get("payment_status") == "SUCCESS"
    if ok:
        await payment_orders_collection.update_one({"order_id": order_id}, {"$set": {"status": "paid", "paid_at": _now(), "cf_payment_id": pay.get("cf_payment_id")}})
        await _mark_paid(order_id, pay.get("cf_payment_id"))
    else:
        await payment_orders_collection.update_one({"order_id": order_id, "status": {"$ne": "paid"}}, {"$set": {"status": "failed"}})
        await research_orders_collection.update_one({"order_id": order_id, "status": {"$ne": "paid"}}, {"$set": {"status": "failed"}})
    return {"status": "processed"}


@router.get("/orders/{order_id}/status")
@limiter.limit("30/minute")
async def research_order_status(request: Request, order_id: str):
    """Return-page poll. Falls back to asking Cashfree directly if the webhook is late."""
    o = await research_orders_collection.find_one({"order_id": order_id}, {"_id": 0, "status": 1, "price": 1})
    if not o:
        raise HTTPException(404, "Order not found")
    if o["status"] == "created" and rcf.configured():
        try:
            cf = await rcf.get_order(order_id)
            if cf.get("order_status") == "PAID":
                await payment_orders_collection.update_one({"order_id": order_id}, {"$set": {"status": "paid", "paid_at": _now()}})
                await _mark_paid(order_id, None)
                o["status"] = "paid"
        except CashfreeError:
            pass
    return {"order_id": order_id, "status": o["status"], "plan": o["price"]["plan_name"], "amount": o["price"]["total"]}


# ───────────────────────── partner registration & leads ─────────────────────────

class PartnerIn(BaseModel):
    name: str = Field(max_length=100)
    mobile: str
    email: str
    city: str = Field(max_length=80)
    state: Optional[str] = Field(default=None, max_length=60)
    partner_code: Optional[str] = Field(default=None, max_length=20)
    partner_id: Optional[str] = Field(default=None, max_length=20)


@router.post("/partners")
@limiter.limit("5/minute")
async def register_partner(request: Request, body: PartnerIn):
    """Stores ONLY non-sensitive registration details (no PAN/Aadhaar/bank). KYC capture needs
    encrypted storage + e-sign and is a separate step."""
    _validate_contact(body.name, body.mobile, body.email)
    doc = {"id": str(uuid.uuid4()), **body.model_dump(), "email": body.email.lower(), "created_at": _now(), "status": "registered"}
    await research_partners_collection.insert_one(doc)
    info = {"Name": body.name, "Mobile": body.mobile, "Email": body.email, "City": body.city, "State": body.state or "-", "Partner code": body.partner_code or "-"}
    _fire(_email(body.email.lower(), "Welcome to the TFD Research Desk Partner Programme",
                 _wrap(f'Welcome, {body.name.split()[0]}!',
                       f'<p style="color:#33425c;line-height:1.6">Your partner registration is received. Your partner code is <b>{escape(body.partner_code or "-")}</b>. '
                       f'Your referral link: <a href="{SITE_URL}/index.html?ref={escape(body.partner_code or "")}">{SITE_URL}/index.html?ref={escape(body.partner_code or "")}</a></p>'
                       f'<p style="color:#33425c;line-height:1.6">Reminder: promote only after SEBI Research Analyst registration is complete, and never promise returns.</p>')))
    _team("partner", "New research partner registration", _wrap("New partner", f"<table>{_rows(info)}</table>"))
    return {"ok": True}


class LeadIn(BaseModel):
    name: str = Field(max_length=100)
    mobile: str
    email: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=80)
    plan_id: Optional[str] = Field(default=None, max_length=20)
    referral: Optional[str] = Field(default=None, max_length=20)
    source: str = Field(default="research_site", max_length=40)


@router.post("/leads")
@limiter.limit("5/minute")
async def capture_lead(request: Request, body: LeadIn):
    _validate_contact(body.name, body.mobile, body.email)
    await research_leads_collection.insert_one({"id": str(uuid.uuid4()), **body.model_dump(), "created_at": _now()})
    _team("lead", "New research desk lead", _wrap("New lead", f"<table>{_rows(body.model_dump())}</table>"))
    return {"ok": True}


# ───────────────────────── WhatsApp webhook (Meta) ─────────────────────────

@router.get("/whatsapp/webhook")
async def whatsapp_verify(request: Request):
    q = request.query_params
    expected = os.environ.get("WHATSAPP_VERIFY_TOKEN", "")
    if expected and q.get("hub.mode") == "subscribe" and q.get("hub.verify_token") == expected:
        from fastapi.responses import PlainTextResponse
        return PlainTextResponse(q.get("hub.challenge", ""))
    raise HTTPException(403, "Verification failed")


@router.post("/whatsapp/webhook")
async def whatsapp_incoming(request: Request):
    """Incoming messages / delivery receipts. Logged only; STOP replies are flagged for the team."""
    try:
        payload = await request.json()
    except Exception:
        return {"ok": True}
    for entry in payload.get("entry", []):
        for ch in entry.get("changes", []):
            for st in (ch.get("value") or {}).get("statuses", []) or []:
                try:
                    from research_ops import apply_receipt
                    await apply_receipt(st.get("id", ""), st.get("status", ""), (st.get("errors") or [{}])[0].get("title", ""))
                except Exception:
                    logger.exception("delivery receipt failed")
            for m in (ch.get("value") or {}).get("messages", []) or []:
                text = ((m.get("text") or {}).get("body") or "").strip()
                if text.upper() == "STOP":
                    try:
                        from research_autopay import cancel_by_mobile
                        await cancel_by_mobile(str(m.get("from") or "")[-10:], "client (WhatsApp STOP)")
                    except Exception:
                        logger.exception("Auto-cancel on STOP failed")
                    _team("stop", "WhatsApp STOP received", _wrap("Unsubscribe request", f"<p>From +{escape(str(m.get('from')))} — please cancel their research delivery.</p>"))
    return {"ok": True}
