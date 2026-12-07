"""TFD Research Desk operations: admin client/AutoPay lists, pro-rata refunds, call publishing + per-client WhatsApp delivery log,
partner commissions / payouts / leads / contests, and the client KYC-completion step.

Everything under /api/research/ops. Admin endpoints use the staff admin JWT (require_admin); partner/researcher endpoints use the research
account token. Never returns PAN/KYC secrets (only masked values); KYC files are decrypted only for an admin download.
"""
import asyncio
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

import research_cashfree as rcf
import research_ledger as ledger
from auth_utils import require_admin
from database import (research_accounts_collection as accounts, research_audit_collection as audit, research_calls_collection as calls,
                      research_client_kyc_collection as client_kyc, research_commissions_collection as commissions,
                      research_contests_collection as contests, research_deliveries_collection as deliveries,
                      research_leads_collection as leads, research_orders_collection as orders, research_payouts_collection as payouts,
                      research_refunds_collection as refunds, research_subscriptions_collection as subs)
from rate_limit import limiter
from research_partner import _read_kyc_files, _deliver, current_account as _current_account, dec_bytes, enc_bytes
from research_routes import SITE_URL, _email, _fire, _rows, _wrap, partner_cc
from whatsapp_service import send_template_tracked, whatsapp_configured
from html import escape

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/research/ops", tags=["research-ops"])
FREE_LOOK_DAYS = 5


def _now():
    return datetime.now(timezone.utc)


def _aware(d):
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def _iso(d):
    return _aware(d).isoformat() if isinstance(d, datetime) else d


def mask_name(name: str) -> str:
    return " ".join((w[0] + "***") if len(w) > 1 else w for w in (name or "").split())


def mask_mobile(m: str) -> str:
    return ("XXXXXX" + m[-4:]) if m and len(m) >= 4 else ""


# ───────────────────────── client list (orders + AutoPay) ─────────────────────────
def _order_end(o) -> Optional[datetime]:
    pa = _aware(o.get("paid_at"))
    return pa + timedelta(days=30 * int((o.get("price") or {}).get("months") or 1)) if pa else None


def refund_quote(kind: str, rec: dict, today: Optional[datetime] = None) -> dict:
    """Pro-rata refund per SEBI: full inside the 5-day free-look, otherwise the unexpired share of the fee paid. No breakage fee."""
    today = today or _now()
    price = rec.get("price") or {}
    if kind == "order":
        paid_at = _aware(rec.get("paid_at"))
        if rec.get("status") != "paid" or not paid_at:
            return {"eligible": False, "amount": 0, "reason": "Order is not paid, or already fully refunded."}
        total = int(price.get("total") or 0)
        already = float(rec.get("refunded_total") or 0)
        days_total = 30 * int(price.get("months") or 1)
        used = max(0, (today - paid_at).days)
        if used <= FREE_LOOK_DAYS:
            amt = total - already
            basis = f"Free-look period ({FREE_LOOK_DAYS} days): full refund."
        else:
            amt = total * max(0, days_total - used) / days_total - already
            basis = f"Pro-rata: {max(0, days_total - used)} of {days_total} days unexpired."
        return {"eligible": amt > 0, "amount": max(0, int(amt)), "reason": basis, "auto": True, "paid": total, "already": already}
    # AutoPay: nothing is prepaid for daily; for instalments refund what was paid beyond the used share. Processed manually at Cashfree.
    if rec.get("kind") == "daily":
        return {"eligible": False, "amount": 0, "reason": "Daily AutoPay has no prepaid balance. Stop AutoPay to end billing.", "auto": False}
    created = _aware(rec.get("created_at")) or today
    months = int(price.get("months") or 1)
    paid_sum = (rec["schedule"][0]["amount"] if rec.get("schedule") else 0) + sum(c.get("amount", 0) for c in rec.get("charges", []) if c.get("status") == "paid")
    used = max(0, (today - created).days)
    if used <= FREE_LOOK_DAYS:
        amt, basis = paid_sum, f"Free-look period ({FREE_LOOK_DAYS} days): full refund of instalments paid."
    else:
        fee_used = int(price.get("total") or 0) * min(1.0, used / (30 * months))
        amt, basis = paid_sum - fee_used, "Pro-rata: instalments paid minus the fee for days already served."
    return {"eligible": amt > 0, "amount": max(0, int(amt)), "reason": basis, "auto": False, "paid": paid_sum}


