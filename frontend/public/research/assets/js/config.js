/* ============================================================
   TFD RESEARCH DESK — SITE CONFIG  (edit everything here)
   ============================================================ */
window.TFD = {
  BACKEND_URL: "https://sagartfd.onrender.com",   // FastAPI backend (leads, partner mail, Cashfree orders, WhatsApp)
  PAYMENTS_LIVE: false,  // true = checkout opens real Cashfree payment. Keep false until SEBI RA registration + RESEARCH_PAYMENTS_ENABLED=true on the backend.
  BACKEND_AUTH: false,     // true = partner / researcher / admin sign-in and partner KYC go through the backend (set true at launch)
  PREVIEW_BANNER: false,   // true = show the "Preview build" strip on every page
  DEMO_MODE: true,   // true = no real payment / no real data sent. Set false ONLY after SEBI RA registration + backend is live.
  PARTNER_AUTO_APPROVE: true,   // true = partner link + login issued right after agreement is signed
  RA_REG_NO: "INH_________ (application in process)",   // put your real SEBI RA number here
  GST: 0.18,
  PARTNER_SHARE: 0.70,          // partner commission = 70% of net fee (excluding GST)

  BRAND: {
    name: "The Financial Doctor",
    desk: "TFD Research Desk",
    logo: "assets/img/logo.png",           // put your logo file here (PNG/SVG). Falls back to a "TFD" mark if missing.
    whatsapp: "+91 XXXXX XXXXX",           // official business WhatsApp number
    email: "wecare@thefinancialdoctor.in",
    site: "https://www.thefinancialdoctor.in"
  },

  BILLING: {
    0: { label: "per day",  discount: 0, daily: true },      // pay per trading day via daily AutoPay
    1: { label: "1 month",  discount: 0 },
    3: { label: "3 months", discount: 0.10 },
    6: { label: "6 months", discount: 0.20 }
  },

  /* Instalments: client pays 1/N now, the rest are auto-debited (UPI AutoPay / e-NACH / card mandate set up in the same checkout). */
  INSTALLMENTS: { count: 2, minMonths: 1, maxMonths: 1, graceDays: 3 },
  AUTOPAY_METHODS: ["UPI AutoPay", "e-NACH (net banking / debit card)", "Credit / debit card mandate"],
  DAILY_NOTE: "Debited once on each market day (Mon–Fri, excluding exchange holidays) until you cancel. Cancel anytime by replying STOP on WhatsApp.",

  /* Which research segments each plan receives */
  COVERS: { swing: ["swing"], intraday: ["intraday"], options: ["options"], combo: ["swing", "intraday", "options"] },

  /* DEMO staff logins (browser-only demo). In live mode use real server-side authentication with strong passwords + 2FA. */
  STAFF: {
    admin:    { id: "admin",   password: "Admin@123",    name: "TFD Admin" },
    research: { id: "analyst", password: "Research@123", name: "Research Analyst" }
  },

  PLANS: [
    { id: "swing", daily: 399, name: "Swing Research", monthly: 5999, icon: "swing",
      sub: "Cash-market calls for traders who hold positions for days to weeks.",
      capital: "₹1,00,000 +", holding: "2 days – 3 weeks", calls: "2–4 calls per week*", risk: "Moderate",
      segment: "NSE cash stocks", suitedFor: "Working professionals and part-time traders who cannot watch the screen all day.",
      youDo: "Check the call in the evening/morning, place your own order with your broker, keep the stop-loss.",
      features: [["Swing / positional cash calls", 1], ["Entry, target & stop-loss on every call", 1], ["Target & stop-loss update messages", 1], ["Weekly market outlook note", 1], ["Intraday calls", 0], ["Index options calls", 0]] },
    { id: "intraday", daily: 499, name: "Intraday Research", monthly: 7999, icon: "intraday",
      sub: "Same-day cash-market calls, to be closed within market hours.",
      capital: "₹1,00,000 +", holding: "Same day (exit by 3:15 PM)", calls: "2–4 calls per day*", risk: "High",
      segment: "NSE cash stocks (intraday)", suitedFor: "Active traders who can watch the market during the day.",
      youDo: "Act on the call quickly, follow the validity time, exit by the given time even if no level is hit.",
      features: [["Intraday cash calls", 1], ["Entry, target & stop-loss on every call", 1], ["Live target & stop-loss updates", 1], ["Validity time on every call", 1], ["Swing calls", 0], ["Index options calls", 0]] },
    { id: "options", daily: 699, name: "Index Options", monthly: 9999, icon: "options",
      sub: "Nifty & Bank Nifty option calls with defined risk levels.",
      capital: "₹1,50,000 +", holding: "Intraday to expiry", calls: "1–3 calls per day*", risk: "Very high",
      segment: "Nifty & Bank Nifty options", suitedFor: "Experienced traders who understand option premium decay and can accept the loss of the full premium.",
      youDo: "Check strike & premium levels, size your position so one stop-loss is a small part of your capital.",
      features: [["Nifty & Bank Nifty options calls", 1], ["Entry, target & stop-loss on every call", 1], ["Live updates on WhatsApp", 1], ["Weekly market outlook note", 1], ["Priority support", 1], ["Cash-market calls", 0]] },
    { id: "combo", daily: 999, name: "Complete Combo", monthly: 14999, icon: "combo", featured: true, tag: "All segments included",
      sub: "Swing + Intraday + Index Options in one plan, one fee.",
      capital: "₹3,00,000 +", holding: "Intraday to weeks", calls: "Calls from all three plans*", risk: "Moderate to very high",
      segment: "Cash + Index options", suitedFor: "Serious traders who want every segment and can manage multiple positions.",
      youDo: "Choose the calls that match your capital and risk — you are never required to take every call.",
      features: [["Swing, intraday & options calls", 1], ["Entry, target & stop-loss on every call", 1], ["Live updates on WhatsApp", 1], ["Weekly market outlook note", 1], ["Priority support", 1], ["One simple fee for everything", 1]] }
  ],

  /* Demo coupons. In live mode, coupons MUST be validated on the server. */
  COUPONS: {
    WELCOME10: { type: "pct",  value: 10,  label: "10% off your first subscription" },
    TFD500:    { type: "flat", value: 500, label: "₹500 off", minFee: 5999 }
  },

  /* TRACK RECORD — leave EMPTY until you have real, SEBI-verified data.
     Each item: {date:"2026-12-01", symbol:"XYZ", segment:"Swing", side:"BUY", entry:100, target:110, sl:95, exit:108, result:"Target 1 hit"}  */
  TRACK_RECORD: [],

  /* ============================================================
     RESEARCH DESK AUTOMATION
     ============================================================ */
  RESEARCH: {
    /* SEBI RA number is shown in the WELCOME message and WEEKLY note — not repeated on every call (as requested).
       NOTE: confirm with your SEBI compliance advisor whether each recommendation must also carry the registration number / disclosures.
       If yes, set this to true — the call template will then add the RA number to every call. */
    REG_NO_IN_EVERY_CALL: false,
    CALL_DISCLAIMER: "Research view only. Not a guarantee of profit. Market risk applies — trade at your own discretion and risk.",
    OPTIONS_DISCLAIMER: "Options can lose the entire premium. Keep position size small.",
    SELL_DISCLAIMER: "Option selling needs margin and carries very high risk.",
    FULL_DISCLAIMER: "Registration granted by SEBI and certification from NISM in no way guarantee performance of the intermediary or provide any assurance of returns to investors. Investments in securities markets are subject to market risks. Research views are the analyst's opinion; they do not guarantee profit. Derivatives and intraday trading carry a high risk of loss. Past results do not indicate future performance. Always take your own decision and use a stop-loss.",
    SQUAREOFF_TIME: "15:15",          // intraday square-off alert (local time, 24h)
    ALERT_SOUND: true,
    /* quick levels as % of entry price: sl / t1 / t2 */
    PRESETS: {
      options:  [ {label:"Tight", sl:20, t1:30, t2:60}, {label:"Standard", sl:25, t1:40, t2:80}, {label:"Wide", sl:30, t1:50, t2:100} ],
      intraday: [ {label:"Tight", sl:0.6, t1:1.0, t2:1.8}, {label:"Standard", sl:1.0, t1:1.6, t2:2.8}, {label:"Wide", sl:1.5, t1:2.5, t2:4.5} ],
      swing:    [ {label:"Tight", sl:3, t1:5, t2:9}, {label:"Standard", sl:4, t1:7, t2:12}, {label:"Wide", sl:5, t1:9, t2:15} ]
    },
    VALIDITY: {
      intraday: ["Today 3:15 PM", "Today 2:30 PM", "Today 12:00 PM"],
      options:  ["Today 3:15 PM", "Till expiry (updates will be sent)", "Today 2:30 PM"],
      swing:    ["2 – 3 weeks (closing basis)", "1 week (closing basis)", "3 – 5 days (closing basis)"]
    },
    RATIONALE: {
      common:  ["Breakout above resistance with volume support", "Bounce from a strong support zone", "Trend continuation above key moving averages", "Momentum with rising participation", "Pullback in an established uptrend", "Breakdown below support with weak momentum", "Rejection from a major resistance"],
      options: ["Index trading near a key level; clear stop-loss on the premium", "Momentum setup; defined risk on the premium", "Expiry-week move expected on level breakout"]
    }
  },

  /* ============================================================
     LIVE PRICES
     provider "simulated": random-walk prices + Black-Scholes option premium — FOR DEMO ONLY (not real market data).
     provider "api": your backend returns real prices from a licensed broker/data feed (Zerodha Kite / Upstox / Dhan / Angel One …).
        GET  {apiUrl}?keys=NIFTY,STK:RELIANCE,OPT:NIFTY|2026-11-24|25900|CE   →   { "NIFTY": 25912.4, "STK:RELIANCE": 1498.2, "OPT:NIFTY|2026-11-24|25900|CE": 118.35 }
        (API keys must stay on your server — never in this file.)
     ============================================================ */
  MARKET: { provider: "simulated", apiUrl: "", pollMs: 1500, riskFreeRate: 0.065 },

  /* Index option universe. base = starting level for the SIMULATOR only (edit freely). step = strike gap. */
  INDICES: [
    { key:"NIFTY",      name:"NIFTY 50",             short:"NIFTY",      base:25900, step:50,  iv:0.13, expiry:{ weekly:2, monthly:2 } },   // weekly Tue, monthly last Tue
    { key:"BANKNIFTY",  name:"BANK NIFTY",           short:"BANKNIFTY",  base:58500, step:100, iv:0.15, expiry:{ monthly:2 } },             // monthly only (last Tue)
    { key:"SENSEX",     name:"SENSEX",               short:"SENSEX",     base:84500, step:100, iv:0.13, expiry:{ weekly:4, monthly:4 } },   // weekly Thu, monthly last Thu
    { key:"FINNIFTY",   name:"NIFTY FIN SERVICES",   short:"FINNIFTY",   base:27400, step:50,  iv:0.15, expiry:{ monthly:2 } },
    { key:"MIDCPNIFTY", name:"NIFTY MIDCAP SELECT",  short:"MIDCPNIFTY", base:13600, step:25,  iv:0.17, expiry:{ monthly:2 } }
  ],
  /* Exchange holidays (YYYY-MM-DD) — expiry moves to the previous trading day. Verify against the NSE/BSE holiday list. */
  HOLIDAYS: ["2026-11-24","2026-12-25"],

  /* Stocks for intraday / swing calls. [symbol, simulator base price] */
  STOCKS: [["RELIANCE",1500],["TCS",3200],["HDFCBANK",1000],["INFY",1550],["ICICIBANK",1400],["SBIN",930],["BHARTIARTL",2000],["ITC",410],["LT",3700],["AXISBANK",1200],["KOTAKBANK",2100],["HINDUNILVR",2400],["BAJFINANCE",1000],["MARUTI",15500],["SUNPHARMA",1700],["M&M",3600],["NTPC",330],["POWERGRID",290],["ONGC",240],["COALINDIA",380],["ADANIENT",2400],["ADANIPORTS",1450],["ASIANPAINT",2500],["TITAN",3700],["ULTRACEMCO",12000],["WIPRO",260],["HCLTECH",1600],["TECHM",1550],["JSWSTEEL",1100],["TATASTEEL",170],["HINDALCO",800],["GRASIM",2800],["BAJAJFINSV",2000],["NESTLEIND",1250],["DRREDDY",1250],["CIPLA",1500],["EICHERMOT",6800],["HEROMOTOCO",5500],["BPCL",330],["IOC",170],["INDUSINDBK",800],["TRENT",4700],["ETERNAL",300],["BEL",400],["HAL",4400],["DLF",750],["IRCTC",750],["PNB",115],["BANKBARODA",260],["VEDL",500],["SBILIFE",1900],["HDFCLIFE",760],["TATAPOWER",390],["JIOFIN",300],["INDIGO",5800],["DMART",4100]],

  /* ============================================================
     PARTNER PORTAL
     ============================================================ */
  PARTNER: {
    LEVELS: [ { name:"Starter", min:0 }, { name:"Silver", min:5 }, { name:"Gold", min:15 }, { name:"Platinum", min:30 } ],   // recognition only — commission stays at PARTNER_SHARE
    TRADING_DAYS_PER_MONTH: 22,
    MAX_TEAM: 50,
    LEAD_STATUS: ["New","Left checkout","Contacted","Interested","Link sent","Converted","Not interested"]
  },

};

