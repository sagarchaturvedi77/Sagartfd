"""Research Desk operations: commissions, refunds, call delivery log, payouts, contests, client KYC step (in-memory Mongo)."""
import os
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x" * 32)
from cryptography.fernet import Fernet
os.environ["KYC_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
import asyncio
from datetime import datetime, timedelta, timezone
import pytest

mm = pytest.importorskip("mongomock_motor")
from fastapi.testclient import TestClient

import database
import research_ledger as rl
import research_ops as ops
import research_partner as rp
import research_routes as rr
import research_autopay as ra
import server
from auth_utils import create_access_token

NOW = datetime.now(timezone.utc)


@pytest.fixture()
def env(monkeypatch):
    db = mm.AsyncMongoMockClient()["t"]
    for name, coll in (("accounts", "a"), ("kyc_docs", "k"), ("otps", "o"), ("audit", "u")):
        monkeypatch.setattr(rp, name, db[coll])
    monkeypatch.setattr(database, "research_accounts_collection", db["a"])
    monkeypatch.setattr(rl, "accounts", db["a"]); monkeypatch.setattr(rl, "ledger", db["comm"]); monkeypatch.setattr(rl, "payouts", db["pay"])
    for attr, coll in (("accounts", "a"), ("audit", "u"), ("calls", "calls"), ("client_kyc", "ckyc"), ("commissions", "comm"), ("contests", "ct"),
                       ("deliveries", "dl"), ("leads", "leads"), ("orders", "orders"), ("payouts", "pay"), ("refunds", "ref"), ("subs", "subs")):
        monkeypatch.setattr(ops, attr, db[coll])
    monkeypatch.setattr(ra, "research_subscriptions_collection", db["subs"])
    monkeypatch.setattr(rp, "_send_email", lambda *a, **k: (True, "ok")); monkeypatch.setattr(rp, "email_configured", lambda: True)
    monkeypatch.setattr(rr, "_send_email", lambda *a, **k: (True, "ok")); monkeypatch.setattr(rr, "email_configured", lambda: True)
    import auth_utils
    monkeypatch.setattr(auth_utils, "users_collection", db["users"])
    asyncio.run(db["users"].insert_one({"id": "admin-1", "is_active": True}))
    c = TestClient(server.app)
    c.db = db
    rp.limiter.reset()
    return c


def H():
    return {"Authorization": "Bearer " + create_access_token("admin-1", "admin")}


def make_partner(c, mobile="9876543210", email="ravi@example.com", kyc_done=True):
    d = c.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": mobile, "email": email, "city": "Bhopal"}, headers=H()).json()
    upd = {"kyc_pending": False, "bank": {"acct_masked": "XXXX1234"}} if kyc_done else {}
    if upd:
        asyncio.run(c.db["a"].update_one({"id": d["id"]}, {"$set": upd}))
    return d


def order(c, ref, paid_days_ago=1, months=3, total=1180, net=1000, status="paid", mobile="9000000001", **kw):
    o = {"order_id": "RES-" + ref, "status": status, "name": "Client One", "mobile": mobile, "email": "c@example.com", "referral": ref, "city": "Indore",
         "price": {"plan_name": "Swing", "months": months, "total": total, "net": net, "daily": False}, "created_at": NOW - timedelta(days=paid_days_ago),
         "paid_at": NOW - timedelta(days=paid_days_ago), **kw}
    asyncio.run(c.db["orders"].insert_one(o))
    return o["order_id"]


def test_commission_is_70_percent_idempotent_and_reversed_on_refund(env, monkeypatch):
    p = make_partner(env)
    oid = order(env, p["code"], paid_days_ago=1)
    assert asyncio.run(rl.record(f"order:{oid}", p["code"], 1000, oid, "order")) is True
    assert asyncio.run(rl.record(f"order:{oid}", p["code"], 1000, oid, "order")) is False
    assert asyncio.run(rl.balance(p["code"]))["earned"] == 700
    refunded = []

    async def fake(order_id, rid, amt, note=""):
        refunded.append((order_id, amt)); return {"refund_status": "PENDING"}
    monkeypatch.setattr(ops.rcf, "create_refund", fake)
    q = env.get(f"/api/research/ops/refund-quote/{oid}", headers=H()).json()
    assert q["eligible"] and q["amount"] == 1180 and "Free-look" in q["reason"]
    r = env.post(f"/api/research/ops/refund/{oid}", json={}, headers=H())
    assert r.status_code == 200 and r.json()["status"] == "refunded" and refunded == [(oid, 1180)]
    assert asyncio.run(rl.balance(p["code"]))["earned"] == 0
    assert env.post(f"/api/research/ops/refund/{oid}", json={}, headers=H()).status_code == 409   # cannot refund twice


def test_refund_is_pro_rata_after_free_look_and_no_breakage_fee(env):
    p = make_partner(env)
    oid = order(env, p["code"], paid_days_ago=30, months=3, total=900)     # 30 of 90 days used -> 2/3 unexpired
    q = env.get(f"/api/research/ops/refund-quote/{oid}", headers=H()).json()
    assert q["amount"] == 600 and "Pro-rata" in q["reason"]


def test_call_delivery_log_skips_failed_debit_and_tracks_receipts(env, monkeypatch):
    oid = order(env, "X", paid_days_ago=2)
    expired = order(env, "Y", paid_days_ago=200, months=1, mobile="9000000002")
    asyncio.run(env.db["subs"].insert_many([
        {"subscription_id": "RESS-A", "status": "active", "name": "Auto One", "mobile": "9000000003", "kind": "daily", "charges": [{"status": "paid"}]},
        {"subscription_id": "RESS-B", "status": "active", "name": "Auto Two", "mobile": "9000000004", "kind": "daily", "charges": [{"status": "failed"}]}]))
    r = env.post("/api/research/ops/calls", json={"title": "BUY ABC", "body": "Entry 100 SL 95 T 110"}, headers=H()).json()
    assert r["recipients"] == 2
    rows = env.get(f"/api/research/ops/calls/{r['id']}/deliveries", headers=H()).json()
    assert {d["client_ref"] for d in rows} == {oid, "RESS-A"} and all(d["mobile"].startswith("XXXXXX") for d in rows)
    assert all(d["status"] == "queued" for d in rows)                 # WhatsApp not configured in tests: stays queued, nothing lost
    asyncio.run(env.db["dl"].update_one({"client_ref": "RESS-A"}, {"$set": {"wamid": "wamid.1", "status": "sent"}}))
    asyncio.run(ops.apply_receipt("wamid.1", "delivered")); asyncio.run(ops.apply_receipt("wamid.1", "sent"))   # late 'sent' must not go backwards
    assert asyncio.run(env.db["dl"].find_one({"client_ref": "RESS-A"}))["status"] == "delivered"
    assert env.get("/api/research/ops/calls", headers=H()).json()[0]["delivery"]["delivered"] == 1


def test_kyc_hold_env_holds_unverified_clients(env, monkeypatch):
    order(env, "X", paid_days_ago=2, kyc_ok=False)
    order(env, "Z", paid_days_ago=2, kyc_ok=True, mobile="9000000009")
    monkeypatch.setenv("RESEARCH_REQUIRE_KYC_FOR_DELIVERY", "true")
    r = env.post("/api/research/ops/calls", json={"title": "SELL XYZ", "body": "Exit at 50"}, headers=H()).json()
    assert r["recipients"] == 2 and r["held_for_kyc"] == 1


def test_payout_needs_kyc_and_cannot_exceed_balance(env):
    p = make_partner(env, kyc_done=False)
    oid = order(env, p["code"])
    asyncio.run(rl.record(f"order:{oid}", p["code"], 1000, oid, "order"))
    assert env.post("/api/research/ops/payouts", json={"partner_id": p["id"], "amount": 100}, headers=H()).status_code == 409
    asyncio.run(env.db["a"].update_one({"id": p["id"]}, {"$set": {"kyc_pending": False, "bank": {"acct_masked": "XXXX1234"}}}))
    assert env.post("/api/research/ops/payouts", json={"partner_id": p["id"], "amount": 5000}, headers=H()).status_code == 422
    ok = env.post("/api/research/ops/payouts", json={"partner_id": p["id"], "amount": 500, "tds": 5, "utr": "UTR1"}, headers=H())
    assert ok.status_code == 200 and ok.json()["balance_after"] == 200
    led = env.get("/api/research/ops/partners/ledger", headers=H()).json()
    assert led[0]["earned"] == 700 and led[0]["paid"] == 500 and led[0]["balance"] == 200


def test_partner_sees_masked_leads_and_own_summary(env):
    p = make_partner(env)
    order(env, p["code"])
    tok = env.post("/api/research/account/login", json={"id": p["id"], "password": p["password"], "role": "partner"}).json()["token"]
    h = {"Authorization": "Bearer " + tok}
    leads = env.get("/api/research/ops/partner/leads", headers=h).json()
    assert leads[0]["name"] == "C*** O***" and "mobile" not in leads[0] and "email" not in leads[0]
    assert env.get("/api/research/ops/partner/summary", headers=h).json()["balance"] == 0
    assert env.get("/api/research/ops/clients", headers=h).status_code in (401, 403)         # partner token is not an admin


def test_contest_leaderboard_ranks_by_sales(env):
    a, b = make_partner(env), make_partner(env, "9876543211", "b@example.com")
    for i in range(2):
        asyncio.run(rl.record(f"k{i}", a["code"], 1000, f"o{i}", "order"))
    asyncio.run(rl.record("k9", b["code"], 1000, "o9", "order"))
    day = NOW.date().isoformat()
    assert env.post("/api/research/ops/contests", json={"title": "Dec sprint", "start": day, "end": day, "metric": "sales", "reward": "Trip"}, headers=H()).status_code == 200
    lb = env.get("/api/research/ops/contests", headers=H()).json()[0]["leaderboard"]
    assert [r["code"] for r in lb] == [a["code"], b["code"]] and lb[0]["score"] == 2


def test_client_kyc_submit_review_and_approve(env):
    oid = order(env, "X", paid_days_ago=1, kyc_ok=False, kra_status="not_found", kyc_token="tok123", pan_masked="XXXXX1234F")
    assert env.get(f"/api/research/ops/kyc/{oid}?t=bad").status_code == 403
    assert env.get(f"/api/research/ops/kyc/{oid}?t=tok123").json()["status"] == "pending"
    jpg = b"\xff\xd8\xff\xe0" + b"0" * 200
    files = {"pan_doc": ("p.jpg", jpg, "image/jpeg"), "id_doc": ("i.jpg", jpg, "image/jpeg")}
    r = env.post(f"/api/research/ops/kyc/{oid}", data={"t": "tok123", "signed_name": "Client One", "consent": "true"}, files=files)
    assert r.status_code == 200 and r.json()["status"] == "submitted"
    q = env.get("/api/research/ops/kyc-queue", headers=H()).json()
    assert q[0]["ref"] == oid and set(q[0]["docs"]) == {"pan_doc", "id_doc"}
    assert env.get(f"/api/research/ops/kyc/{oid}/file/pan_doc", headers=H()).content == jpg
    assert env.post(f"/api/research/ops/kyc/{oid}/decision", json={"approve": True}, headers=H()).json()["status"] == "approved"
    assert asyncio.run(env.db["orders"].find_one({"order_id": oid}))["kyc_ok"] is True