def _client_row(kind: str, r: dict) -> dict:
    price = r.get("price") or {}
    row = {"ref": r.get("order_id") or r.get("subscription_id"), "type": "order" if kind == "order" else "autopay", "name": r.get("name"),
           "mobile": r.get("mobile"), "email": r.get("email"), "city": r.get("city"), "referral": r.get("referral"),
           "plan": price.get("plan_name"), "months": price.get("months"), "total": price.get("total"),
           "status": r.get("status"), "created_at": _iso(r.get("created_at")), "paid_at": _iso(r.get("paid_at")),
           "kra_status": r.get("kra_status"), "kyc_ok": r.get("kyc_ok"), "kyc_review": r.get("kyc_review"),
           "pan_masked": r.get("pan_masked"), "refunded_total": r.get("refunded_total", 0), "cancelled_by": r.get("cancelled_by")}
    if kind != "order":
        ch = r.get("charges", [])
        row.update({"mode": r.get("kind"), "charges_paid": sum(1 for c in ch if c.get("status") == "paid"),
                    "charges_failed": sum(1 for c in ch if c.get("status") == "failed"),
                    "last_charge_status": ch[-1].get("status") if ch else None})
    q = refund_quote("order" if kind == "order" else "sub", r)
    row["refund"] = {k: q.get(k) for k in ("eligible", "amount", "reason", "auto")}
    return row


@router.get("/clients")
async def list_clients(kind: str = "", admin: dict = Depends(require_admin)):
    """All paying clients: one-time orders and AutoPay mandates, newest first. kind=order|autopay to filter."""
    out = []
    if kind in ("", "order"):
        out += [_client_row("order", o) for o in await orders.find({"status": {"$in": ["paid", "refunded", "partially_refunded"]}}).sort("created_at", -1).to_list(1000)]
    if kind in ("", "autopay"):
        out += [_client_row("sub", s) for s in await subs.find({}).sort("created_at", -1).to_list(1000)]
    out.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    return out


# ───────────────────────── refunds ─────────────────────────
class RefundIn(BaseModel):
    amount: Optional[int] = Field(default=None, ge=1)
    reason: str = Field(default="Client request", max_length=120)


@router.get("/refund-quote/{ref}")
async def quote(ref: str, admin: dict = Depends(require_admin)):
    o = await orders.find_one({"order_id": ref})
    if o:
        return refund_quote("order", o)
    s = await subs.find_one({"subscription_id": ref})
    if s:
        return refund_quote("sub", s)
    raise HTTPException(404, "Not found")


