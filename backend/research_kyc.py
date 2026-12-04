"""Client PAN verification for the TFD Research Desk checkout (Cashfree Verification Suite, PAN API).

Env (all optional; without keys the check is skipped and the order is stored as pan_status="not_checked"):
  RESEARCH_VERIFY_CLIENT_ID / RESEARCH_VERIFY_SECRET   Verification Suite keys (separate from payment keys)
  RESEARCH_VERIFY_ENV                                   "production" or "sandbox" (default sandbox: fail-safe)
  RESEARCH_PAN_REQUIRED=true                            refuse checkout when PAN is missing (set at launch)
  KYC_ENCRYPTION_KEY                                    Fernet key; when set the PAN is stored encrypted, else only masked
Rules: a PAN that does not exist, or whose registered name does not match, blocks checkout with a clear message.
If the provider itself is down, checkout is NOT blocked; the order is flagged pan_status="unverified" for manual review.
"""
import logging
import os
import re
from datetime import date
from typing import Optional

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
PASS_RESULTS = {"DIRECT_MATCH", "GOOD_PARTIAL_MATCH", "MODERATE_PARTIAL_MATCH"}


class KycFields(BaseModel):
    pan: Optional[str] = Field(default=None, max_length=10)
    dob: Optional[str] = Field(default=None, max_length=10)          # YYYY-MM-DD
    address: Optional[str] = Field(default=None, max_length=200)
    pin: Optional[str] = Field(default=None, max_length=6)
    experience: Optional[str] = Field(default=None, max_length=40)
    capital: Optional[str] = Field(default=None, max_length=40)
    risk: Optional[str] = Field(default=None, max_length=30)
    broker: Optional[str] = Field(default=None, max_length=60)


def _creds():
    return os.environ.get("RESEARCH_VERIFY_CLIENT_ID", ""), os.environ.get("RESEARCH_VERIFY_SECRET", "")


def configured() -> bool:
    a, s = _creds()
    return bool(a and s)


def _base() -> str:
    return "https://api.cashfree.com/verification" if os.environ.get("RESEARCH_VERIFY_ENV", "sandbox").strip().lower() == "production" \
        else "https://sandbox.cashfree.com/verification"


def mask_pan(pan: str) -> str:
    return "XXXXX" + pan[5:9] + pan[9] if pan else ""


def _enc(pan: str) -> Optional[str]:
    key = os.environ.get("KYC_ENCRYPTION_KEY", "")
    if not key:
        return None
    from cryptography.fernet import Fernet
    return Fernet(key.encode()).encrypt(pan.encode()).decode()


def _age_ok(dob: str) -> bool:
    try:
        y, m, d = (int(x) for x in dob.split("-"))
        b, t = date(y, m, d), date.today()
        return (t.year - b.year - ((t.month, t.day) < (b.month, b.day))) >= 18
    except Exception:
        return False


async def _remote(pan: str, name: str) -> dict:
    a, s = _creds()
    async with httpx.AsyncClient(timeout=15.0) as cli:
        r = await cli.post(f"{_base()}/pan", headers={"x-client-id": a, "x-client-secret": s, "x-api-version": "2022-10-26", "Content-Type": "application/json"},
                           json={"pan": pan, "name": name})
    if r.status_code >= 500 or r.status_code in (401, 403, 429):
        raise RuntimeError(f"provider {r.status_code}")
    return {"http": r.status_code, **(r.json() if r.content else {})}


async def vet_client(body: KycFields, name: str) -> dict:
    """Validate PAN/DOB, verify with the provider, return the fields to store on the order. Raises 422 on a bad/mismatching PAN."""
    pan = (body.pan or "").strip().upper()
    required = os.environ.get("RESEARCH_PAN_REQUIRED", "").lower() == "true"
    if not pan:
        if required:
            raise HTTPException(422, "Please enter your PAN.")
        return {"pan_status": "not_provided"}
    if not PAN_RE.match(pan):
        raise HTTPException(422, "Enter a valid 10-character PAN (like ABCDE1234F).")
    if body.dob and not _age_ok(body.dob):
        raise HTTPException(422, "You must be 18 or older, and the date of birth must be valid.")
    out = {"pan_masked": mask_pan(pan), "pan_enc": _enc(pan), "dob": body.dob, "address": body.address, "pin": body.pin,
           "profile": {"experience": body.experience, "capital": body.capital, "risk": body.risk, "broker": body.broker}}
    if not configured():
        return {**out, "pan_status": "not_checked"}
    try:
        res = await _remote(pan, name.strip())
    except Exception as e:
        logger.warning("PAN verification unavailable: %s", e)
        return {**out, "pan_status": "unverified"}
    if res.get("http") != 200 or not res.get("valid"):
        raise HTTPException(422, "This PAN could not be verified. Please check the number and try again.")
    result = str(res.get("name_match_result") or "").upper()
    if result not in PASS_RESULTS:
        raise HTTPException(422, "The name does not match the name on this PAN. Please enter your name exactly as on your PAN card.")
    return {**out, "pan_status": "verified", "pan_name_match": result, "pan_registered_name": res.get("registered_name")}