/* ---------- Backend calls ---------- */
window.TFD.api = function(path, body, method){
  return fetch(window.TFD.BACKEND_URL + path, { method: method || (body ? "POST" : "GET"), headers:{"Content-Type":"application/json"}, body: body ? JSON.stringify(body) : undefined, keepalive: !!body })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok:r.ok, status:r.status, data:d }; }); })
    .catch(function(){ return { ok:false, status:0, data:{} }; });
};

/* ---------- Alerts to TFD ----------
   1) Backend (/api/research/partners | /leads) -> emails the team + welcome mail, saved in MongoDB.
   2) If the backend is unreachable, fall back to the main site's EmailJS service so no lead is lost.
   Only non-sensitive fields are sent (never PAN, Aadhaar, bank, DOB). NOTIFY_EMAIL:false switches off. */
window.TFD.NOTIFY_EMAIL = true;
window.TFD.notify = function(kind, d){
  d = d || {};
  try{ if(window.TFDtrack) TFDtrack(/partner/i.test(kind)?"partner_signup":"purchase_demo",{ demo_mode:!!window.TFD.DEMO_MODE }); }catch(e){}
  if(!window.TFD.NOTIFY_EMAIL) return Promise.resolve(false);
  var isPartner = /partner/i.test(kind);
  var req = isPartner
    ? window.TFD.api("/api/research/partners", { name:d.name, mobile:d.mobile, email:d.email, city:d.city||"-", state:d.state||null, partner_code:d.partnerCode||null, partner_id:d.partnerId||null })
    : window.TFD.api("/api/research/leads", { name:d.name, mobile:d.mobile, email:d.email||null, city:d.city||null, plan_id:null, referral:(d.referredBy&&d.referredBy!=="-")?d.referredBy:null, source:"checkout_"+(window.TFD.DEMO_MODE?"demo":"live") });
  return req.then(function(res){ if(res.ok) return true; return window.TFD.emailjsFallback(kind, d); });
};
window.TFD.emailjsFallback = function(kind, d){
  var msg = Object.keys(d).map(function(k){ return k+": "+d[k]; }).join("\n");
  return fetch("https://api.emailjs.com/api/v1.0/email/send", {
    method:"POST", headers:{"Content-Type":"application/json"}, keepalive:true,
    body: JSON.stringify({ service_id:"service_tgaf18k", template_id:"template_ikee3pt", user_id:"FvB3BN4WHB03ZhD5R",
      template_params:{ from_name:(d.name||"Research Desk lead"), phone:(d.mobile||"-"), email:(d.email||"Not provided"),
        service:"TFD Research Desk – "+kind, message:msg+"\n\n(Source: thefinancialdoctor.in/research/"+(window.TFD.DEMO_MODE?" – demo mode":"")+")" } })
  }).then(function(r){ return r.ok; }).catch(function(){ return false; });
};

/* authenticated / multipart helper: TFD.apiX(path,{method,body,form,token}) -> {ok,status,data} */
window.TFD.apiX = function(path, o){
  o = o || {}; var h = {}; var init = { method:o.method||"POST", headers:h };
  if(o.token) h["Authorization"] = "Bearer "+o.token;
  if(o.form){ init.body = o.form; } else if(o.body !== undefined){ h["Content-Type"]="application/json"; init.body = JSON.stringify(o.body); }
  return fetch((window.TFD.BACKEND_URL||"")+path, init)
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok:r.ok, status:r.status, data:d }; }); })
    .catch(function(){ return { ok:false, status:0, data:{} }; });
};
window.TFD.errText = function(res, fallback){ var d=res&&res.data&&res.data.detail; return typeof d==="string" ? d : (fallback||"Something went wrong. Please try again."); };