@router.post("/refund/{order_id}")
async def refund_order(order_id: str, body: RefundIn, admin: dict = Depends(require_admin)):
    o = await orders.find_one({"order_id": order_id})
    if not o:
        raise HTTPException(404, "Order not found")
    q = refund_quote("order", o)
    if not q["eligible"]:
        raise HTTPException(409, q["reason"])
    amount = body.amount or q["amount"]
    total = int((o.get("price") or {}).get("total") or 0)
    if amount > total - float(o.get("refunded_total") or 0):
        raise HTTPException(422, "Refund is more than the amount still refundable.")
    rid = "RF-" + uuid.uuid4().hex[:14]
    try:
        cf = await rcf.create_refund(order_id, rid, amount, body.reason)
    except rcf.CashfreeError:
        logger.exception("Cashfree refund failed for %s", order_id)
        raise HTTPException(502, "Cashfree could not process the refund right now.")
    new_total = float(o.get("refunded_total") or 0) + amount
    full = new_total >= total
    await orders.update_one({"order_id": order_id}, {"$set": {"refunded_total": new_total, "status": "refunded" if full else "partially_refunded",
                                                              "service_ended_at": _now() if full else None}})
    await refunds.insert_one({"id": rid, "order_id": order_id, "amount": amount, "reason": body.reason, "basis": q["reason"], "by": admin.get("sub"),
                              "cf_status": (cf or {}).get("refund_status"), "at": _now()})
    await ledger.reverse(order_id, amount / total if total else 0, f"refund:{rid}")
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "refund", "target": order_id, "amount": amount})
    cc = await partner_cc(o.get("referral"))
    _fire(_email(o["email"], "Your TFD Research Desk refund is on its way",
                 _wrap("Refund initiated", f'<p style="color:#33425c;line-height:1.6">Hi {escape(o["name"].split()[0])}, we have initiated a refund of '
                       f'<b>Rs {amount}</b> for order {escape(order_id)} to your original payment source. It usually reflects in 5–7 working days.</p>'
                       f'<table>{_rows({"Order": order_id, "Refund": f"Rs {amount}", "Basis": q["reason"]})}</table>'), cc))
    return {"ok": True, "refund_id": rid, "amount": amount, "status": "refunded" if full else "partially_refunded"}


