import os
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x" * 32)
from cryptography.fernet import Fernet
os.environ["KYC_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
import jwt
import pytest
import research_partner as rp


def _make_aadhaar(first11: str) -> str:
    for d in range(10):
        if rp.aadhaar_ok(first11 + str(d)):
            return first11 + str(d)


def test_aadhaar_verhoeff():
    good = _make_aadhaar("23456789012")
    assert good and rp.aadhaar_ok(good)
    bad = good[:-1] + str((int(good[-1]) + 1) % 10)
    assert not rp.aadhaar_ok(bad)
    assert not rp.aadhaar_ok("123456789012")       # cannot start with 0/1
    assert not rp.aadhaar_ok("2345")


def test_validators():
    assert rp.PAN_RE.match("ABCDE1234F") and not rp.PAN_RE.match("ABCD12345F")
    assert rp.IFSC_RE.match("HDFC0001234") and not rp.IFSC_RE.match("HDFC1001234")
    assert rp.strong_password("abcd1234") and not rp.strong_password("abcdefgh") and not rp.strong_password("a1")
    assert rp.mask("ABCDE1234F", 3) == "XXXXXXX34F"


def test_file_sniffing():
    assert rp.file_kind(b"%PDF-1.4 ...") == "application/pdf"
    assert rp.file_kind(b"\xff\xd8\xff\xe0abc") == "image/jpeg"
    assert rp.file_kind(b"\x89PNG\r\n\x1a\nxxxx") == "image/png"
    assert rp.file_kind(b"MZ\x90\x00 exe") is None
    assert rp.file_kind(b"<script>alert(1)</script>") is None


def test_encryption_roundtrip_and_blind_index():
    assert rp.dec(rp.enc("ABCDE1234F")) == "ABCDE1234F"
    assert "ABCDE1234F" not in rp.enc("ABCDE1234F")
    assert rp.blind_index("pan:A") == rp.blind_index("pan:A") != rp.blind_index("pan:B")
    blob = rp.enc_bytes(b"%PDF secret")
    assert b"secret" not in blob and rp._fernet().decrypt(blob) == b"%PDF secret"


def test_missing_key_refuses(monkeypatch):
    monkeypatch.delenv("KYC_ENCRYPTION_KEY")
    with pytest.raises(Exception):
        rp.enc("x")


def test_generated_password_is_strong():
    for _ in range(50):
        assert rp.strong_password(rp.gen_password())


def test_partner_token_is_not_a_staff_token():
    from auth_utils import JWT_SECRET
    tok = rp._token({"id": "TFDP1001", "role": "partner"})
    with pytest.raises(jwt.PyJWTError):
        jwt.decode(tok, JWT_SECRET, algorithms=["HS256"])
    assert jwt.decode(tok, rp.TOKEN_SECRET, algorithms=["HS256"])["sub"] == "TFDP1001"
