"""Client KYC check for the TFD Research Desk checkout: the client's PAN is looked up in the KRA (KYC Registration Agency) records.

SEBI requires a research analyst to check fee-paying clients' KYC with a KRA. Provider neutral: any HTTP API that takes a PAN and returns a status text.
Env (all optional; without them the check is skipped and kra_status="unchecked"):
  RESEARCH_KRA_URL, RESEARCH_KRA_KEY, RESEARCH_KRA_KEY_HEADER (default x-api-key), RESEARCH_KRA_PAN_PARAM (default pan), RESEARCH_KRA_METHOD (GET|POST, default POST)
  RESEARCH_PAN_REQUIRED=true      refuse checkout when PAN is missing (set at launch)
  KYC_ENCRYPTION_KEY              Fernet key; when set the PAN is stored encrypted, else only masked
Result stored on the order: kra_status (validated|registered|on_hold|rejected|not_found|unchecked) and kyc_ok. It never blocks payment (the KYC-completion step
for clients without KRA KYC is still to be built); kyc_ok=False flags the client for follow-up before research delivery starts. If the KRA provider is down
the order is flagged "unchecked" for manual review. Only the PAN format and age (18+) are validated locally; there is no separate PAN-name verification.
"""
import logging
import os
import re
import secrets
from datetime import date
from typing import Optional

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")


class KycFields(BaseModel):
    pan: Optional[str] = Field(default=None, max_length=10)
    dob: Optional[str] = Field(default=None, max_length=10)          # YYYY-MM-DD
    address: Optional[str] = Field(default=None, max_length=200)
    pin: Optional[str] = Field(default=None, max_length=6)
    experience: Optional[str] = Field(default=None, max_length=40)
    capital: Optional[str] = Field(default=None, max_length=40)
    risk: Optional[str] = Field(default=None, max_length=30)
    broker: Optional[str] = Field(default=None, max_length=60)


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


async def vet_client(body: KycFields, name: str) -> dict:
    """Validate PAN format/age, check the PAN in KRA, return the fields to store on the order. Raises 422 only on a bad PAN or an under-18 DOB."""
    pan = (body.pan or "").strip().upper()
    required = os.environ.get("RESEARCH_PAN_REQUIRED", "").lower() == "true"
    if not pan:
        if required:
            raise HTTPException(422, "Please enter your PAN.")
        return {"kra_status": "unchecked", "kyc_ok": False}
    if not PAN_RE.match(pan):
        raise HTTPException(422, "Enter a valid 10-character PAN (like ABCDE1234F).")
    if body.dob and not _age_ok(body.dob):
        raise HTTPException(422, "You must be 18 or older, and the date of birth must be valid.")
    out = {"pan_masked": mask_pan(pan), "pan_enc": _enc(pan), "dob": body.dob, "address": body.address, "pin": body.pin,
           "profile": {"experience": body.experience, "capital": body.capital, "risk": body.risk, "broker": body.broker}}
    kra = await kra_check(pan)
    if kra["kra_status"] in ("not_found", "on_hold", "rejected"):
        kra["kyc_token"] = secrets.token_urlsafe(16)        # lets the client open the KYC-completion page from the mail
    return {**out, **kra}


def kra_configured() -> bool:
    return bool(os.environ.get("RESEARCH_KRA_URL") and os.environ.get("RESEARCH_KRA_KEY"))


def classify_kra(payload: dict) -> str:
    """Map a provider's free-text status to our fixed set (looks for the usual status keys, case-insensitive)."""
    text = ""
    for key in ("kyc_status", "status", "kycStatus", "kra_status", "result"):
        v = payload.get(key) if isinstance(payload, dict) else None
        if isinstance(v, str) and v.strip():
            text = v.upper()
            break
    if not text:
        return "unchecked"
    if "HOLD" in text:
        return "on_hold"
    if "REJECT" in text:
        return "rejected"
    if "NOT" in text or "NO RECORD" in text or "NOT FOUND" in text or "UNVERIF" in text or "NA" == text.strip():
        return "not_found"
    if "VALID" in text or "VERIF" in text:
        return "validated"
    if "REGISTER" in text:
        return "registered"
    return "unchecked"


async def _kra_remote(pan: str) -> dict:
    url, key = os.environ["RESEARCH_KRA_URL"], os.environ["RESEARCH_KRA_KEY"]
    header = os.environ.get("RESEARCH_KRA_KEY_HEADER", "x-api-key")
    param = os.environ.get("RESEARCH_KRA_PAN_PARAM", "pan")
    method = os.environ.get("RESEARCH_KRA_METHOD", "POST").upper()
    async with httpx.AsyncClient(timeout=15.0) as cli:
        r = await cli.request(method, url, headers={header: key}, **({"params": {param: pan}} if method == "GET" else {"json": {param: pan}}))
    if r.status_code >= 500 or r.status_code in (401, 403, 429):
        raise RuntimeError(f"kra provider {r.status_code}")
    return r.json() if r.content else {}


async def kra_check(pan: str) -> dict:
    if not kra_configured():
        return {"kra_status": "unchecked", "kyc_ok": False}
    try:
        status = classify_kra(await _kra_remote(pan))
    except Exception as e:
        logger.warning("KRA check unavailable: %s", e)
        status = "unchecked"
    return {"kra_status": status, "kyc_ok": status in ("validated", "registered")}
