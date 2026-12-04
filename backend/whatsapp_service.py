"""WhatsApp Business Cloud API sender (Meta). Optional — if WHATSAPP_TOKEN /
WHATSAPP_PHONE_NUMBER_ID aren't set, every send is skipped gracefully.

Outside the 24-hour customer-service window WhatsApp only allows pre-approved
TEMPLATE messages, so business-initiated messages go through send_template().
"""
import logging
import os
import re

import httpx

logger = logging.getLogger(__name__)

GRAPH_VERSION = os.environ.get("WHATSAPP_GRAPH_VERSION", "v21.0")


def _cfg():
    return os.environ.get("WHATSAPP_TOKEN", ""), os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "")


def whatsapp_configured() -> bool:
    token, phone_id = _cfg()
    return bool(token and phone_id)


def normalize_in_number(raw: str) -> str:
    """10-digit Indian mobile -> 91XXXXXXXXXX (digits only, as Cloud API expects)."""
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 10:
        return "91" + digits
    return digits


async def _post(payload: dict) -> tuple[bool, str]:
    token, phone_id = _cfg()
    if not (token and phone_id):
        return False, "WhatsApp not configured"
    url = f"https://graph.facebook.com/{GRAPH_VERSION}/{phone_id}/messages"
    try:
        async with httpx.AsyncClient(timeout=20) as cli:
            r = await cli.post(url, headers={"Authorization": f"Bearer {token}"}, json={"messaging_product": "whatsapp", **payload})
        if r.is_success:
            return True, "sent"
        return False, f"WhatsApp API {r.status_code}: {r.text[:300]}"
    except Exception as exc:  # network etc.
        logger.exception("WhatsApp send failed")
        return False, str(exc)


async def send_template(to_number: str, template: str, lang: str = "en", body_params: list[str] | None = None) -> tuple[bool, str]:
    tpl = {"name": template, "language": {"code": lang}}
    if body_params:
        tpl["components"] = [{"type": "body", "parameters": [{"type": "text", "text": p} for p in body_params]}]
    return await _post({"to": normalize_in_number(to_number), "type": "template", "template": tpl})


async def send_text(to_number: str, text: str) -> tuple[bool, str]:
    """Only delivered if the customer messaged us in the last 24 hours."""
    return await _post({"to": normalize_in_number(to_number), "type": "text", "text": {"body": text[:4000]}})
