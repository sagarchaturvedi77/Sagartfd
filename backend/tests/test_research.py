import base64, hashlib, hmac, json, os, sys

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "tfd_test")
os.environ.setdefault("JWT_SECRET", "test-secret")
os.environ.setdefault("CASHFREE_APP_ID", "test_app")
os.environ.setdefault("CASHFREE_SECRET_KEY", "test_secret")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import pytest
from fastapi.testclient import TestClient

from backend.research_pricing import PricingError, compute_price
from backend.server import app

client = TestClient(app)


def test_pricing_matches_browser_rules():
    assert compute_price("swing", 1)["total"] == 7079
    c = compute_price("combo", 6, "WELCOME10")
    assert (c["fee"], c["coupon_off"], c["net"], c["gst"], c["total"]) == (71999, 7200, 64799, 11664, 76463)
    assert compute_price("intraday", 0)["total"] == 589


@pytest.mark.parametrize("args", [("nope", 1), ("swing", 2), ("swing", 1, "BAD"), ("swing", 0, "WELCOME10")])
def test_pricing_rejects_bad_input(args):
    with pytest.raises(PricingError):
        compute_price(*args)


ORDER = {"plan_id": "swing", "months": 1, "name": "Test User", "mobile": "9876543210", "email": "t@example.com", "consent": True}


def test_production_orders_blocked_until_enabled(monkeypatch):
    monkeypatch.setenv("CASHFREE_ENV", "production")
    monkeypatch.delenv("RESEARCH_PAYMENTS_ENABLED", raising=False)
    r = client.post("/api/research/orders", json=ORDER)
    assert r.status_code == 503 and "SEBI" in r.json()["detail"]


def test_order_validation(monkeypatch):
    monkeypatch.setenv("CASHFREE_ENV", "sandbox")
    assert client.post("/api/research/orders", json={**ORDER, "consent": False}).status_code == 422
    assert client.post("/api/research/orders", json={**ORDER, "mobile": "12345"}).status_code == 422
    assert client.post("/api/research/orders", json={**ORDER, "months": 0}).status_code == 422  # daily needs Subscriptions


def test_webhook_rejects_bad_signature():
    r = client.post("/api/research/payment/webhook", content=b"{}", headers={"x-webhook-timestamp": "1", "x-webhook-signature": "bad"})
    assert r.status_code == 401


def test_webhook_signature_roundtrip_ignores_non_research_orders():
    body = json.dumps({"type": "PAYMENT_SUCCESS_WEBHOOK", "data": {"order": {"order_id": "INT-xyz"}, "payment": {}}}).encode()
    from backend import cashfree_client as cf
    ts = "1700000000"
    sig = base64.b64encode(hmac.new(cf.CASHFREE_SECRET_KEY.encode(), ts.encode() + body, hashlib.sha256).digest()).decode()
    r = client.post("/api/research/payment/webhook", content=body, headers={"x-webhook-timestamp": ts, "x-webhook-signature": sig})
    assert r.status_code == 200 and r.json()["status"] == "ignored"


def test_whatsapp_verify():
    os.environ["WHATSAPP_VERIFY_TOKEN"] = "tok"
    ok = client.get("/api/research/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "123"})
    assert ok.status_code == 200 and ok.text == "123"
    assert client.get("/api/research/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "1"}).status_code == 403
