"""Integration-style test of the partner/researcher flow against an in-memory Mongo (mongomock-motor)."""
import os
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x" * 32)
from cryptography.fernet import Fernet
os.environ["KYC_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
import asyncio
import hashlib
import pytest

mm = pytest.importorskip("mongomock_motor")
from fastapi.testclient import TestClient

import research_partner as rp
import server
from auth_utils import create_access_token


@pytest.fixture()
def client(monkeypatch):
    db = mm.AsyncMongoMockClient()["t"]
    for name, coll in (("accounts", "a"), ("kyc_docs", "k"), ("otps", "o"), ("audit", "u")):
        monkeypatch.setattr(rp, name, db[coll])
    sent, atts = [], []

    def fake_send(to, subject, html, *a, **k):
        sent.append((to, subject, html)); atts.append((to, a[0] if a else None)); return True, "sent"
    monkeypatch.setattr(rp, "_send_email", fake_send)
    monkeypatch.setattr(rp, "email_configured", lambda: True)
    import auth_utils
    users = db["users"]
    monkeypatch.setattr(auth_utils, "users_collection", users)
    asyncio.run(users.insert_many([{"id": "admin-1", "is_active": True}, {"id": "emp-1", "is_active": True}]))
    c = TestClient(server.app)
    c.sent = sent
    c.atts = atts
    c.db = db
    return c


def admin_headers():
    return {"Authorization": "Bearer " + create_access_token("admin-1", "admin")}


def test_admin_adds_partner_and_partner_logs_in(client):
    r = client.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": "9876543210", "email": "ravi@example.com", "city": "Bhopal"}, headers=admin_headers())
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["id"].startswith("TFDP") and d["code"].startswith("TFD-P-") and d["link"].endswith(d["code"]) and rp.strong_password(d["password"])
    # login works, wrong password doesn't
    ok = client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"], "role": "partner"})
    assert ok.status_code == 200 and ok.json()["account"]["id"] == d["id"] and "password_hash" not in ok.text
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": "nope1234", "role": "partner"}).status_code == 401
    # duplicate mobile rejected
    assert client.post("/api/research/admin/partners", json={"name": "X Y", "mobile": "9876543210", "email": "o@example.com"}, headers=admin_headers()).status_code == 409
    # token works on /me; staff admin token does not
    tok = ok.json()["token"]
    assert client.get("/api/research/account/me", headers={"Authorization": "Bearer " + tok}).status_code == 200
    assert client.get("/api/research/account/me", headers=admin_headers()).status_code == 401


def test_admin_endpoints_need_admin(client):
    assert client.post("/api/research/admin/researchers", json={"name": "A B", "mobile": "9876543210", "email": "a@example.com"}).status_code == 401
    emp = {"Authorization": "Bearer " + create_access_token("emp-1", "employee")}
    assert client.post("/api/research/admin/researchers", json={"name": "A B", "mobile": "9876543210", "email": "a@example.com"}, headers=emp).status_code in (401, 403)


def test_researcher_role_and_lockout(client):
    d = client.post("/api/research/admin/researchers", json={"name": "Anil Verma", "mobile": "9123456780", "email": "anil@example.com"}, headers=admin_headers()).json()
    assert d["id"].startswith("RSCH") and d["code"] is None
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"], "role": "partner"}).status_code == 401   # wrong role
    for _ in range(5):
        client.post("/api/research/account/login", json={"id": d["id"], "password": "wrong123", "role": "researcher"})
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"], "role": "researcher"}).status_code == 429


def test_suspend_blocks_login(client):
    d = client.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": "9876543210", "email": "ravi@example.com"}, headers=admin_headers()).json()
    assert client.post(f"/api/research/admin/accounts/{d['id']}/status", json={"status": "suspended"}, headers=admin_headers()).status_code == 200
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"]}).status_code == 403


def _aad():
    for d in range(10):
        n = "23456789012" + str(d)
        if rp.aadhaar_ok(n):
            return n


def test_self_registration_encrypts_kyc(client):
    client.post("/api/research/account/otp", json={"email": "meena@example.com", "purpose": "signup"})
    # read OTP hash and brute the 6 digits (test only)
    rec = client.db["o"]
    import asyncio
    doc = asyncio.run(rec.find_one({"email": "meena@example.com"}))
    code = next(f"{i:06d}" for i in range(10**6) if hashlib.sha256(("meena@example.com" + f"{i:06d}").encode()).hexdigest() == doc["hash"])
    pdf = ("f.pdf", b"%PDF-1.4 secret-kyc", "application/pdf")
    files = {k: pdf for k in ("photo", "pan_doc", "aadhaar_front", "aadhaar_back", "bank_doc")}
    form = dict(name="Meena Rao", mobile="9812345670", email="meena@example.com", dob="1990-05-05", occupation="Teacher", password="Secret123", address="12 MG Road",
                city="Indore", state="Madhya Pradesh", pin="452001", pan="ABCDE1234F", aadhaar=_aad(), bank_holder="Meena Rao", bank_name="HDFC", bank_account="123456789012",
                bank_ifsc="HDFC0001234", signed_name="Meena Rao", otp=code, consent="true", agreement="true")
    bad = client.post("/api/research/partner/register", data={**form, "otp": "000000"}, files=files)
    assert bad.status_code == 422
    r = client.post("/api/research/partner/register", data=form, files=files)
    assert r.status_code == 200, r.text
    # nothing sensitive in clear text in DB
    dump = repr(asyncio.run(client.db["a"].find_one({"id": r.json()["id"]}))) + repr(asyncio.run(client.db["k"].find_one({})))
    assert "ABCDE1234F" not in dump and form["aadhaar"] not in dump and "123456789012" not in dump and "secret-kyc" not in dump
    # admin can download decrypted doc; non-admin cannot
    pid = r.json()["id"]
    got = client.get(f"/api/research/admin/partners/{pid}/kyc/pan_doc", headers=admin_headers())
    assert got.status_code == 200 and got.content == b"%PDF-1.4 secret-kyc"
    assert client.get(f"/api/research/admin/partners/{pid}/kyc/pan_doc").status_code == 401
    # duplicate PAN blocked
    client.post("/api/research/account/otp", json={"email": "other@example.com", "purpose": "signup"})
    doc2 = asyncio.run(rec.find_one({"email": "other@example.com"}))
    code2 = next(f"{i:06d}" for i in range(10**6) if hashlib.sha256(("other@example.com" + f"{i:06d}").encode()).hexdigest() == doc2["hash"])
    dup = client.post("/api/research/partner/register", data={**form, "email": "other@example.com", "mobile": "9812345671", "otp": code2}, files=files)
    assert dup.status_code == 409
    # a non-image file posing as PDF is refused


def test_welcome_mails_have_credentials_links_and_terms(client):
    import time
    d = client.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": "9876543210", "email": "ravi@example.com"}, headers=admin_headers()).json()
    r = client.post("/api/research/admin/researchers", json={"name": "Anil Verma", "mobile": "9123456780", "email": "anil@example.com"}, headers=admin_headers()).json()
    time.sleep(0.3)
    mails = {to: html for to, _, html in client.sent}
    p, a = mails["ravi@example.com"], mails["anil@example.com"]
    for must in (d["id"], d["password"], d["link"], "partner-login.html", "legal.html", "70% of the net plan fee", "Partner Agreement"):
        assert must in p
    assert all(att and att[0][0].endswith(".pdf") and att[0][1][:4] == b"%PDF" for _, att in client.atts if _ in ("ravi@example.com", "anil@example.com"))
    for must in (r["id"], r["password"], "research.html", "legal.html", "Researcher Terms", "front-running"):
        assert must in a


def test_forgot_password_by_mobile_masks_email_and_resets(client):
    import re, time
    d = client.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": "9876543210", "email": "ravi.sharma@gmail.com"}, headers=admin_headers()).json()
    time.sleep(0.2); client.sent.clear()
    rp.limiter.reset()
    r = client.post("/api/research/account/forgot", json={"id": "9876543210"})
    assert r.status_code == 200 and r.json()["email_hint"] == "r***a@g***.com" and "ravi.sharma" not in r.text
    time.sleep(0.3)
    code = re.search(r"letter-spacing:3px\">(\d{6})<", client.sent[-1][2]).group(1)
    assert client.sent[-1][0] == "ravi.sharma@gmail.com"
    assert client.post("/api/research/account/password/reset", json={"id": "9876543210", "otp": "000000", "new_password": "Newpass123"}).status_code == 422
    assert client.post("/api/research/account/password/reset", json={"id": "9876543210", "otp": code, "new_password": "Newpass123"}).status_code == 200
    rp.limiter.reset()
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": "Newpass123", "role": "partner"}).status_code == 200
    assert client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"], "role": "partner"}).status_code == 401
    # unknown number: same reply, no hint, nothing sent
    n = len(client.sent)
    u = client.post("/api/research/account/forgot", json={"id": "9000000000"})
    assert u.status_code == 200 and u.json()["email_hint"] is None
    time.sleep(0.2); assert len(client.sent) == n


def test_admin_created_partner_completes_kyc_and_mail_status(client, monkeypatch):
    import time
    d = client.post("/api/research/admin/partners", json={"name": "Meena Rao", "mobile": "9812345670", "email": "meena@example.com"}, headers=admin_headers()).json()
    assert d["email_sent"] is True and "m***a@e***.com" in d["email_note"]
    rp.limiter.reset()
    tok = client.post("/api/research/account/login", json={"id": d["id"], "password": d["password"], "role": "partner"}).json()["token"]
    H = {"Authorization": "Bearer " + tok}
    assert client.get("/api/research/account/me", headers=H).json()["account"]["kyc_pending"] is True
    client.post("/api/research/account/otp", json={"email": "meena@example.com", "purpose": "kyc"})
    doc = asyncio.run(client.db["o"].find_one({"email": "meena@example.com", "purpose": "kyc"}))
    code = next(f"{i:06d}" for i in range(10**6) if hashlib.sha256(("meena@example.com" + f"{i:06d}").encode()).hexdigest() == doc["hash"])
    pdf = ("f.pdf", b"%PDF-1.4 secret-kyc", "application/pdf")
    files = {k: pdf for k in ("photo", "pan_doc", "aadhaar_front", "aadhaar_back", "bank_doc")}
    form = dict(dob="1990-05-05", occupation="Teacher", address="12 MG Road", city="Indore", state="Madhya Pradesh", pin="452001", pan="ABCDE1234F", aadhaar=_aad(),
                bank_holder="Meena Rao", bank_name="HDFC", bank_account="123456789012", bank_ifsc="HDFC0001234", signed_name="Meena Rao", otp=code, consent="true", agreement="true")
    rp.limiter.reset()
    assert client.post("/api/research/partner/kyc", data={**form, "bank_holder": "Someone Else"}, files=files, headers=H).status_code == 422
    assert client.post("/api/research/partner/kyc", data=form, files=files).status_code == 401
    r = client.post("/api/research/partner/kyc", data=form, files=files, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["account"]["kyc_pending"] is False and r.json()["account"]["pan_masked"].endswith("34F")
    dump = repr(asyncio.run(client.db["a"].find_one({"id": d["id"]}))) + repr(asyncio.run(client.db["k"].find_one({})))
    assert "ABCDE1234F" not in dump and "123456789012" not in dump and "secret-kyc" not in dump
    assert client.get(f"/api/research/admin/partners/{d['id']}/kyc/bank_doc", headers=admin_headers()).content == b"%PDF-1.4 secret-kyc"
    assert client.post("/api/research/partner/kyc", data=form, files=files, headers=H).status_code == 409     # only once
    time.sleep(0.3)
    assert any("KYC" in subj for _, subj, _ in client.sent)
    # test-mail endpoint + failed delivery is reported, not hidden
    assert client.post("/api/research/admin/test-email", json={"to": "me@example.com"}, headers=admin_headers()).json()["sent"] is True
    monkeypatch.setattr(rp, "_send_email", lambda *a, **k: (False, "boom"))
    bad = client.post("/api/research/admin/researchers", json={"name": "Anil Verma", "mobile": "9123456780", "email": "anil@example.com"}, headers=admin_headers()).json()
    assert bad["email_sent"] is False and "boom" in bad["email_note"] and bad["password"]


def test_team_alerts_default_to_new_partner_only(monkeypatch):
    from research_routes import team_notify_enabled
    monkeypatch.delenv("RESEARCH_TEAM_NOTIFY", raising=False)
    assert team_notify_enabled("partner")
    assert not any(team_notify_enabled(k) for k in ("order", "autopay", "autopay_fail", "lead", "kyc", "stop"))
    monkeypatch.setenv("RESEARCH_TEAM_NOTIFY", "partner,autopay_fail")
    assert team_notify_enabled("autopay_fail") and not team_notify_enabled("order")
    monkeypatch.setenv("RESEARCH_TEAM_NOTIFY", "all")
    assert team_notify_enabled("lead")


def test_autopay_stop_routes_and_partner_cc(client, monkeypatch):
    import database, research_routes as rr, research_autopay as ra
    db = client.db
    monkeypatch.setattr(database, "research_accounts_collection", db["a"])
    monkeypatch.setattr(ra, "research_subscriptions_collection", db["subs"])
    mails = []
    monkeypatch.setattr(rr, "_send_email", lambda to, subj, html, att=None, cc=None: mails.append((to, subj, cc)) or (True, "ok"))
    monkeypatch.setattr(rr, "email_configured", lambda: True)
    cancelled = []

    async def fake_manage(sid, action):
        cancelled.append((sid, action)); return {}
    monkeypatch.setattr(ra.rcf, "manage_subscription", fake_manage)

    p = client.post("/api/research/admin/partners", json={"name": "Ravi Sharma", "mobile": "9876543210", "email": "ravi@example.com", "city": "Bhopal"}, headers=admin_headers()).json()
    q = client.post("/api/research/admin/partners", json={"name": "Other Pal", "mobile": "9876543211", "email": "other@example.com", "city": "Bhopal"}, headers=admin_headers()).json()

    def sub(i, ref):
        d = {"subscription_id": f"RESS-{i}", "name": "Client One", "mobile": "9000000001", "email": "client@example.com", "status": "active",
             "referral": ref, "cancel_token": "tok" + str(i), "kind": "daily", "price": {"plan_name": "X"}}
        asyncio.run(db["subs"].insert_one(d)); return d
    sub(1, p["code"]); sub(2, p["code"]); sub(3, p["code"]); sub(4, p["code"])

    async def run_cc():
        return await rr.partner_cc(p["code"])
    assert asyncio.run(run_cc()) == ["ravi@example.com"]

    # GET shows a confirm page and does NOT cancel
    assert client.get("/api/research/autopay/RESS-1/cancel?token=tok1").status_code == 200
    assert not cancelled
    assert client.post("/api/research/autopay/RESS-1/cancel?token=bad").status_code == 403
    # client confirms with the token -> cancelled, client mailed with the partner in CC
    assert client.post("/api/research/autopay/RESS-1/cancel?token=tok1").json()["status"] == "cancelled"
    import time; time.sleep(0.2)
    assert any(m[0] == "client@example.com" and m[2] == ["ravi@example.com"] for m in mails)
    # admin cancel
    assert client.post("/api/research/autopay/admin/RESS-2/cancel", headers=admin_headers()).status_code == 200
    # partner: own client yes, someone else's partner no
    lt = lambda a: {"Authorization": "Bearer " + client.post("/api/research/account/login", json={"id": a["id"], "password": a["password"], "role": "partner"}).json()["token"]}
    rp.limiter.reset()
    assert client.post("/api/research/autopay/partner/RESS-3/cancel", headers=lt(q)).status_code == 404
    assert client.post("/api/research/autopay/partner/RESS-3/cancel", headers=lt(p)).status_code == 200
    # WhatsApp STOP cancels by number automatically
    assert asyncio.run(ra.cancel_by_mobile("9000000001", "client (WhatsApp STOP)")) == 1
    assert {c[0] for c in cancelled} == {"RESS-1", "RESS-2", "RESS-3", "RESS-4"}
