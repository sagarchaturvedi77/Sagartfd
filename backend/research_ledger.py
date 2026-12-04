"""Partner commission ledger for the TFD Research Desk.

Rule (partner agreement): the partner earns 70% of the NET fee (excluding GST, after coupon) of every client who bought through
the partner's code. Entries are idempotent (unique `key`), reversed pro-rata on refunds, and paid out through research_payouts.
Kept free of FastAPI/route imports so payment code can call it without circular imports.
"""
import logging
import os
from datetime import datetime, timezone
from typing import Optional

from database import (research_accounts_collection as accounts, research_commissions_collection as ledger,
                      research_payouts_collection as payouts)

logger = logging.getLogger(__name__)
GST_RATE = 0.18


def share() -> float:
    try:
        return float(os.environ.get("RESEARCH_PARTNER_SHARE", "0.70"))
    except ValueError:
        return 0.70


def net_from_total(total: float) -> float:
    """Amount that includes 18% GST -> net fee."""
    return round(total / (1 + GST_RATE), 2)


async def record(key: str, referral: Optional[str], net: float, ref: str, kind: str) -> bool:
    """Credit the partner who owns `referral` (active partner accounts only). Returns True when a new entry was written."""
    code = (referral or "").strip().upper()
    if not code or net <= 0:
        return False
    acc = await accounts.find_one({"role": "partner", "code": code, "status": "active"}, {"id": 1})
    if not acc:
        return False
    res = await ledger.update_one({"key": key}, {"$setOnInsert": {
        "key": key, "code": code, "partner_id": acc["id"], "ref": ref, "kind": kind, "net": round(net, 2),
        "amount": round(net * share(), 2), "at": datetime.now(timezone.utc)}}, upsert=True)
    return bool(res.upserted_id)


async def reverse(ref: str, fraction: float, key: str, kind: str = "refund") -> int:
    """Take back `fraction` (0..1) of every commission earned on `ref` (an order or subscription id). Idempotent per key."""
    fraction = max(0.0, min(1.0, fraction))
    n = 0
    async for e in ledger.find({"ref": ref, "net": {"$gt": 0}}):
        k = f"{key}:{e['key']}"
        res = await ledger.update_one({"key": k}, {"$setOnInsert": {
            "key": k, "code": e["code"], "partner_id": e["partner_id"], "ref": ref, "kind": kind,
            "net": -round(e["net"] * fraction, 2), "amount": -round(e["amount"] * fraction, 2), "at": datetime.now(timezone.utc)}}, upsert=True)
        n += 1 if res.upserted_id else 0
    return n


async def balance(code: str) -> dict:
    earned = 0.0
    async for e in ledger.find({"code": code}):
        earned += e["amount"]
    paid = 0.0
    async for p in payouts.find({"code": code}):
        paid += p["amount"]
    return {"earned": round(earned, 2), "paid": round(paid, 2), "balance": round(earned - paid, 2)}
