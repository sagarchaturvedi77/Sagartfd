"""Welcome e-mails for TFD Research Desk partners and researchers.

Each mail carries: a welcome note, login details, login link, the partner's
unique referral link (partners), the first steps, and the full terms that
apply to the account. Terms text here mirrors the agreement shown on
partner-join.html; keep the two in step when the legal review changes either.
"""
from html import escape

from research_routes import SITE_URL, TEAM_EMAIL, _rows, _wrap

LEGAL_URL = f"{SITE_URL}/legal.html"
PARTNER_LOGIN = f"{SITE_URL}/partner-login.html"
RESEARCHER_LOGIN = f"{SITE_URL}/research.html"

PARTNER_TERMS = [
    ("1. Role of Partner", [
        "The Partner introduces TFD research plans to prospective clients and shares the Partner's referral link or code.",
        "The Partner is an independent referrer. Nothing here makes the Partner an employee, an agent with authority to bind TFD, or a research analyst / investment adviser."]),
    ("2. What the Partner must NOT do", [
        "Give stock calls, tips, advice or opinions, or share TFD calls with anyone.",
        "Promise or imply guaranteed, fixed or assured returns, or use words like \"sure shot\" or \"100% accuracy\".",
        "Collect any money, UPI payment or documents from clients; all payments are made only on TFD's website into TFD's account.",
        "Publish profit screenshots, testimonials or past-performance claims not approved by TFD.",
        "Use TFD's name, logo or SEBI registration claims except in approved material."]),
    ("3. Commission", [
        "The Partner earns 70% of the net plan fee (excluding GST and after any coupon discount) for each client who buys through the Partner's link or code. TFD retains 30%.",
        "Commission is credited after TFD receives the client's payment and is paid monthly to the Partner's verified bank account.",
        "If a client is refunded or the payment fails or reverses, the related commission is reversed or adjusted.",
        "TDS and other taxes are deducted as required by law. The Partner is responsible for their own tax filings."]),
    ("4. Compliance", [
        "The Partner will follow all applicable SEBI rules and TFD's partner guidelines, as updated from time to time.",
        "TFD may suspend or terminate the Partner immediately for misleading promotion, misuse of the brand or any regulatory concern, and may withhold commission linked to such conduct."]),
    ("5. KYC and data protection", [
        "The Partner confirms all KYC and bank details are true, belong to the Partner, and will be kept up to date.",
        "TFD will use the Partner's data only for onboarding, verification, payout and legal compliance, with reasonable security safeguards.",
        "The Partner will handle any client information they come across with confidentiality."]),
    ("6. Term and termination", [
        "This agreement continues until terminated by either side with written notice. Commission already earned remains payable subject to clauses 3 and 4."]),
    ("7. General", [
        "Disputes will be resolved by good-faith discussion and then under the laws of India.",
        "By typing their name and entering the OTP at sign-up, or by logging in and continuing to use the partner account, the Partner accepts this agreement."]),
]

RESEARCHER_TERMS = [
    ("1. Role", [
        "The Researcher prepares and publishes research views on TFD Research Desk under TFD's compliance process.",
        "Research is published only through the TFD portal and TFD's official WhatsApp channel, never through personal channels."]),
    ("2. Conduct", [
        "Every call carries a written rationale, entry, target and stop-loss, and is recorded with its time.",
        "No front-running: the Researcher will not trade ahead of, or against, a call before it is published to clients.",
        "No guaranteed-return or \"sure shot\" language, and no sharing of unpublished calls with anyone.",
        "Conflicts of interest and personal holdings in a recommended security must be disclosed to TFD before publishing."]),
    ("3. Confidentiality", [
        "Client lists, contact details and payment information are confidential and used only for delivering the service."]),
    ("4. Account security", [
        "The login is personal and must not be shared. Change the temporary password at first login.",
        "TFD may suspend the account at once for any compliance concern."]),
]


def _terms_html(title: str, terms) -> str:
    out = [f'<h3 style="margin:22px 0 6px;color:#0E1B2C;font-size:15px">{escape(title)}</h3>',
           '<div style="background:#FBF8F2;border:1px solid #E2D8C2;border-radius:10px;padding:12px 16px;font-size:12.5px;line-height:1.6;color:#33425c">']
    for head, items in terms:
        out.append(f'<p style="margin:10px 0 3px"><b>{escape(head)}</b></p><ol style="margin:0;padding-left:18px">'
                   + "".join(f"<li>{escape(i)}</li>" for i in items) + "</ol>")
    out.append("</div>")
    return "".join(out)


