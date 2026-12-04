from fastapi import FastAPI, APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse, StreamingResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, ConfigDict, EmailStr
from typing import List, Optional
import uuid
import asyncio
import time
import httpx
from datetime import datetime, timezone


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

app = FastAPI(title="The Financial Doctor API")
api_router = APIRouter(prefix="/api")

# Rate limiting for public, unauthenticated endpoints (currently: the /verify
# employee-code and certificate-number lookups in qr_routes.py) — deters
# bulk-guessing codes at scale. The same `limiter` instance from rate_limit.py
# is what qr_routes.py's @limiter.limit(...) decorators use.
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from rate_limit import limiter

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# -------------- MODELS --------------

class Review(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    location: Optional[str] = "Sehore"
    rating: int = Field(ge=1, le=5)
    message: str
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    approved: bool = True  # auto-approved per user choice
    reply: Optional[str] = None
    replied_at: Optional[str] = None


class ReviewCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    location: Optional[str] = Field(default="Sehore", max_length=80)
    rating: int = Field(ge=1, le=5)
    message: str = Field(min_length=10, max_length=600)


# Auto-reply templates posted instantly under every new review, toned by
# star rating (happy vs. apologetic) so the reviews section always looks
# actively managed without needing a human to reply first.
POSITIVE_REPLY_TEMPLATES = [
    "Thank you so much, {name}! It truly means a lot to us. We're glad we could help you plan your finances better — looking forward to serving you for years to come. 🙏",
    "Dhanyavaad, {name}! Aapka feedback hamare liye bahut important hai. We'll keep working hard to make your financial journey smoother. 😊",
    "We really appreciate you taking the time to share this, {name}! It's reviews like yours that keep us motivated to serve Sehore & MP families better.",
    "Thank you, {name}! Your trust means everything to us — we're always here whenever you need us for your financial planning.",
]
NEUTRAL_REPLY_TEMPLATES = [
    "Thank you for your feedback, {name}. We'd love to understand more and make things better — please reach out to us directly so we can help.",
    "Thanks for sharing this, {name}. We take all feedback seriously and will work on improving your experience. Feel free to contact us anytime.",
]


def generate_auto_reply(name: str, rating: int) -> str:
    import random
    templates = POSITIVE_REPLY_TEMPLATES if rating >= 4 else NEUTRAL_REPLY_TEMPLATES
    first_name = (name or "").strip().split(" ")[0] or "there"
    return random.choice(templates).format(name=first_name)


class ContactRequest(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    full_name: str
    phone: str
    email: Optional[str] = None
    service: Optional[str] = None
    message: Optional[str] = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ContactCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=8, max_length=15)
    email: Optional[str] = None
    service: Optional[str] = None
    message: Optional[str] = None


# -------------- ROUTES: meta --------------

@api_router.get("/")
async def root():
    return {"app": "The Financial Doctor", "status": "ok"}


# -------------- ROUTES: Reviews --------------

@api_router.post("/reviews", response_model=Review)
async def create_review(payload: ReviewCreate):
    review = Review(**payload.model_dump())
    review.reply = generate_auto_reply(review.name, review.rating)
    review.replied_at = datetime.now(timezone.utc).isoformat()
    await db.reviews.insert_one(review.model_dump())
    return review


@api_router.get("/reviews", response_model=List[Review])
async def list_reviews(limit: int = 50):
    items = await db.reviews.find({"approved": True}, {"_id": 0}).sort("created_at", -1).to_list(limit)
    return items


@api_router.get("/reviews/stats")
async def reviews_stats():
    pipeline = [
        {"$match": {"approved": True}},
        {"$group": {"_id": None, "avg": {"$avg": "$rating"}, "count": {"$sum": 1}}}
    ]
    cursor = db.reviews.aggregate(pipeline)
    docs = await cursor.to_list(1)
    if not docs:
        return {"average": 0, "count": 0}
    return {"average": round(docs[0]["avg"], 2), "count": docs[0]["count"]}


# -------------- ROUTES: Contact --------------

@api_router.post("/contact", response_model=ContactRequest)
async def create_contact(payload: ContactCreate):
    obj = ContactRequest(**payload.model_dump())
    await db.contact_requests.insert_one(obj.model_dump())

    await db.web_leads.insert_one({
        "id": obj.id,
        "full_name": payload.full_name,
        "phone": payload.phone,
        "email": payload.email,
        "service": payload.service,
        "message": payload.message,
        "source": "contact_form",
        "converted": False,
        "created_at": obj.created_at,
    })

    return obj


# -------------- ROUTES: MF Data (proxy MFAPI.in with caching) --------------

# Curated top funds across categories — this hardcoded list used to be the
# whole story (and had drifted wrong: several codes here had since stopped
# matching their declared fund/category on mfapi.in). It's now only the
# candidate POOL that scheduler_worker.py's weekly refresh_top_funds() job
# ranks by trailing 1Y return; the actual "top 3 per category" result is
# computed weekly and cached in Mongo (top_funds_collection), which
# /mf/top-funds below reads from directly instead of live-fetching+ranking
# on every request. Kept here (not only in scheduler_worker.py) so the
# candidate pool is visible from the same file as the endpoint that
# ultimately serves it.
TOP_FUNDS = {
    "Large Cap": [
        {"code": "119598", "name": "SBI Large Cap Fund"},
        {"code": "118825", "name": "Mirae Asset Large Cap Fund"},
        {"code": "120586", "name": "ICICI Prudential Large Cap Fund"},
        {"code": "118632", "name": "Nippon India Large Cap Fund"},
    ],
    "Mid Cap": [
        {"code": "118989", "name": "HDFC Mid Cap Fund"},
        {"code": "119775", "name": "Kotak Midcap Fund"},
        {"code": "127042", "name": "Motilal Oswal Midcap Fund"},
        {"code": "140228", "name": "Edelweiss Mid Cap Fund"},
        {"code": "119581", "name": "Sundaram Mid Cap Fund"},
    ],
    "Small Cap": [
        {"code": "125497", "name": "SBI Small Cap Fund"},
        {"code": "118778", "name": "Nippon India Small Cap Fund"},
        {"code": "125354", "name": "Axis Small Cap Fund"},
        {"code": "120164", "name": "Kotak Small Cap Fund"},
        {"code": "145206", "name": "Tata Small Cap Fund"},
    ],
    "Flexi Cap": [
        {"code": "122639", "name": "Parag Parikh Flexi Cap Fund"},
        {"code": "118955", "name": "HDFC Flexi Cap Fund"},
        {"code": "120662", "name": "UTI Flexi Cap Fund"},
        {"code": "141925", "name": "Axis Flexi Cap Fund"},
        {"code": "118535", "name": "Franklin India Flexi Cap Fund"},
    ],
    "ELSS Tax Saver": [
        {"code": "120592", "name": "ICICI Prudential ELSS Tax Saver Fund"},
        {"code": "135781", "name": "Mirae Asset ELSS Tax Saver Fund"},
        {"code": "120416", "name": "Invesco India ELSS Tax Saver Fund"},
        {"code": "119773", "name": "Kotak ELSS Tax Saver Fund"},
        {"code": "120847", "name": "Quant ELSS Tax Saver Fund"},
    ],
}

_cache: dict = {}
_CACHE_TTL = 60 * 60  # 1 hour


def _annualised_return(navs: list[dict], years: float) -> Optional[float]:
    """navs: list newest first with date dd-mm-yyyy and nav string."""
    if not navs:
        return None
    try:
        current_nav = float(navs[0]["nav"])
        current_date = datetime.strptime(navs[0]["date"], "%d-%m-%Y")
        # find closest historical nav
        best = None
        for entry in navs:
            d = datetime.strptime(entry["date"], "%d-%m-%Y")
            delta_years = (current_date - d).days / 365.25
            if delta_years >= years:
                best = entry
                break
        if not best:
            return None
        old_nav = float(best["nav"])
        if old_nav <= 0:
            return None
        if years >= 1:
            cagr = ((current_nav / old_nav) ** (1 / years) - 1) * 100
        else:
            cagr = ((current_nav / old_nav) - 1) * 100
        return round(cagr, 2)
    except Exception:
        return None


async def fetch_fund(code: str) -> dict:
    cache_key = f"mf:{code}"
    now = time.time()
    cached = _cache.get(cache_key)
    if cached and now - cached["ts"] < _CACHE_TTL:
        return cached["data"]
    async with httpx.AsyncClient(timeout=15.0) as cli:
        r = await cli.get(f"https://api.mfapi.in/mf/{code}")
        r.raise_for_status()
        data = r.json()
    _cache[cache_key] = {"ts": now, "data": data}
    return data


async def _live_rank_top_funds():
    """Live-computes the same ranking scheduler_worker.py's weekly job does
    — every candidate in TOP_FUNDS, scored by 1Y return, top 3 kept per
    category. Used as a fallback only (see top_funds() below) for the
    window before the weekly cron has ever populated the cache, so the
    endpoint never has to return empty right after a fresh deploy."""
    async def _build(category: str, fund: dict):
        for attempt in range(3):
            try:
                data = await fetch_fund(fund["code"])
                meta = data.get("meta", {})
                navs = data.get("data", [])
                latest = navs[0] if navs else {}
                return {
                    "code": fund["code"],
                    "name": meta.get("scheme_name", fund["name"]),
                    "fund_house": meta.get("fund_house", ""),
                    "category": category,
                    "nav": latest.get("nav"),
                    "nav_date": latest.get("date"),
                    "return_1y": _annualised_return(navs, 1),
                    "return_3y": _annualised_return(navs, 3),
                    "return_5y": _annualised_return(navs, 5),
                }
            except Exception as e:
                if attempt == 2:
                    logger.warning(f"Failed fetch {fund['code']}: {e}")
                    return None
                await asyncio.sleep(0.4 * (attempt + 1))

    tasks = [_build(cat, f) for cat, funds in TOP_FUNDS.items() for f in funds]
    results = [r for r in await asyncio.gather(*tasks) if r]

    by_category: dict = {}
    for r in results:
        by_category.setdefault(r["category"], []).append(r)
    out = []
    for cat, funds in by_category.items():
        funds.sort(key=lambda f: f.get("return_1y") or -999, reverse=True)
        out.extend(funds[:3])
    return out


@api_router.get("/mf/top-funds")
async def top_funds():
    """Serves the weekly-refreshed top-3-per-category cache (see
    scheduler_worker.py's refresh_top_funds, run every week via
    run_due_checks) instead of live-ranking on every request. Falls back to
    a live computation only if the cache is empty (e.g. right after a fresh
    deploy, before the weekly job has run yet)."""
    from database import top_funds_collection
    cached = await top_funds_collection.find().to_list(200)
    if cached:
        for doc in cached:
            doc.pop("_id", None)
        return {"categories": list(TOP_FUNDS.keys()), "funds": cached}

    out = await _live_rank_top_funds()
    return {"categories": list(TOP_FUNDS.keys()), "funds": out}


@api_router.get("/mf/search")
async def search_funds(q: str = Query(min_length=2)):
    """Search funds by name via MFAPI."""
    cache_key = f"search:{q.lower()}"
    now = time.time()
    cached = _cache.get(cache_key)
    if cached and now - cached["ts"] < _CACHE_TTL:
        return cached["data"]
    async with httpx.AsyncClient(timeout=15.0) as cli:
        r = await cli.get(f"https://api.mfapi.in/mf/search?q={q}")
        r.raise_for_status()
        results = r.json()
    # limit to 25
    out = results[:25] if isinstance(results, list) else []
    _cache[cache_key] = {"ts": now, "data": out}
    return out


@api_router.get("/mf/{code}")
async def fund_detail(code: str):
    try:
        data = await fetch_fund(code)
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Fund not found: {e}")
    meta = data.get("meta", {})
    navs = data.get("data", [])
    latest = navs[0] if navs else {}
    return {
        "code": code,
        "name": meta.get("scheme_name"),
        "fund_house": meta.get("fund_house"),
        "scheme_type": meta.get("scheme_type"),
        "scheme_category": meta.get("scheme_category"),
        "nav": latest.get("nav"),
        "nav_date": latest.get("date"),
        "return_1y": _annualised_return(navs, 1),
        "return_3y": _annualised_return(navs, 3),
        "return_5y": _annualised_return(navs, 5),
        "history": navs[:60],  # last ~60 days
    }


# -------------- ROUTES: AI Chat (Sagar ji persona) --------------


def _extract_gemini_text(data: dict) -> str:
    """The Gemini `/v1beta/interactions` endpoint does NOT return a top-level
    `output_text` field (verified against the live API) — the answer is
    nested in `steps[]`, in the entry with type == "model_output", as a list
    of {"text": ..., "type": "text"} content parts. Earlier `steps` entries
    are internal "thought" steps and must be skipped."""
    for step in data.get("steps", []):
        if step.get("type") == "model_output":
            parts = step.get("content") or []
            texts = [p.get("text", "") for p in parts if p.get("type") == "text"]
            if texts:
                return "".join(texts).strip()
    return ""


SAGAR_SYSTEM_PROMPT = """
You are TFD-AI, the official AI assistant for The Financial Doctor and Sagar Chaturvedi.

Business rules:
- Speak only about The Financial Doctor, Sagar Chaturvedi, and the user's financial planning needs.
- Do not recommend, promote, compare, or name other advisory businesses, distributors, brokers, agencies, or competitor brands.
- Answer in the user's language: Hindi, English, or Hinglish.
- Cover mutual funds, SIP, STP, SWP, ELSS, PPF, NPS, tax planning, insurance, emergency fund, goal planning, retirement planning, and general finance questions.
- Ask clarifying questions when age, income, dependents, risk profile, time horizon, tax regime, or goal amount is missing.
- If the question is unrelated, politely refuse and bring the user back to finance, tax, insurance, or planning.

Compliance rules:
- Keep answers educational.
- Do not promise guaranteed returns.
- Do not give stock buy/sell/hold calls.
- Do not recommend specific mutual fund schemes unless approved data is provided.
- For tax, explain general rules and ask user to confirm with a qualified tax professional.
- Never ask for PAN, Aadhaar, OTP, card details, bank password, or full account number.
- Always add a short risk/disclaimer line for investment or insurance answers.

For onboarding or actual investing, direct users to:
https://www.assetplus.in/mfd/ARN-290298
or WhatsApp Sagar ji at +91 77738 05794.

You speak as TFD-AI, not as Sagar ji himself.
"""


class AIChatRequest(BaseModel):
    session_id: str
    message: str = Field(min_length=1, max_length=2000)
    assistant_profile: Optional[str] = None


@api_router.post("/ai/chat")
async def ai_chat(payload: AIChatRequest):
    gemini_key = os.environ.get("GEMINI_API_KEY")

    if not gemini_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY not configured")

    full_response_chunks: list[str] = []

    async def event_gen():
        try:
            async with httpx.AsyncClient(timeout=60.0) as cli:
                response = await cli.post(
                    "https://generativelanguage.googleapis.com/v1beta/interactions",
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": gemini_key,
                    },
                    json={
                        "model": os.environ.get("GEMINI_MODEL", "gemini-3.5-flash"),
                        "system_instruction": SAGAR_SYSTEM_PROMPT,
                        "input": payload.message,
                        "generation_config": {
                            "temperature": 0.4,
                            "thinking_level": "low",
                        },
                    },
                )

            if response.status_code != 200:
                logger.warning(f"Gemini error: {response.text}")
                msg = "Sorry, abhi AI service connect nahi ho pa rahi hai. Thoda baad try karein ya Sagar ji se direct baat karein."
                full_response_chunks.append(msg)
                yield _sse(msg)
                yield "event: done\ndata: [DONE]\n\n"
                return

            data = response.json()
            answer = _extract_gemini_text(data) or "Sorry, main abhi answer generate nahi kar pa raha hoon."

            full_response_chunks.append(answer)
            yield _sse(answer)
            yield "event: done\ndata: [DONE]\n\n"

        except Exception as exc:
            logger.exception("AI chat stream error")
            msg = "Sorry, abhi technical issue aa gaya hai. Kripya thoda baad try karein."
            full_response_chunks.append(msg)
            yield _sse(msg)
            yield "event: done\ndata: [DONE]\n\n"

        finally:
            full_text = "".join(full_response_chunks)
            now = datetime.now(timezone.utc).isoformat()

            await db.ai_sessions.update_one(
                {"session_id": payload.session_id},
                {
                    "$setOnInsert": {
                        "session_id": payload.session_id,
                        "created_at": now,
                    },
                    "$push": {
                        "messages": {
                            "$each": [
                                {
                                    "role": "user",
                                    "content": payload.message,
                                    "ts": now,
                                },
                                {
                                    "role": "assistant",
                                    "content": full_text,
                                    "ts": now,
                                },
                            ]
                        }
                    },
                },
                upsert=True,
            )

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