# ───────────────────────── calls + delivery log ─────────────────────────
class CallIn(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    body: str = Field(min_length=3, max_length=1500)


async def eligible_clients() -> list[dict]:
    now = _now()
    out = []
    async for o in orders.find({"status": "paid"}):
        end = _order_end(o)
        if end and now < end:
            out.append({"ref": o["order_id"], "type": "order", "name": o["name"], "mobile": o["mobile"], "kyc_ok": o.get("kyc_ok", False)})
    async for s in subs.find({"status": "active"}):
        ch = s.get("charges", [])
        if ch and ch[-1].get("status") == "failed":
            continue            # debit failed: paused until it is collected
        out.append({"ref": s["subscription_id"], "type": "autopay", "name": s["name"], "mobile": s["mobile"], "kyc_ok": s.get("kyc_ok", False)})
    return out


def _template_cfg():
    return os.environ.get("RESEARCH_CALL_TEMPLATE", ""), os.environ.get("RESEARCH_CALL_TEMPLATE_LANG", "en")


async def _send_delivery(d: dict, call: dict):
    tpl, lang = _template_cfg()
    if not (tpl and whatsapp_configured()):
        return          # stays "queued" until WhatsApp + template are configured; retry from the admin screen
    text = re.sub(r"\s+", " ", f"{call['title']}: {call['body']}").strip()[:900]
    ok, msg, wamid = await send_template_tracked(d["mobile"], tpl, lang, [text])
    await deliveries.update_one({"id": d["id"]}, {"$set": {"status": "sent" if ok else "failed", "wamid": wamid or None, "error": None if ok else msg[:200],
                                                           "sent_at": _now() if ok else None}, "$inc": {"attempts": 1}})


async def dispatch_call(call_id: str):
    call = await calls.find_one({"id": call_id})
    if not call:
        return
    async for d in deliveries.find({"call_id": call_id, "status": "queued"}):
        await _send_delivery(d, call)


async def publish_call(author: str, title: str, body: str) -> dict:
    cid = "CALL-" + uuid.uuid4().hex[:10]
    await calls.insert_one({"id": cid, "title": title.strip(), "body": body.strip(), "by": author, "at": _now()})
    hold = os.environ.get("RESEARCH_REQUIRE_KYC_FOR_DELIVERY", "").lower() == "true"
    recipients = await eligible_clients()
    docs = []
    for c in recipients:
        status = "held_kyc" if hold and not c["kyc_ok"] else "queued"
        docs.append({"id": "DLV-" + uuid.uuid4().hex[:12], "call_id": cid, "client_ref": c["ref"], "client_type": c["type"], "name": c["name"],
                     "mobile": c["mobile"], "status": status, "attempts": 0, "wamid": None, "created_at": _now()})
    if docs:
        await deliveries.insert_many(docs)
    _fire(dispatch_call(cid))
    return {"id": cid, "recipients": len(docs), "held_for_kyc": sum(1 for d in docs if d["status"] == "held_kyc")}


@router.post("/calls")
async def admin_publish(body: CallIn, admin: dict = Depends(require_admin)):
    return await publish_call(f"admin:{admin.get('sub')}", body.title, body.body)


@router.post("/researcher/calls")
async def researcher_publish(body: CallIn, acc: dict = Depends(_current_account)):
    if acc.get("role") != "researcher":
        raise HTTPException(403, "Researchers only.")
    return await publish_call(f"researcher:{acc['id']}", body.title, body.body)


@router.get("/calls")
async def list_calls(admin: dict = Depends(require_admin)):
    out = []
    for c in await calls.find({}).sort("at", -1).to_list(200):
        st = {}
        async for d in deliveries.find({"call_id": c["id"]}, {"status": 1}):
            st[d["status"]] = st.get(d["status"], 0) + 1
        out.append({"id": c["id"], "title": c["title"], "body": c["body"], "by": c["by"], "at": _iso(c["at"]), "delivery": st, "recipients": sum(st.values())})
    return out


@router.get("/calls/{call_id}/deliveries")
async def call_deliveries(call_id: str, admin: dict = Depends(require_admin)):
    rows = await deliveries.find({"call_id": call_id}, {"_id": 0}).sort("created_at", 1).to_list(5000)
    for r in rows:
        r["mobile"] = mask_mobile(r["mobile"])
        for k in ("created_at", "sent_at", "delivered_at", "read_at"):
            if r.get(k):
                r[k] = _iso(r[k])
    return rows


@router.post("/deliveries/{delivery_id}/retry")
async def retry_delivery(delivery_id: str, admin: dict = Depends(require_admin)):
    d = await deliveries.find_one({"id": delivery_id})
    if not d:
        raise HTTPException(404, "Not found")
    call = await calls.find_one({"id": d["call_id"]})
    await deliveries.update_one({"id": delivery_id}, {"$set": {"status": "queued"}})
    await _send_delivery({**d, "status": "queued"}, call)
    return {"ok": True}


_RANK = {"queued": 0, "held_kyc": 0, "failed": 1, "sent": 2, "delivered": 3, "read": 4}


async def apply_receipt(wamid: str, status: str, error: str = ""):
    """WhatsApp webhook receipt (sent / delivered / read / failed) -> update the delivery log. Never moves a status backwards."""
    if not wamid or status not in ("sent", "delivered", "read", "failed"):
        return
    d = await deliveries.find_one({"wamid": wamid})
    if not d or (_RANK[status] <= _RANK.get(d["status"], 0) and status != "failed"):
        return
    upd = {"status": status}
    if status in ("delivered", "read"):
        upd[f"{status}_at"] = _now()
    if status == "failed":
        upd["error"] = error[:200]
    await deliveries.update_one({"id": d["id"]}, {"$set": upd})


# ───────────────────────── commissions, payouts, leads, contests ─────────────────────────
@router.get("/partners/ledger")
async def partners_ledger(admin: dict = Depends(require_admin)):
    out = []
    for a in await accounts.find({"role": "partner"}).to_list(1000):
        if not a.get("code"):
            continue
        b = await ledger.balance(a["code"])
        out.append({"id": a["id"], "code": a["code"], "name": a["name"], "status": a["status"], "kyc_pending": a.get("kyc_pending", False),
                    "bank": (a.get("bank") or {}).get("acct_masked"), **b})
    return out


class PayoutIn(BaseModel):
    partner_id: str
    amount: float = Field(gt=0)
    tds: float = Field(default=0, ge=0)
    utr: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=120)