def _btn(url: str, label: str) -> str:
    return (f'<p style="margin:16px 0"><a href="{escape(url)}" style="background:#0E1B2C;color:#fff;text-decoration:none;'
            f'padding:11px 20px;border-radius:9px;font-weight:600;display:inline-block">{escape(label)}</a></p>')


def _steps(items) -> str:
    return ('<ol style="color:#33425c;font-size:14px;line-height:1.7;padding-left:20px;margin:6px 0">'
            + "".join(f"<li>{i}</li>" for i in items) + "</ol>")


_HELP = (f'<p style="color:#33425c;font-size:13.5px">Koi sawaal ho to is mail ka reply karein ya {escape(TEAM_EMAIL)} par likhein. '
         'Is mail ko sambhal kar rakhein: isme aapke account ki jaankari aur terms hain. Company signature aur seal ke saath agreement ki PDF bhi isi mail mein lagi hai.</p>')


def partner_welcome(acc: dict, link: str, password: str | None = None) -> tuple[str, str]:
    """password=None → partner chose their own (self sign-up); else admin-created with a temporary one."""
    first = acc["name"].split()[0]
    rows = {"Partner ID": acc["id"], "Login (ID / mobile / e-mail)": acc["id"]}
    if password:
        rows["Temporary password"] = password
    rows.update({"Partner code": acc["code"], "Your unique referral link": link})
    if acc.get("status") == "pending":
        rows["Account status"] = "Pending approval (we will confirm by e-mail)"
    body = (f'<p style="color:#33425c;font-size:14.5px;line-height:1.6">Namaste {escape(first)} ji, TFD Research Desk partner family mein aapka swagat hai! '
            'Aap ab hamare research plans apne contacts tak pahuncha kar commission kama sakte hain.</p>'
            f'<table>{_rows(rows)}</table>'
            + _btn(PARTNER_LOGIN, "Partner login kholein")
            + '<h3 style="margin:18px 0 4px;color:#0E1B2C;font-size:15px">Shuruaat kaise karein</h3>'
            + _steps([
                "Upar diye button se login karein" + (" aur pehle login par password badal lein." if password else "."),
                "Dashboard se apna referral link copy karein. Jis client ko aapke link se plan milega, wo aapke naam par juda hoga.",
                "Client ko sirf TFD ki website par hi payment karne ko kahein. Aap khud paisa ya documents na lein.",
                "Koi stock call, tip ya return ka vaada na dein. Niyam neeche diye terms mein hain."])
            + ('<p style="color:#33425c;font-size:13.5px">Aapki KYC aur bank details abhi baaki hain. Hamari team aapse sampark karegi; tab tak commission payout shuru nahi hoga.</p>'
               if acc.get("kyc_pending") else "")
            + _terms_html("Partner Agreement (v1.0)", PARTNER_TERMS)
            + f'<p style="font-size:13px;color:#33425c;margin-top:12px">Risk disclosure, refund aur privacy policy: <a href="{escape(LEGAL_URL)}">{escape(LEGAL_URL)}</a></p>'
            + _HELP)
    return "Welcome to TFD Research Desk: aapka partner account", _wrap(f"Welcome, {first}!", body)


def researcher_welcome(acc: dict, password: str) -> tuple[str, str]:
    first = acc["name"].split()[0]
    rows = {"Researcher ID": acc["id"], "Temporary password": password, "Login page": RESEARCHER_LOGIN}
    body = (f'<p style="color:#33425c;font-size:14.5px;line-height:1.6">Namaste {escape(first)} ji, TFD Research Desk team mein aapka swagat hai! '
            'Aapka researcher account taiyar hai.</p>'
            f'<table>{_rows(rows)}</table>'
            + _btn(RESEARCHER_LOGIN, "Researcher login kholein")
            + '<h3 style="margin:18px 0 4px;color:#0E1B2C;font-size:15px">Shuruaat kaise karein</h3>'
            + _steps(["Upar diye button se login karein aur pehle login par password badal lein.",
                      "Calls sirf portal ke through publish karein, har call ke saath rationale, entry, target aur stop-loss ke saath.",
                      "Neeche diye conduct niyam dhyan se padh lein."])
            + _terms_html("Researcher Terms (v1.0)", RESEARCHER_TERMS)
            + f'<p style="font-size:13px;color:#33425c;margin-top:12px">Risk disclosure aur policies: <a href="{escape(LEGAL_URL)}">{escape(LEGAL_URL)}</a></p>'
            + _HELP)
    return "Welcome to TFD Research Desk: aapka researcher account", _wrap(f"Welcome, {first}!", body)
