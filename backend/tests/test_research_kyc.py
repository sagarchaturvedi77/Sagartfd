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


def test_not_configured_skips_check_but_stores_masked(monkeypatch):
    monkeypatch.delenv("RESEARCH_VERIFY_CLIENT_ID", raising=False)
    out = vet("ABCDE1234F")
    assert out["pan_status"] == "not_checked" and out["pan_masked"] == "XXXXX1234F"


def test_bad_format_and_underage_rejected(monkeypatch):
    for pan, dob in (("ABC12", "1990-01-01"), ("ABCDE1234F", "2015-01-01")):
        with pytest.raises(HTTPException) as e:
            vet(pan, dob=dob)
        assert e.value.status_code == 422


def test_required_flag(monkeypatch):
    monkeypatch.setenv("RESEARCH_PAN_REQUIRED", "true")
    with pytest.raises(HTTPException):
        asyncio.run(rk.vet_client(rk.KycFields(), "Ravi Sharma"))


def test_verified_mismatch_invalid_and_outage(monkeypatch):
    monkeypatch.setenv("RESEARCH_VERIFY_CLIENT_ID", "a"); monkeypatch.setenv("RESEARCH_VERIFY_SECRET", "b")
    ok = vet("ABCDE1234F", remote=lambda p, n: _co({"http": 200, "valid": True, "name_match_result": "DIRECT_MATCH", "registered_name": "RAVI SHARMA"}), monkeypatch=monkeypatch)
    assert ok["pan_status"] == "verified"
    with pytest.raises(HTTPException) as e:
        vet("ABCDE1234F", remote=lambda p, n: _co({"http": 200, "valid": True, "name_match_result": "NO_MATCH"}), monkeypatch=monkeypatch)
    assert "name" in e.value.detail
    with pytest.raises(HTTPException):
        vet("ABCDE1234F", remote=lambda p, n: _co({"http": 200, "valid": False}), monkeypatch=monkeypatch)

    async def boom(p, n):
        raise RuntimeError("down")
    assert vet("ABCDE1234F", remote=boom, monkeypatch=monkeypatch)["pan_status"] == "unverified"


async def _co(v):
    return v
