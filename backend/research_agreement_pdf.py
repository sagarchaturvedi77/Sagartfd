"""Partner Agreement / Researcher Terms as a letterhead PDF with the CEO's signature and company seal.

Reuses the same letterhead, signature block and page decorator as the internship and employee agreements,
so every TFD document looks and is signed the same way.
"""
import os
import io
from datetime import datetime
from typing import Optional

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from xml.sax.saxutils import escape

import certificate_pdf as cp
import research_mail as rm


def _fmt(dt) -> str:
    if isinstance(dt, datetime):
        return dt.strftime("%d %b %Y, %H:%M UTC")
    return str(dt or "")


def generate_agreement_pdf(role: str, acc: dict, signed: Optional[dict] = None) -> bytes:
    """role: 'partner' | 'researcher'. signed: {"as": name, "at": datetime, "ip": str} once the party has e-signed."""
    partner = role == "partner"
    title = "TFD RESEARCH DESK: PARTNER AGREEMENT" if partner else "TFD RESEARCH DESK: RESEARCHER TERMS"
    terms = rm.PARTNER_TERMS if partner else rm.RESEARCHER_TERMS
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=50 * mm, bottomMargin=48 * mm, leftMargin=20 * mm, rightMargin=20 * mm)
    st = cp._letter_styles()
    el = []
    el.append(Paragraph(f"<b>{'Partner' if partner else 'Researcher'} ID:</b> {escape(acc['id'])}"
                        + (f" &nbsp;&nbsp; <b>Partner code:</b> {escape(acc.get('code') or '')}" if partner else ""), st["TFDDetailLabel"]))
    el.append(Paragraph(f"<b>Name:</b> {escape(acc['name'])} &nbsp;&nbsp; <b>Mobile:</b> {escape(acc.get('mobile') or '')} &nbsp;&nbsp; <b>E-mail:</b> {escape(acc.get('email') or '')}", st["TFDDetailLabel"]))
    el.append(Spacer(1, 6))
    el.append(Paragraph(f"This agreement is made between <b>The Financial Doctor</b> (\"TFD\") and <b>{escape(acc['name'])}</b> "
                        f"(\"{'Partner' if partner else 'Researcher'}\"), version 1.0.", st["TFDClauseBody"]))
    for head, items in terms:
        el.append(Paragraph(escape(head), st["TFDClauseTitle"]))
        for i, t in enumerate(items, 1):
            el.append(Paragraph(f"{i}. {escape(t)}", st["TFDClauseBody"]))
    el.append(Spacer(1, 16))

    party = [Paragraph(f"{'Partner' if partner else 'Researcher'} signature", st["TFDMeta"]), Spacer(1, 6)]
    if signed:
        party += [Paragraph(f"<i>Signed electronically as</i> <b>{escape(signed['as'])}</b>", st["TFDBody"]),
                  Paragraph(f"On {escape(_fmt(signed['at']))}" + (f" · IP {escape(signed['ip'])}" if signed.get("ip") else ""), st["TFDMeta"])]
    else:
        party += [Spacer(1, 14), Paragraph("To be signed electronically on completing KYC" if partner else "Accepted by logging in and using the account", st["TFDMeta"]),
                  Paragraph(f"<b>{escape(acc['name'])}</b>", st["TFDBody"])]
    ceo = []
    cp._signature_block(ceo, st, "ceo")
    sig = Table([[party, ceo]], colWidths=[78 * mm, 78 * mm])
    sig.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
    el.append(sig)
    el.append(Spacer(1, 10))
    el.append(Paragraph("Computer-generated agreement. It is valid without a physical stamp when issued digitally by The Financial Doctor.",
                        ParagraphStyle("RAFoot", parent=st["Normal"], alignment=TA_CENTER, fontSize=7.5, textColor=colors.grey)))
    def dec(canvas_obj, d):
        w, h = d.pagesize
        # letterhead variant without the phone number in the footer bar (agreements show the e-mail only)
        canvas_obj.drawImage(os.path.join(cp.ASSETS_DIR, "tfd-letterhead-nophone.png"), 0, 0, width=w, height=h)
        cp._draw_letter_header(canvas_obj, w, h, title)
    doc.build(el, onFirstPage=dec, onLaterPages=dec, canvasmaker=cp._NumberedCanvas)
    return buf.getvalue()