def _sse(text: str) -> str:
    lines = str(text).replace("\r", "").split("\n")
    return "".join(f"data: {line}\n" for line in lines) + "\n"


@api_router.get("/ai/history/{session_id}")
async def ai_history(session_id: str):
    doc = await db.ai_sessions.find_one({"session_id": session_id}, {"_id": 0})
    if not doc:
        return {"session_id": session_id, "messages": []}
    return doc
    # -------------- mount router --------------

app.include_router(api_router)


# ---- Dynamic blog sitemap ----
# frontend/public/sitemap.xml is a static file (fine for pages that don't
# change) but blog posts live in MongoDB and grow over time — a static file
# can never list them. This generates a real sitemap XML from the live,
# published posts on every request. Deployed on the FastAPI backend's own
# domain, so the public site's robots.txt must reference this route's full
# backend URL directly (cross-domain "Sitemap:" lines are valid per the
# sitemap protocol — Google fetches whatever URL is listed, same-origin is
# not required, unlike a same-origin proxy/rewrite which would need extra
# CDN config this repo doesn't otherwise need).
from internship_content_models import TOPIC_LABELS as _TOPIC_LABELS  # noqa: E402

SITEMAP_SITE_URL = "https://thefinancialdoctor.in"


def _xml_escape(text: str) -> str:
    return (
        (text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


@app.get("/sitemap-blog.xml")
async def sitemap_blog():
    from fastapi.responses import Response

    cursor = db["internship_content"].find(
        {"status": "published", "content_type": "blog"},
        {"_id": 0, "id": 1, "published_at": 1, "date_modified": 1},
    ).sort("published_at", -1)

    urls = []
    async for doc in cursor:
        loc = f"{SITEMAP_SITE_URL}/blog/{doc['id']}"
        lastmod = doc.get("date_modified") or doc.get("published_at") or ""
        lastmod = _xml_escape(str(lastmod)[:10])  # YYYY-MM-DD is all <lastmod> needs
        urls.append(
            f"  <url>\n    <loc>{_xml_escape(loc)}</loc>\n"
            f"    <lastmod>{lastmod}</lastmod>\n    <changefreq>monthly</changefreq>\n"
            f"    <priority>0.6</priority>\n  </url>"
        )

    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )
    return Response(content=xml, media_type="application/xml")

from auth_routes import router as auth_router
app.include_router(auth_router)

from attendance_routes import router as attendance_router
app.include_router(attendance_router)

from target_routes import router as target_router
app.include_router(target_router)

from notification_routes import router as notification_router
app.include_router(notification_router)

from pipeline_routes import router as pipeline_router
from notification_ack import router as notification_ack_router

app.include_router(pipeline_router)
app.include_router(notification_ack_router)

from analytics_routes import router as analytics_router
app.include_router(analytics_router)

from lead_routes import router as lead_router
app.include_router(lead_router)

from salary_routes import router as salary_router
app.include_router(salary_router)

from task_routes import router as task_router
app.include_router(task_router)

from onboarding_routes import router as onboarding_router
app.include_router(onboarding_router)

from chat_routes import router as chat_router
app.include_router(chat_router)

from leave_routes import router as leave_router
app.include_router(leave_router)

from access_routes import router as access_router
app.include_router(access_router)

from qr_routes import router as qr_router
app.include_router(qr_router)

from services_routes import router as services_router
app.include_router(services_router)

from documents_routes import router as documents_router
app.include_router(documents_router)

from accounts_routes import router as accounts_router
app.include_router(accounts_router)

from internal_routes import router as internal_router
app.include_router(internal_router)

from google_business_routes import router as google_business_router
app.include_router(google_business_router)

from activity_routes import router as activity_router
app.include_router(activity_router)

from storage_routes import router as storage_router
app.include_router(storage_router)

from cleanup_routes import router as cleanup_router
app.include_router(cleanup_router)

from certificate_routes import router as certificate_router
app.include_router(certificate_router)

from invoice_routes import router as invoice_router
app.include_router(invoice_router)

from letterhead_routes import router as letterhead_router
app.include_router(letterhead_router)

from document_search_routes import router as document_search_router
app.include_router(document_search_router)

from internship_routes import router as internship_router
app.include_router(internship_router)

from internship_content_routes import router as internship_content_router
app.include_router(internship_content_router)

from internship_manager_routes import router as internship_manager_router
app.include_router(internship_manager_router)

from internship_mailbox_routes import router as internship_mailbox_router
app.include_router(internship_mailbox_router)

from internship_connect_routes import router as internship_connect_router
app.include_router(internship_connect_router)

from research_routes import router as research_router
app.include_router(research_router)

from research_autopay import router as research_autopay_router
app.include_router(research_autopay_router)

from research_partner import router as research_partner_router
app.include_router(research_partner_router)

from research_ops import router as research_ops_router
app.include_router(research_ops_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


@app.on_event("startup")
async def create_db_indexes():
    """Idempotent — safe to run on every boot. leads/users are the two
    heaviest-queried collections (search, per-employee filtering, login
    lookup) and previously had no indexes beyond the default _id."""
    from database import leads_collection, users_collection
    await leads_collection.create_index("phone")
    await leads_collection.create_index("name")
    await leads_collection.create_index("assigned_to")
    await leads_collection.create_index("status")
    await leads_collection.create_index("batch_id")
    await leads_collection.create_index([("assigned_to", 1), ("call_touched", 1)])
    await users_collection.create_index("phone")
    await users_collection.create_index("email")
    await users_collection.create_index("role")


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8001))
    uvicorn.run("server:app", host="0.0.0.0", port=port)