@router.post("/payouts")
async def create_payout(body: PayoutIn, admin: dict = Depends(require_admin)):
    a = await accounts.find_one({"id": body.partner_id, "role": "partner"})
    if not a:
        raise HTTPException(404, "Partner not found")
    if a.get("kyc_pending") or not (a.get("bank") or {}).get("acct_masked"):
        raise HTTPException(409, "Partner's KYC and bank details are not complete — commission is paid only to a verified bank account.")
    b = await ledger.balance(a["code"])
    if body.amount > b["balance"] + 0.001:
        raise HTTPException(422, f"Payout is more than the pending balance (Rs {b['balance']}).")
    if body.tds > body.amount:
        raise HTTPException(422, "TDS cannot exceed the payout amount.")
    pid = "PO-" + uuid.uuid4().hex[:10]
    await payouts.insert_one({"id": pid, "partner_id": a["id"], "code": a["code"], "amount": round(body.amount, 2), "tds": round(body.tds, 2),
                              "net_paid": round(body.amount - body.tds, 2), "utr": body.utr, "note": body.note, "by": admin.get("sub"), "at": _now()})
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "payout", "target": a["id"], "amount": body.amount})
    _fire(_deliver(a["email"], "Your TFD Research Desk commission payout", _wrap("Commission paid", f'<p style="color:#33425c;line-height:1.6">Hi {escape(a["name"].split()[0])}, '
         f'we have paid your commission to your verified bank account ending {escape((a.get("bank") or {}).get("acct_masked", "")[-4:])}.</p>'
         f'<table>{_rows({"Payout ID": pid, "Amount": f"Rs {body.amount:g}", "TDS": f"Rs {body.tds:g}", "Net paid": f"Rs {body.amount - body.tds:g}", "UTR": body.utr or "-"})}</table>'),
         a["id"], "payout"))
    return {"ok": True, "id": pid, "balance_after": round(b["balance"] - body.amount, 2)}


@router.get("/payouts")
async def list_payouts(admin: dict = Depends(require_admin)):
    rows = await payouts.find({}, {"_id": 0}).sort("at", -1).to_list(1000)
    for r in rows:
        r["at"] = _iso(r["at"])
    return rows


def _partner_only(acc: dict):
    if acc.get("role") != "partner" or not acc.get("code"):
        raise HTTPException(403, "Partners only.")


@router.get("/partner/summary")
async def partner_summary(acc: dict = Depends(_current_account)):
    _partner_only(acc)
    b = await ledger.balance(acc["code"])
    ent = await commissions.find({"code": acc["code"]}, {"_id": 0}).sort("at", -1).to_list(500)
    for e in ent:
        e["at"] = _iso(e["at"])
        e.pop("key", None)
    pay = await payouts.find({"code": acc["code"]}, {"_id": 0}).sort("at", -1).to_list(200)
    for p in pay:
        p["at"] = _iso(p["at"])
    return {**b, "share": ledger.share(), "entries": ent, "payouts": pay}


@router.get("/partner/leads")
async def partner_leads(acc: dict = Depends(_current_account)):
    """Clients and leads that came through this partner's code. Names and numbers are masked."""
    _partner_only(acc)
    code = acc["code"]
    rows = []
    for o in await orders.find({"referral": code}).sort("created_at", -1).to_list(500):
        rows.append({"type": "order", "ref": o["order_id"], "name": mask_name(o["name"]), "city": o.get("city"), "plan": (o.get("price") or {}).get("plan_name"),
                     "status": o.get("status"), "at": _iso(o.get("created_at"))})
    for s in await subs.find({"referral": code}).sort("created_at", -1).to_list(500):
        rows.append({"type": "autopay", "ref": s["subscription_id"], "name": mask_name(s["name"]), "city": s.get("city"), "plan": (s.get("price") or {}).get("plan_name"),
                     "status": s.get("status"), "at": _iso(s.get("created_at"))})
    for l in await leads.find({"referral": code}).sort("created_at", -1).to_list(500):
        rows.append({"type": "lead", "ref": l.get("id"), "name": mask_name(l.get("name", "")), "city": l.get("city"), "plan": l.get("plan_id"), "status": "lead", "at": _iso(l.get("created_at"))})
    rows.sort(key=lambda r: r["at"] or "", reverse=True)
    return rows


