"""TFD Research Desk — partner & researcher accounts (own login, separate from the staff CRM users).

* Partners self-register (OTP on e-mail, PAN/Aadhaar/bank, encrypted documents) or are created by an admin.
* Researchers (the people who publish calls) are created by an admin only.
* Sensitive values (PAN, Aadhaar, bank account, KYC files) are encrypted with Fernet (KYC_ENCRYPTION_KEY) before they touch the
  database; only masked values are ever returned. Admin KYC downloads are audit-logged.
* Tokens are signed with a *different* secret than the staff CRM, so a partner token can never act as a CRM user.
"""
import hashlib
import hmac
import logging
import os
import re
import secrets
import string
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from auth_utils import JWT_SECRET, hash_password, require_admin, verify_password
from database import (research_accounts_collection as accounts, research_audit_collection as audit,
                      research_kyc_collection as kyc_docs, research_otp_collection as otps)
from rate_limit import limiter
from research_routes import SITE_URL, TEAM_EMAIL, _email, _fire, _rows, _validate_contact, _wrap
import research_mail
from html import escape

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/research", tags=["research-accounts"])

TOKEN_SECRET = JWT_SECRET + ":research-accounts"
TOKEN_HOURS = 24 * 30
MAX_FILE = 1_500_000
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
ACCT_RE = re.compile(r"^\d{9,18}$")
DOC_FIELDS = ("photo", "pan_doc", "aadhaar_front", "aadhaar_back", "bank_doc", "address_proof")


# ───────────── crypto helpers ─────────────
def _fernet() -> Fernet:
    key = os.environ.get("KYC_ENCRYPTION_KEY", "")
    if not key:
        raise HTTPException(503, "Secure KYC storage is not configured yet.")
    try:
        return Fernet(key.encode())
    except Exception:
        raise HTTPException(503, "Secure KYC storage is misconfigured.")


def enc(text: str) -> str:
    return _fernet().encrypt(text.encode()).decode()


def dec(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        raise HTTPException(500, "Could not decrypt record.")


def blind_index(value: str) -> str:
    """Keyed hash so duplicate PAN/Aadhaar can be detected without storing them in clear."""
    return hmac.new(os.environ.get("KYC_ENCRYPTION_KEY", "x").encode(), value.encode(), hashlib.sha256).hexdigest()


def mask(s: str, keep: int) -> str:
    return "X" * max(0, len(s) - keep) + s[-keep:]


# Verhoeff checksum for Aadhaar
_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
      [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],
      [4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]


def aadhaar_ok(num: str) -> bool:
    if not re.fullmatch(r"[2-9]\d{11}", num or ""):
        return False
    c = 0
    for i, ch in enumerate(reversed(num)):
        c = _D[c][_P[i % 8][int(ch)]]
    return c == 0


def file_kind(data: bytes) -> Optional[str]:
    if data[:4] == b"%PDF":
        return "application/pdf"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    return None


def strong_password(pw: str) -> bool:
    return len(pw or "") >= 8 and bool(re.search(r"[A-Za-z]", pw)) and bool(re.search(r"\d", pw))


def gen_password() -> str:
    a = string.ascii_letters.replace("l", "").replace("I", "").replace("O", "")
    return "".join(secrets.choice(a) for _ in range(6)) + "@" + "".join(secrets.choice("23456789") for _ in range(3))


def _now():
    return datetime.now(timezone.utc)


def _aware(dt):
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# ───────────── ids / tokens ─────────────
async def _next_id(role: str) -> str:
    prefix = "TFDP" if role == "partner" else "RSCH"
    n = await accounts.count_documents({"role": role}) + 1001
    while await accounts.find_one({"id": f"{prefix}{n}"}):
        n += 1
    return f"{prefix}{n}"


async def _new_code() -> str:
    while True:
        code = "TFD-P-" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(4))
        if not await accounts.find_one({"code": code}):
            return code


def _token(acc: dict) -> str:
    return jwt.encode({"sub": acc["id"], "role": acc["role"], "typ": "research", "exp": _now() + timedelta(hours=TOKEN_HOURS)}, TOKEN_SECRET, algorithm="HS256")


