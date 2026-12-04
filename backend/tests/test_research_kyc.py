import os
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x" * 32)
import asyncio
import pytest
from fastapi import HTTPException

import research_kyc as rk


def vet(pan, name="Ravi Sharma", dob="1990-05-01", remote=None, monkeypatch=None):
    if remote:
        monkeypatch.setattr(rk, "_remote", remote)
    return asyncio.run(rk.vet_client(rk.KycFields(pan=pan, dob=dob, address="x", pin="462001"), name))


def test_no_kra_config_stores_masked_and_unchecked(monkeypatch):
    monkeypatch.delenv("RESEARCH_KRA_URL", raising=False)
    out = vet("ABCDE1234F")
    assert out["kra_status"] == "unchecked" and out["pan_masked"] == "XXXXX1234F" and out["kyc_ok"] is False


def test_bad_format_and_underage_rejected(monkeypatch):
    for pan, dob in (("ABC12", "1990-01-01"), ("ABCDE1234F", "2015-01-01")):
        with pytest.raises(HTTPException) as e:
            vet(pan, dob=dob)
        assert e.value.status_code == 422


def test_required_flag(monkeypatch):
    monkeypatch.setenv("RESEARCH_PAN_REQUIRED", "true")
    with pytest.raises(HTTPException):
        asyncio.run(rk.vet_client(rk.KycFields(), "Ravi Sharma"))


def test_vet_runs_kra_check(monkeypatch):
    monkeypatch.setenv("RESEARCH_KRA_URL", "http://x"); monkeypatch.setenv("RESEARCH_KRA_KEY", "k")

    async def ok(pan):
        return {"kyc_status": "KYC VERIFIED"}
    monkeypatch.setattr(rk, "_kra_remote", ok)
    out = vet("ABCDE1234F")
    assert out["kra_status"] == "validated" and out["kyc_ok"] is True and "pan_status" not in out


async def _co(v):
    return v


def test_classify_kra_statuses():
    c = rk.classify_kra
    assert c({"kyc_status": "KYC VERIFIED", "kra": "CVL"}) == "validated"
    assert c({"status": "Validated"}) == "validated"
    assert c({"status": "KYC Registered"}) == "registered"
    assert c({"status": "On Hold"}) == "on_hold"
    assert c({"status": "Rejected"}) == "rejected"
    assert c({"status": "Not Found"}) == "not_found" and c({"status": "KYC NOT VERIFIED"}) == "not_found"
    assert c({}) == "unchecked" and c({"foo": 1}) == "unchecked"


def test_kra_check_flags_and_never_raises(monkeypatch):
    monkeypatch.delenv("RESEARCH_KRA_URL", raising=False)
    assert asyncio.run(rk.kra_check("ABCDE1234F")) == {"kra_status": "unchecked", "kyc_ok": False}
    monkeypatch.setenv("RESEARCH_KRA_URL", "http://x"); monkeypatch.setenv("RESEARCH_KRA_KEY", "k")

    async def ok(pan):
        return {"kyc_status": "KYC VERIFIED"}

    async def hold(pan):
        return {"kyc_status": "ON HOLD"}

    async def down(pan):
        raise RuntimeError("503")
    monkeypatch.setattr(rk, "_kra_remote", ok)
    assert asyncio.run(rk.kra_check("ABCDE1234F"))["kyc_ok"] is True
    monkeypatch.setattr(rk, "_kra_remote", hold)
    assert asyncio.run(rk.kra_check("ABCDE1234F")) == {"kra_status": "on_hold", "kyc_ok": False}
    monkeypatch.setattr(rk, "_kra_remote", down)
    assert asyncio.run(rk.kra_check("ABCDE1234F"))["kra_status"] == "unchecked"