class ContestIn(BaseModel):
    title: str = Field(min_length=3, max_length=100)
    start: str
    end: str
    metric: str = Field(default="sales", pattern="^(sales|revenue)$")
    reward: str = Field(default="", max_length=300)
    terms: str = Field(default="", max_length=1500)


@router.post("/contests")
async def create_contest(body: ContestIn, admin: dict = Depends(require_admin)):
    try:
        s, e = datetime.fromisoformat(body.start), datetime.fromisoformat(body.end)
    except ValueError:
        raise HTTPException(422, "Use dates like 2026-12-01.")
    if e < s:
        raise HTTPException(422, "End date is before the start date.")
    cid = "CT-" + uuid.uuid4().hex[:8]
    await contests.insert_one({"id": cid, **body.model_dump(), "created_at": _now()})
    return {"id": cid}


@router.delete("/contests/{cid}")
async def delete_contest(cid: str, admin: dict = Depends(require_admin)):
    await contests.delete_one({"id": cid})
    return {"ok": True}


async def leaderboard(c: dict) -> list[dict]:
    start = datetime.fromisoformat(c["start"]).replace(tzinfo=timezone.utc)
    end = datetime.fromisoformat(c["end"]).replace(tzinfo=timezone.utc) + timedelta(days=1)
    score: dict[str, float] = {}
    async for e in commissions.find({"at": {"$gte": start, "$lt": end}}):
        v = (1 if e["net"] > 0 else -1) if c["metric"] == "sales" else e["net"]
        score[e["code"]] = score.get(e["code"], 0) + v
    names = {a["code"]: a["name"] for a in await accounts.find({"role": "partner"}).to_list(2000) if a.get("code")}
    rows = sorted(({"code": k, "name": mask_name(names.get(k, "")), "score": round(v, 2)} for k, v in score.items() if v > 0), key=lambda r: -r["score"])
    for i, r in enumerate(rows, 1):
        r["rank"] = i
    return rows


@router.get("/contests")
async def list_contests(admin: dict = Depends(require_admin)):
    return [{**{k: v for k, v in c.items() if k not in ("_id", "created_at")}, "leaderboard": await leaderboard(c)} for c in await contests.find({}).sort("created_at", -1).to_list(100)]


@router.get("/partner/contests")
async def partner_contests(acc: dict = Depends(_current_account)):
    _partner_only(acc)
    out = []
    for c in await contests.find({}).sort("created_at", -1).to_list(100):
        lb = await leaderboard(c)
        me = next((r for r in lb if r["code"] == acc["code"]), None)
        out.append({**{k: v for k, v in c.items() if k not in ("_id", "created_at")}, "top": lb[:10], "my_rank": me["rank"] if me else None, "my_score": me["score"] if me else 0})
        for r in out[-1]["top"]:
            r.pop("code", None)
    return out


# ───────────────────────── client KYC completion ─────────────────────────
async def _locate(ref: str):
    rec = await orders.find_one({"order_id": ref})
    if rec:
        return orders, {"order_id": ref}, rec
    rec = await subs.find_one({"subscription_id": ref})
    if rec:
        return subs, {"subscription_id": ref}, rec
    raise HTTPException(404, "Not found")


@router.get("/kyc/{ref}")
@limiter.limit("20/minute")
async def kyc_info(request: Request, ref: str, t: str = ""):
    _, _, rec = await _locate(ref)
    if not t or not rec.get("kyc_token") or not secrets.compare_digest(t, rec["kyc_token"]):
        raise HTTPException(403, "Invalid link")
    return {"name": rec["name"], "pan_masked": rec.get("pan_masked"), "status": rec.get("kyc_review") or "pending", "kyc_ok": bool(rec.get("kyc_ok"))}