async def current_account(authorization: str = Header(default="")) -> dict:
    token = authorization.removeprefix("Bearer ").strip()
    try:
        data = jwt.decode(token, TOKEN_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Please sign in again.")
    acc = await accounts.find_one({"id": data.get("sub")})
    if not acc or acc.get("status") != "active":
        raise HTTPException(401, "Account not active.")
    return acc


def public(acc: dict) -> dict:
    keys = ("id", "role", "code", "name", "mobile", "email", "city", "state", "status", "created_at", "pan_masked", "aadhaar_last4", "bank", "created_by")
    out = {k: acc.get(k) for k in keys if k in acc}
    if isinstance(out.get("created_at"), datetime):
        out["created_at"] = out["created_at"].isoformat()
    return out


def link_for(acc: dict) -> Optional[str]:
    return f"{SITE_URL}/index.html?ref={acc['code']}" if acc.get("code") else None


# ───────────── OTP (e-mail) ─────────────
class OtpIn(BaseModel):
    email: str
    purpose: str = Field(default="signup", pattern="^(signup|reset)$")


@router.post("/account/otp")
@limiter.limit("5/minute")
async def send_otp(request: Request, body: OtpIn):
    email = body.email.strip().lower()
    _validate_contact("xx", "9999999999", email)
    if body.purpose == "reset" and not await accounts.find_one({"email": email}):
        return {"ok": True}          # don't reveal which e-mails exist
    code = "".join(secrets.choice("0123456789") for _ in range(6))
    await otps.update_one({"email": email, "purpose": body.purpose},
                          {"$set": {"hash": hashlib.sha256((email + code).encode()).hexdigest(), "exp": _now() + timedelta(minutes=10), "tries": 0}}, upsert=True)
    _fire(_email(email, "Your TFD Research Desk verification code",
                 _wrap("Verification code", f'<p style="color:#33425c">Your code is <b style="font-size:22px;letter-spacing:3px">{code}</b>. It is valid for 10 minutes. Never share it with anyone.</p>')))
    return {"ok": True}


async def _check_otp(email: str, purpose: str, code: str):
    rec = await otps.find_one({"email": email, "purpose": purpose})
    if not rec or _aware(rec["exp"]) < _now() or rec.get("tries", 0) >= 5:
        raise HTTPException(422, "Code expired — please request a new one.")
    await otps.update_one({"_id": rec["_id"]}, {"$inc": {"tries": 1}})
    if not hmac.compare_digest(rec["hash"], hashlib.sha256((email + (code or "")).encode()).hexdigest()):
        raise HTTPException(422, "Incorrect code.")
    await otps.delete_one({"_id": rec["_id"]})


# ───────────── partner self-registration ─────────────
@router.post("/partner/register")
@limiter.limit("5/minute")
async def register(
    request: Request,
    name: str = Form(...), mobile: str = Form(...), email: str = Form(...), dob: str = Form(...), occupation: str = Form(...),
    password: str = Form(...), address: str = Form(...), city: str = Form(...), state: str = Form(...), pin: str = Form(...),
    pan: str = Form(...), aadhaar: str = Form(...), bank_holder: str = Form(...), bank_name: str = Form(...), bank_account: str = Form(...),
    bank_ifsc: str = Form(...), signed_name: str = Form(...), otp: str = Form(...), consent: bool = Form(False), agreement: bool = Form(False),
    referred_by: Optional[str] = Form(None),
    photo: UploadFile = File(...), pan_doc: UploadFile = File(...), aadhaar_front: UploadFile = File(...), aadhaar_back: UploadFile = File(...),
    bank_doc: UploadFile = File(...), address_proof: Optional[UploadFile] = File(None),
):
    _fernet()                                                  # fail early if storage isn't configured
    name, email, pan, bank_ifsc = name.strip(), email.strip().lower(), pan.strip().upper(), bank_ifsc.strip().upper()
    _validate_contact(name, mobile, email)
    try:
        born = date.fromisoformat(dob)
    except ValueError:
        raise HTTPException(422, "Enter a valid date of birth.")
    if (date.today() - born).days < 18 * 365.25:
        raise HTTPException(422, "You must be 18 or older.")
    if not strong_password(password):
        raise HTTPException(422, "Password needs 8+ characters with letters and numbers.")
    if len(address.strip()) < 6 or len(city.strip()) < 2 or not re.fullmatch(r"\d{6}", pin):
        raise HTTPException(422, "Enter your full address with a valid 6-digit pin code.")
    if not PAN_RE.match(pan):
        raise HTTPException(422, "Enter a valid PAN.")
    if not aadhaar_ok(aadhaar):
        raise HTTPException(422, "Enter a valid 12-digit Aadhaar number.")
    if not (ACCT_RE.match(bank_account) and IFSC_RE.match(bank_ifsc)):
        raise HTTPException(422, "Enter valid bank account number and IFSC.")
    if " ".join(bank_holder.lower().split()) != " ".join(name.lower().split()):
        raise HTTPException(422, "Bank account must be in your own name.")
    if " ".join(signed_name.lower().split()) != " ".join(name.lower().split()):
        raise HTTPException(422, "Type your full name exactly as entered to sign.")
    if not (consent and agreement):
        raise HTTPException(422, "Please accept the KYC consent and the partner agreement.")
    await _check_otp(email, "signup", otp)

    pan_idx, aad_idx = blind_index("pan:" + pan), blind_index("aad:" + aadhaar)
    if await accounts.find_one({"$or": [{"mobile": mobile}, {"email": email}, {"pan_idx": pan_idx}, {"aadhaar_idx": aad_idx}]}):
        raise HTTPException(409, "This mobile, e-mail, PAN or Aadhaar is already registered. Please sign in.")

    files = {"photo": photo, "pan_doc": pan_doc, "aadhaar_front": aadhaar_front, "aadhaar_back": aadhaar_back, "bank_doc": bank_doc, "address_proof": address_proof}
    blobs = {}
    for k, up in files.items():
        if up is None or not up.filename:
            if k == "address_proof":
                continue
            raise HTTPException(422, f"Please attach: {k.replace('_', ' ')}.")
        data = await up.read()
        if len(data) > MAX_FILE:
            raise HTTPException(422, f"{k.replace('_', ' ')}: file is larger than 1.5 MB.")
        kind = file_kind(data)
        if not kind:
            raise HTTPException(422, f"{k.replace('_', ' ')}: only JPG, PNG or PDF files are allowed.")
        blobs[k] = (data, kind)

    pid, code = await _next_id("partner"), await _new_code()
    auto = os.environ.get("RESEARCH_PARTNER_AUTO_APPROVE", "true").lower() == "true"
    acc = {
        "id": pid, "role": "partner", "code": code, "name": name, "mobile": mobile, "email": email, "dob": enc(dob), "occupation": occupation.strip()[:60],
        "address": enc(f"{address.strip()}, {city.strip()}, {state.strip()} - {pin}"), "city": city.strip(), "state": state.strip(),
        "pan_enc": enc(pan), "pan_idx": pan_idx, "pan_masked": mask(pan, 3), "aadhaar_enc": enc(aadhaar), "aadhaar_idx": aad_idx, "aadhaar_last4": aadhaar[-4:],
        "bank": {"holder": bank_holder.strip(), "bank": bank_name.strip(), "ifsc": bank_ifsc, "acct_enc": enc(bank_account), "acct_masked": mask(bank_account, 4)},
        "password_hash": hash_password(password), "status": "active" if auto else "pending", "referred_by": (referred_by or "").upper() or None,
        "agreement": {"version": "v1.0", "signed_as": signed_name.strip(), "at": _now(), "ip": request.client.host if request.client else None},
        "created_at": _now(), "created_by": "self", "failed_logins": 0,
    }
    await accounts.insert_one(acc)
    for k, (data, kind) in blobs.items():
        await kyc_docs.insert_one({"account_id": pid, "doc": k, "content_type": kind, "data": enc_bytes(data), "at": _now()})
    link = link_for(acc)
    subj, html = research_mail.partner_welcome(acc, link)
    _fire(_email(email, subj, html))
    _fire(_email(TEAM_EMAIL, "New partner registered", _wrap("New partner", f'<table>{_rows({"ID": pid, "Name": name, "Mobile": mobile, "Email": email, "City": city, "Code": code, "Status": acc["status"]})}</table>')))
    return {"id": pid, "code": code, "link": link, "status": acc["status"]}


def enc_bytes(data: bytes) -> bytes:
    return _fernet().encrypt(data)


# ───────────── login / me / password reset ─────────────
class LoginIn(BaseModel):
    id: str
    password: str
    role: Optional[str] = Field(default=None, pattern="^(partner|researcher)$")


@router.post("/account/login")
@limiter.limit("10/minute")
async def login(request: Request, body: LoginIn):
    ident = body.id.strip()
    q = {"$or": [{"id": ident.upper()}, {"mobile": ident}, {"email": ident.lower()}, {"code": ident.upper()}]}
    if body.role:
        q["role"] = body.role
    acc = await accounts.find_one(q)
    if acc and acc.get("locked_until") and _aware(acc["locked_until"]) > _now():
        raise HTTPException(429, "Too many wrong attempts. Try again in 15 minutes.")
    if not acc or not verify_password(body.password, acc["password_hash"]):
        if acc:
            n = acc.get("failed_logins", 0) + 1
            upd = {"failed_logins": n}
            if n >= 5:
                upd.update(locked_until=_now() + timedelta(minutes=15), failed_logins=0)
            await accounts.update_one({"id": acc["id"]}, {"$set": upd})
        raise HTTPException(401, "Incorrect ID or password.")
    if acc["status"] == "suspended":
        raise HTTPException(403, "Your account is suspended. Please contact TFD.")
    if acc["status"] != "active":
        raise HTTPException(403, "Your account is pending approval.")
    await accounts.update_one({"id": acc["id"]}, {"$set": {"failed_logins": 0, "last_login": _now()}})
    return {"token": _token(acc), "account": public(acc), "link": link_for(acc)}


@router.get("/account/me")
async def me(acc: dict = Depends(current_account)):
    return {"account": public(acc), "link": link_for(acc)}


class ResetIn(BaseModel):
    email: Optional[str] = None
    id: Optional[str] = None          # partner ID, mobile or e-mail (forgot-password flow)
    otp: str
    new_password: str


def mask_email(e: str) -> str:
    """ravi.sharma@gmail.com -> r***a@g***.com : enough to recognise, not enough to reuse."""
    local, _, dom = e.partition("@")
    host, _, tld = dom.rpartition(".")
    l = local[0] + "***" + (local[-1] if len(local) > 2 else "")
    return f"{l}@{host[:1]}***.{tld}"


class ForgotIn(BaseModel):
    id: str = Field(max_length=80)


async def _find_by_ident(ident: str):
    ident = ident.strip()
    return await accounts.find_one({"$or": [{"id": ident.upper()}, {"mobile": ident}, {"email": ident.lower()}, {"code": ident.upper()}]})


@router.post("/account/forgot")
@limiter.limit("5/minute")
async def forgot(request: Request, body: ForgotIn):
    """Mobile / ID in -> 6-digit code to the registered e-mail; reply shows only a masked address."""
    acc = await _find_by_ident(body.id)
    if not acc or not acc.get("email"):
        return {"ok": True, "email_hint": None}          # same reply either way
    email = acc["email"]
    code = "".join(secrets.choice("0123456789") for _ in range(6))
    await otps.update_one({"email": email, "purpose": "reset"},
                          {"$set": {"hash": hashlib.sha256((email + code).encode()).hexdigest(), "exp": _now() + timedelta(minutes=10), "tries": 0}}, upsert=True)
    _fire(_email(email, "TFD Research Desk: password reset code",
                 _wrap("Password reset", f'<p style="color:#33425c">Namaste {escape(acc["name"].split()[0])} ji, aapke password reset ka code: '
                       f'<b style="font-size:22px;letter-spacing:3px">{code}</b></p>'
                       '<p style="color:#33425c;font-size:13.5px">Ye code 10 minute tak chalega. Isse login page par daal kar naya password set karein. '
                       'Agar aapne ye request nahi ki to is mail ko ignore karein; aapka purana password surakshit hai. Code kisi ko na batayein.</p>')))
    return {"ok": True, "email_hint": mask_email(email)}


@router.post("/account/password/reset")
@limiter.limit("5/minute")
async def reset_password(request: Request, body: ResetIn):
    if body.id:
        found = await _find_by_ident(body.id)
        email = (found or {}).get("email") or ""
    else:
        email = (body.email or "").strip().lower()
    if not strong_password(body.new_password):
        raise HTTPException(422, "Password needs 8+ characters with letters and numbers.")
    if not email:
        raise HTTPException(422, "Incorrect code.")
    await _check_otp(email, "reset", body.otp)
    res = await accounts.update_one({"email": email}, {"$set": {"password_hash": hash_password(body.new_password), "failed_logins": 0, "locked_until": None}})
    if not res.matched_count:
        raise HTTPException(422, "Incorrect code.")
    return {"ok": True}


class ChangePwIn(BaseModel):
    current_password: str
    new_password: str


@router.post("/account/password/change")
@limiter.limit("5/minute")
async def change_password(request: Request, body: ChangePwIn, acc: dict = Depends(current_account)):
    if not verify_password(body.current_password, acc["password_hash"]):
        raise HTTPException(403, "Current password is incorrect.")
    if not strong_password(body.new_password):
        raise HTTPException(422, "Password needs 8+ characters with letters and numbers.")
    await accounts.update_one({"id": acc["id"]}, {"$set": {"password_hash": hash_password(body.new_password)}})
    return {"ok": True}


# ───────────── admin: add partner / researcher, manage ─────────────
class AdminAddIn(BaseModel):
    name: str = Field(max_length=100)
    mobile: str
    email: str
    city: Optional[str] = Field(default=None, max_length=80)
    state: Optional[str] = Field(default=None, max_length=60)


async def _admin_create(role: str, body: AdminAddIn, admin: dict) -> dict:
    email = body.email.strip().lower()
    _validate_contact(body.name, body.mobile, email)
    if await accounts.find_one({"$or": [{"mobile": body.mobile}, {"email": email}]}):
        raise HTTPException(409, "This mobile or e-mail already has an account.")
    pw, aid = gen_password(), await _next_id(role)
    acc = {"id": aid, "role": role, "name": body.name.strip(), "mobile": body.mobile, "email": email, "city": body.city, "state": body.state,
           "password_hash": hash_password(pw), "status": "active", "created_at": _now(), "created_by": "admin:" + str(admin.get("sub")), "failed_logins": 0,
           "kyc_pending": role == "partner"}
    if role == "partner":
        acc["code"] = await _new_code()
    await accounts.insert_one(acc)
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": f"create_{role}", "target": aid})
    link = link_for(acc)
    where = f"{SITE_URL}/{'partner-login.html' if role == 'partner' else 'research.html'}"
    subj, html = research_mail.partner_welcome(acc, link, pw) if role == "partner" else research_mail.researcher_welcome(acc, pw)
    _fire(_email(acc["email"], subj, html))
    return {"id": aid, "role": role, "name": acc["name"], "password": pw, "code": acc.get("code"), "link": link, "login_page": where}


@router.post("/admin/partners")
async def admin_add_partner(body: AdminAddIn, admin: dict = Depends(require_admin)):
    return await _admin_create("partner", body, admin)


@router.post("/admin/researchers")
async def admin_add_researcher(body: AdminAddIn, admin: dict = Depends(require_admin)):
    return await _admin_create("researcher", body, admin)


@router.get("/admin/accounts")
async def admin_list(role: Optional[str] = None, admin: dict = Depends(require_admin)):
    q = {"role": role} if role in ("partner", "researcher") else {}
    return [public(a) for a in await accounts.find(q).sort("created_at", -1).to_list(500)]


class StatusIn(BaseModel):
    status: str = Field(pattern="^(active|suspended|pending)$")


@router.post("/admin/accounts/{account_id}/status")
async def admin_status(account_id: str, body: StatusIn, admin: dict = Depends(require_admin)):
    res = await accounts.update_one({"id": account_id}, {"$set": {"status": body.status}})
    if not res.matched_count:
        raise HTTPException(404, "Not found")
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": f"status_{body.status}", "target": account_id})
    return {"ok": True}


@router.post("/admin/accounts/{account_id}/reset-password")
async def admin_reset(account_id: str, admin: dict = Depends(require_admin)):
    acc = await accounts.find_one({"id": account_id})
    if not acc:
        raise HTTPException(404, "Not found")
    pw = gen_password()
    await accounts.update_one({"id": account_id}, {"$set": {"password_hash": hash_password(pw), "failed_logins": 0, "locked_until": None}})
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "reset_password", "target": account_id})
    return {"id": account_id, "password": pw}


@router.get("/admin/partners/{account_id}/kyc/{doc}")
async def admin_kyc_download(account_id: str, doc: str, admin: dict = Depends(require_admin)):
    if doc not in DOC_FIELDS:
        raise HTTPException(404, "Not found")
    rec = await kyc_docs.find_one({"account_id": account_id, "doc": doc})
    if not rec:
        raise HTTPException(404, "Not found")
    await audit.insert_one({"at": _now(), "by": admin.get("sub"), "action": "kyc_view", "target": f"{account_id}/{doc}"})
    try:
        data = _fernet().decrypt(bytes(rec["data"]))
    except InvalidToken:
        raise HTTPException(500, "Could not decrypt document.")
    return Response(data, media_type=rec["content_type"], headers={"Cache-Control": "no-store", "Content-Disposition": f'inline; filename="{doc}"'})