@router.post("/kyc/{ref}")
@limiter.limit("5/minute")
async def kyc_submit(request: Request, ref: str, t: str = Form(...), signed_name: str = Form(...), consent: bool = Form(False),
                     pan_doc: UploadFile = File(None), id_doc: UploadFile = File(None), address_proof: UploadFile = File(None)):
    coll, flt, rec = await _locate(ref)
    if not t or not rec.get("kyc_token") or not secrets.compare_digest(t, rec["kyc_token"]):
        raise HTTPException(403, "Invalid link")
    if rec.get("kyc_ok"):
        return {"ok": True, "status": "approved"}
    if not consent or len(signed_name.strip()) < 3:
        raise HTTPException(422, "Please type your full name and accept the KYC declaration.")
    blobs = await _read_kyc_files({"pan_doc": pan_doc, "id_doc": id_doc, "address_proof": address_proof})
    await client_kyc.delete_many({"ref": ref})
    for k, (data, kind) in blobs.items():
        await client_kyc.insert_one({"ref": ref, "doc": k, "content_type": kind, "data": enc_bytes(data), "at": _now()})
    ip = request.client.host if request.client else ""
    await coll.update_one(flt, {"$set": {"kyc_review": "submitted", "kyc_signed_name": signed_name.strip(), "kyc_submitted_at": _now(), "kyc_ip": ip}})
    return {"ok": True, "status": "submitted"}


@router.get("/kyc-queue")
async def kyc_queue(admin: dict = Depends(require_admin)):
    out = []
    for coll, key in ((orders, "order_id"), (subs, "subscription_id")):
        for r in await coll.find({"kyc_review": "submitted"}).to_list(500):
            out.append({"ref": r[key], "name": r["name"], "pan_masked": r.get("pan_masked"), "kra_status": r.get("kra_status"), "submitted_at": _iso(r.get("kyc_submitted_at")),
                        "docs": [d["doc"] async for d in client_kyc.find({"ref": r[key]}, {"doc": 1})]})
    return out


@router.get("/kyc/{ref}/file/{doc}")
async def kyc_file(ref: str, doc: str, admin: dict = Depends(require_admin)):
    d = await client_kyc.find_one({"ref": ref, "doc": doc})
    if not d:
        raise HTTPException(404, "Not found")
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "client_kyc_download", "target": ref, "doc": doc})
    media = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg"}.get(d["content_type"], "application/octet-stream")
    return Response(dec_bytes(d["data"]), media_type=media, headers={"Cache-Control": "no-store"})


class KycDecision(BaseModel):
    approve: bool
    note: str = Field(default="", max_length=200)


@router.post("/kyc/{ref}/decision")
async def kyc_decision(ref: str, body: KycDecision, admin: dict = Depends(require_admin)):
    """Admin verifies the documents and files the KYC with the KRA, then approves here. Approval marks the client KYC-complete."""
    coll, flt, rec = await _locate(ref)
    if rec.get("kyc_review") != "submitted":
        raise HTTPException(409, "No KYC submission waiting for review.")
    upd = {"kyc_review": "approved" if body.approve else "rejected", "kyc_note": body.note, "kyc_reviewed_by": admin.get("sub"), "kyc_reviewed_at": _now()}
    if body.approve:
        upd.update({"kyc_ok": True, "kra_status": "submitted_to_kra"})
    await coll.update_one(flt, {"$set": upd})
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "client_kyc_" + upd["kyc_review"], "target": ref})
    cc = await partner_cc(rec.get("referral"))
    msg = ("Your KYC has been verified. Your research delivery will continue without any break." if body.approve
           else "We could not accept your KYC documents. " + escape(body.note or "Please submit clear copies again") + " using the same link in your earlier mail.")
    _fire(_email(rec["email"], "Your TFD Research Desk KYC update", _wrap("KYC update", f'<p style="color:#33425c;line-height:1.6">Hi {escape(rec["name"].split()[0])}, {msg}</p>'), cc))
    return {"ok": True, "status": upd["kyc_review"]}
