/* Shared helpers, header/footer, animations */
(function(){
const T = window.TFD;
const $  = (s,c=document)=>c.querySelector(s);
const $$ = (s,c=document)=>[...c.querySelectorAll(s)];
const inr = n => "₹" + Math.round(n).toLocaleString("en-IN");
/* DEMO partner account: all data lives in this tab's sessionStorage ("demo:" keys) — never touches real data, admin totals or the server, and vanishes when the tab closes. */
const isDemo = () => { try{ return !!sessionStorage.getItem("tfd_demo_partner"); }catch(e){ return false; } };
const IS_DEMO = (()=>{ try{ return !!sessionStorage.getItem("tfd_demo_partner"); }catch(e){ return false; } })();
if(IS_DEMO && window.TFD){ const off=()=>Promise.resolve({ok:false,status:0,data:{}}); window.TFD.api=off; window.TFD.apiX=off; window.TFD.notify=()=>Promise.resolve(false); window.TFD.NOTIFY_EMAIL=false; }
const store = {
  get(k,d){ try{ const v=JSON.parse(isDemo()?sessionStorage.getItem("demo:"+k):localStorage.getItem(k)); return v==null?d:v; }catch(e){ return d; } },
  set(k,v){ try{ if(isDemo()) sessionStorage.setItem("demo:"+k,JSON.stringify(v)); else localStorage.setItem(k,JSON.stringify(v)); }catch(e){} }
};
const sess = {
  get(k,d){ try{ const v=JSON.parse(sessionStorage.getItem(k)); return v==null?d:v; }catch(e){ return d; } },
  set(k,v){ try{ sessionStorage.setItem(k,JSON.stringify(v)); }catch(e){} },
  del(k){ try{ sessionStorage.removeItem(k); }catch(e){} }
};

/* ---------- referral capture (?ref=CODE, valid 30 days) ---------- */
(function(){
  const r = new URLSearchParams(location.search).get("ref");
  if(r && /^[A-Za-z0-9\-]{4,20}$/.test(r)) store.set("tfd_ref",{code:r.toUpperCase(),at:Date.now()});
})();
function getRef(){ const r=store.get("tfd_ref",null); return (r && Date.now()-r.at < 30*864e5) ? r.code : null; }

/* ---------- pricing ---------- */
/* months: 0 = daily, 1/3/6 = period. mode: "full" | "inst" (2 instalments, 1-month plan only) | "daily" (daily AutoPay) */
function planPrice(plan, months, coupon, mode){
  const b = T.BILLING[months], daily = !!b.daily;
  let full, fee;
  if(daily){ full = fee = plan.daily; }
  else { full = plan.monthly * months; fee = b.discount ? Math.round(full * (1 - b.discount) / 100) * 100 - 1 : full; }
  const periodSave = full - fee;
  let couponOff = 0;
  if(coupon && !daily){
    if(coupon.type==="pct")  couponOff = Math.round(fee * coupon.value / 100);
    if(coupon.type==="flat") couponOff = Math.min(coupon.value, fee);
  }
  const net = fee - couponOff;
  const gst = Math.round(net * T.GST);
  const total = net + gst;
  mode = daily ? "daily" : (mode==="inst" && months >= T.INSTALLMENTS.minMonths && months <= T.INSTALLMENTS.maxMonths ? "inst" : "full");
  let schedule;
  if(mode==="inst"){
    const n = T.INSTALLMENTS.count, step = months / n * 30;       // days between debits
    const partNet = Math.round(net / n), partTotal = Math.round(total / n);
    schedule = Array.from({length:n},(_,i)=>({ no:i+1, inDays:Math.round(step*i),
      net: i===n-1 ? net - partNet*(n-1) : partNet, amount: i===n-1 ? total - partTotal*(n-1) : partTotal }));
  } else schedule = [{ no:1, inDays:0, net, amount:total }];
  return { full, fee, periodSave, couponOff, net, gst, total, mode, schedule, payNow: schedule[0].amount, payNowNet: schedule[0].net,
           perMonth: daily ? null : fee / months, daily };
}
function checkCoupon(code, plan, months){
  code = (code||"").trim().toUpperCase();
  const c = T.COUPONS[code];
  if(!c || c.disabled) return {ok:false, msg:"This coupon code is not valid."};
  if(T.BILLING[months].daily) return {ok:false, msg:"Coupons are not valid on daily plans."};
  const pr = planPrice(plan, months, null);
  if(c.minFee && pr.fee < c.minFee) return {ok:false, msg:"This coupon needs a minimum fee of "+inr(c.minFee)+"."};
  return {ok:true, code, coupon:c};
}
/* admin-created coupons (demo: browser storage) */
Object.assign(T.COUPONS, store.get("tfd_coupons",{}));

/* ---------- subscriptions, messages (shared by admin + research portals) ---------- */
function orderEnd(o){ return o.months===0 ? Infinity : new Date(o.at).getTime() + o.months*30*864e5; }
function isActiveOrder(o){ return !o.cancelled && !o.paused && Date.now() < orderEnd(o); }
function orderCovers(o, segment){ return (T.COVERS[o.plan]||[]).includes(segment); }
const SEG_LABEL = { swing:"SWING", intraday:"INTRADAY", options:"INDEX OPTIONS" };
const f2 = n => (+n).toLocaleString("en-IN",{minimumFractionDigits:0,maximumFractionDigits:2});
const pnlPct = (c, price) => (c.side==="BUY"?1:-1) * (price - c.entry) / c.entry * 100;
const sgn = v => (v>=0?"+":"−") + Math.abs(v).toFixed(1) + "%";
/* Auto-built call message. The long disclaimer + SEBI RA number go in the welcome message and weekly note (see T.RESEARCH.REG_NO_IN_EVERY_CALL). */
function callMessage(c){
  const R = T.RESEARCH, buy = c.side==="BUY", opt = c.segment==="options", L = [];
  L.push("*NEW RESEARCH CALL · "+SEG_LABEL[c.segment]+"*", "");
  L.push("📌 *"+c.symbol+"*");
  if(opt && c.spot) L.push("📈 Index spot: "+f2(c.spot));
  L.push((buy?"🟢 BUY ":"🔴 SELL ")+(c.entry2 ? "₹"+f2(c.entry)+" – ₹"+f2(c.entry2) : "near ₹"+f2(c.entry)));
  L.push("🎯 Target 1: ₹"+f2(c.t1));
  if(c.t2) L.push("🎯 Target 2: ₹"+f2(c.t2));
  L.push("🛑 Stop-loss: ₹"+f2(c.sl), "⏰ Valid till: "+c.validity);
  if(c.rationale) L.push("", "*Why:* "+c.rationale);
  L.push("");
  if(opt) L.push("⚠️ "+R.OPTIONS_DISCLAIMER+(c.side==="SELL" ? " "+R.SELL_DISCLAIMER : ""));
  L.push("_"+R.CALL_DISCLAIMER+"_");
  if(R.REG_NO_IN_EVERY_CALL) L.push("— The Financial Doctor · SEBI RA: "+T.RA_REG_NO);
  return L.join("\n");
}
function updateMessage(c, u){
  const R = T.RESEARCH, head = (u.type==="target" ? "✅" : u.type==="sl" ? "🛑" : u.type==="trail" ? "🔔" : "ℹ️");
  let body;
  const pl = u.type==="trail" ? "" : " ("+sgn(pnlPct(c,u.price))+" on entry ₹"+f2(c.entry)+")";
  if(u.type==="target") body = (u.label||"Target")+" reached at ₹"+f2(u.price)+pl+". "+(u.note||"Book profit as per your plan.");
  else if(u.type==="sl") body = "Stop-loss hit at ₹"+f2(u.price)+pl+". The call is *closed*. "+(u.note||"Please exit if still holding.");
  else if(u.type==="trail") body = "Trail your stop-loss to ₹"+f2(u.price)+". "+(u.note||"");
  else body = "The call is *closed* at ₹"+f2(u.price)+pl+". "+(u.note||"");
  return head+" *UPDATE · "+c.symbol+"*\n"+body.trim()+"\n\n_"+R.CALL_DISCLAIMER+"_";
}
/* one-time welcome message (carries the full disclosure + SEBI RA number) */
function welcomeMessage(o){
  const R = T.RESEARCH;
  return "*Welcome to "+T.BRAND.desk+"* 🙏\n\nHi "+String(o.name||"").split(" ")[0]+", your *"+o.planName+"* plan is active.\n\n*What happens next*\n• Research calls arrive here with entry, target and stop-loss.\n• Updates follow when a level is hit.\n• Take only the calls that fit your capital and risk.\n\n*Please remember*\n• Always use the stop-loss.\n• Risk only a small part of capital on one call.\n• We never ask for your password, OTP or money outside the website.\n\n*Disclosure*\nSEBI Research Analyst Reg. No.: "+T.RA_REG_NO+"\n_"+R.FULL_DISCLAIMER+"_\n\nSupport: "+T.BRAND.email+" · Reply STOP to unsubscribe.";
}
const BANNED = /(guarantee|guaranteed|sure\s?shot|100\s?%|risk[- ]?free|assured|jackpot|no loss|fixed return|double your|btst)/i;

/* ---------- partners, teams, leads, contests (shared) ---------- */
const getPartners = () => store.get("tfd_partners",[]);
const getTeam = () => store.get("tfd_team",[]);
const getOrders = () => store.get("tfd_orders",[]);
const getContests = () => store.get("tfd_contests",[]);
const collectedNet = o => (o.collectedNet!=null ? o.collectedNet : o.net);
function teamOf(p){ return getTeam().filter(m=>m.partnerCode===p.code); }
function refCodes(p){ return [p.code, ...teamOf(p).map(m=>m.code)]; }
function ordersOfPartner(p){ const cs = refCodes(p); return getOrders().filter(o=>cs.includes(o.ref)); }
function partnerByRef(ref){
  if(!ref) return null; const ps = getPartners(); let p = ps.find(x=>x.code===ref);
  if(p) return {partner:p, member:null};
  const m = getTeam().find(x=>x.code===ref); if(m){ p = ps.find(x=>x.code===m.partnerCode); if(p) return {partner:p, member:m}; }
  return null;
}
function contestState(c){
  const now = Date.now(), s = new Date(c.start+"T00:00:00").getTime(), e = new Date(c.end+"T23:59:59").getTime();
  if(c.declared) return "ended"; if(c.cancelled) return "cancelled"; if(now < s) return "upcoming"; if(now > e) return "closed"; return "live";   // closed = time over, winners not yet declared
}
const CONTEST_METRICS = { clients:"Clients joined", sales:"Net sales (₹, ex-GST)", combo:"Complete Combo plans sold" };
function contestScore(c, p){
  const s = new Date(c.start+"T00:00:00").getTime(), e = new Date(c.end+"T23:59:59").getTime();
  const os = ordersOfPartner(p).filter(o=>!o.cancelled && new Date(o.at).getTime()>=s && new Date(o.at).getTime()<=e);
  if(c.metric==="sales") return Math.round(os.reduce((a,o)=>a+collectedNet(o),0));
  if(c.metric==="combo") return os.filter(o=>o.plan==="combo").length;
  return os.length;
}
function leaderboard(c){ return getPartners().filter(p=>p.status==="active").map(p=>({p, score:contestScore(c,p)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score); }
function toCSV(rows){ return "﻿"+rows.map(r=>r.map(v=>{ v = v==null?"":String(v); return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }).join(",")).join("\r\n"); }
function downloadCSV(name, rows){
  const b = new Blob([toCSV(rows)],{type:"text/csv;charset=utf-8"}), a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },500);
}
const esc = s => String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const dateIN = x => new Date(x).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"});
const timeIN = x => new Date(x).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
function copyText(t, btn, label){ try{ navigator.clipboard.writeText(t); }catch(e){ const i=document.createElement("textarea"); i.value=t; document.body.appendChild(i); i.select(); try{ document.execCommand("copy"); }catch(x){} i.remove(); } if(btn){ const o=label||btn.textContent; btn.textContent="Copied ✓"; setTimeout(()=>btn.textContent=o,1600); } }

/* ---------- staff auth (demo) ---------- */
function staffGuard(role){
  const s = sess.get("tfd_staff_"+role, null);
  return s || null;
}
async function staffLogin(role, id, pw){
  if(T.BACKEND_AUTH){
    /* LIVE: researcher -> research accounts; admin -> main CRM admin login. No passwords live in this file. */
    if(role==="research"){
      const r = await T.apiX("/api/research/account/login",{ body:{ id:id.trim(), password:pw, role:"researcher" } });
      if(r.ok){ sess.set("tfd_staff_research",{id:r.data.account.id,name:r.data.account.name,token:r.data.token,at:Date.now()}); return true; }
      return false;
    }
    const r = await T.apiX("/api/auth/login",{ body:{ phone:id.trim(), password:pw } });
    if(r.ok && r.data.user && r.data.user.role==="admin"){ sess.set("tfd_staff_admin",{id:r.data.user.id,name:r.data.user.name||"TFD Admin",token:r.data.access_token,at:Date.now()}); return true; }
    return false;
  }
  const u = T.STAFF[role];
  if(u && id.trim().toLowerCase()===u.id && pw===u.password){ sess.set("tfd_staff_"+role,{id:u.id,name:u.name,at:Date.now()}); return true; }
  if(role==="research"){      /* demo: researchers added from the admin portal (browser only) */
    const x = store.get("tfd_researchers",[]).find(r=>r.status==="active" && (r.id.toLowerCase()===id.trim().toLowerCase()||r.mobile===id.trim()||r.email.toLowerCase()===id.trim().toLowerCase()));
    if(x && x.pwHash===await sha(x.id+":"+pw)){ sess.set("tfd_staff_research",{id:x.id,name:x.name,at:Date.now()}); return true; }
  }
  return false;
}
/* keeps the (browser-side) dashboard working in live mode: mirror the server profile locally, never the password */
function mirrorPartner(a){
  const ps = store.get("tfd_partners",[]); const rec = { id:a.id, code:a.code, name:a.name, mobile:a.mobile, email:a.email, city:a.city||"", state:a.state||"",
    status:a.status, kycPending:!!a.kyc_pending, createdAt:a.created_at, panMasked:a.pan_masked||"Pending KYC", aadhaarLast4:a.aadhaar_last4||"—",
    bank:{ name:(a.bank&&a.bank.bank)||"—", ifsc:(a.bank&&a.bank.ifsc)||"—", acctMasked:(a.bank&&a.bank.acct_masked)||"—" } };
  const i = ps.findIndex(p=>p.id===a.id); if(i>=0) ps[i] = { ...ps[i], ...rec }; else ps.push(rec);
  store.set("tfd_partners",ps); return rec;
}

/* ---------- validators ---------- */
const V = {
  mobile: s => /^[6-9]\d{9}$/.test(s),
  email:  s => /^\S+@\S+\.\S+$/.test(s),
  pan:    s => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s),
  ifsc:   s => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s),
  pin:    s => /^[1-9]\d{5}$/.test(s),
  acct:   s => /^\d{9,18}$/.test(s),
  aadhaar(s){
    if(!/^[2-9]\d{11}$/.test(s)) return false;
    const d=[[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
    const p=[[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
    let c=0; s.split("").reverse().forEach((ch,i)=>{ c=d[c][p[i%8][+ch]]; });
    return c===0;
  },
  age18(dob){ if(!dob) return false; const d=new Date(dob), n=new Date(); let a=n.getFullYear()-d.getFullYear(); const m=n.getMonth()-d.getMonth(); if(m<0||(m===0&&n.getDate()<d.getDate())) a--; return a>=18 && a<100; },
  file(f, mb=3){ if(!f) return "Please upload this document."; if(!/^(image\/(jpeg|png)|application\/pdf)$/.test(f.type)) return "Only JPG, PNG or PDF allowed."; if(f.size>mb*1024*1024) return "File must be under "+mb+" MB."; return ""; }
};
async function sha(s){
  try{ const b=await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
  catch(e){ let h=0; for(const c of s) h=(h*31+c.charCodeAt(0))|0; return "x"+h; }
}
const STATES = ["Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chhattisgarh","Goa","Gujarat","Haryana","Himachal Pradesh","Jharkhand","Karnataka","Kerala","Madhya Pradesh","Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Punjab","Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal","Delhi","Jammu & Kashmir","Ladakh","Chandigarh","Puducherry"];
const rid = (p) => p + Date.now().toString(36).toUpperCase().slice(-5) + Math.random().toString(36).toUpperCase().slice(2,5);

/* ---------- header / footer ---------- */
function logoHTML(){   /* official logo image; falls back to a text mark if the file is missing */
  return `<img class="brand-img" src="${T.BRAND.logo}" alt="${T.BRAND.name} — Treating Your Financial Health" onerror="TFDApp.logoFail(this)">`;
}
function logoFail(img){ const p=img.parentNode; p.classList.add("fb"); img.outerHTML='<span class="mark">TFD</span><span class="brand-t">'+T.BRAND.name+'</span>'; }
function renderChrome(){
  const active = document.body.dataset.active || "";
  const L = (href,key,label)=>`<a href="${href}" class="${active===key?'on':''}">${label}</a>`;
  const h = $("#site-header");
  if(h){
    h.innerHTML = `
    <div class="preview ${T.DEMO_MODE&&T.PREVIEW_BANNER?'':'hide'}">Preview build — services begin only after SEBI Research Analyst registration. No payment is taken and no data leaves your browser.</div>
    <div class="topbar"><div class="wrap nav">
      <a href="index.html" class="brand">${logoHTML()}<span class="brand-desk">RESEARCH<br>DESK</span></a>
      <nav class="links" id="navlinks">
        ${L("index.html","home","Home")}
        ${L("index.html#plans","plans","Plans")}
        ${L("index.html#how","how","How it works")}
        ${L("index.html#messages","msgs","Your messages")}
      </nav>
      <div class="nav-cta">
        <a href="index.html#plans" class="btn btn-primary sm">View plans</a>
        <button class="burger" id="burger" aria-label="Menu"><span></span><span></span><span></span></button>
      </div>
    </div></div>`;
    $("#burger").onclick = ()=> $("#navlinks").classList.toggle("open");
  }
  const f = $("#site-footer");
  if(f){
    f.innerHTML = `<footer><div class="wrap">
      <div class="fgrid">
        <div>
          <div class="foot-logo">${logoHTML()}</div>
          <p>Stock market research calls — intraday, swing and index options — delivered directly on WhatsApp.</p>
          <p style="margin-top:10px">SEBI Research Analyst Reg. No.: <b>${T.RA_REG_NO}</b></p>
          <p style="margin-top:6px">Email: ${T.BRAND.email}</p>
        </div>
        <div><h4>Explore</h4><a href="index.html#plans">Plans &amp; pricing</a><a href="index.html#how">How it works</a><a href="index.html#messages">Sample messages</a><a href="index.html#track">Track record</a><a href="${T.BRAND.site}">Main website</a></div>
        <div><h4>Partners</h4><a href="partner.html">Partner program</a><a href="partner-join.html">Become a partner</a></div>
        <div><h4>Investor information</h4><a href="legal.html#risk">Risk disclosure</a><a href="legal.html#mitc">MITC</a><a href="legal.html#privacy">Privacy policy</a><a href="legal.html#grievance">Grievance &amp; SEBI SCORES</a><a href="legal.html#refund">Refund policy</a></div>
      </div>
      <div class="disc">
        <p><b>Disclaimer:</b> Registration granted by SEBI and certification from NISM in no way guarantee performance of the intermediary or provide any assurance of returns to investors.</p>
        <p>Investments in securities markets are subject to market risks. Read all related documents carefully before investing. Research views are the analyst's opinion and do not guarantee profit. Derivatives and intraday trading carry a high risk of loss. Messages and figures shown on this website are illustrative samples only.</p>
        <p>Always verify a research analyst's SEBI registration on the SEBI website. Never share your trading password, OTP or bank PIN with anyone. Pay only through this website into the official company account.</p>
        <p>© ${new Date().getFullYear()} ${T.BRAND.name}. All rights reserved.</p>
      </div></div></footer>`;
  }
}

/* ---------- reveal + counters ---------- */
function initReveal(){
  const io = new IntersectionObserver(es=>es.forEach(e=>{
    if(e.isIntersecting){
      e.target.classList.add("in"); io.unobserve(e.target);
      $$("[data-count]", e.target).forEach(countUp);
      if(e.target.dataset.count) countUp(e.target);
    }
  }),{threshold:.14});
  $$(".reveal").forEach(el=>io.observe(el));
}
function countUp(el){
  if(el.dataset.run) return; el.dataset.run=1;
  const end=+el.dataset.count, pre=el.dataset.pre||"", suf=el.dataset.suf||"", dur=1300, t0=performance.now();
  (function tick(t){ const p=Math.min(1,(t-t0)/dur), v=Math.round(end*(1-Math.pow(1-p,3)));
    el.textContent = pre + v.toLocaleString("en-IN") + suf; if(p<1) requestAnimationFrame(tick); })(t0);
}

/* WhatsApp-style bold (*text*) + line breaks */
function waFormat(s){
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;")
          .replace(/\*([^*\n]+)\*/g,"<b>$1</b>").replace(/_([^_\n]+)_/g,"<i>$1</i>").replace(/\n/g,"<br>");
}

/* file input helper: shows name + validates */
function bindFile(input, out){
  input.addEventListener("change",()=>{
    const f=input.files[0]; const e=f?V.file(f):"";
    out.textContent = f ? (e ? e : "✓ "+f.name) : "";
    out.className = "fhint " + (f && !e ? "ok" : "bad");
    if(e) input.value="";
  });
}

window.TFDApp = { IS_DEMO,T,$,$$,inr,store,sess,getRef,planPrice,checkCoupon,V,sha,STATES,rid,waFormat,bindFile,logoFail,
  orderEnd,isActiveOrder,orderCovers,callMessage,updateMessage,welcomeMessage,pnlPct,sgn,BANNED,staffGuard,staffLogin,mirrorPartner,SEG_LABEL,f2,
  getPartners,getTeam,getOrders,getContests,collectedNet,teamOf,refCodes,ordersOfPartner,partnerByRef,contestState,CONTEST_METRICS,contestScore,leaderboard,toCSV,downloadCSV,esc,dateIN,timeIN,copyText };

/* On the home page, "index.html#section" links must just scroll — never reload or open another window (mobile in-app browsers did that). */
document.addEventListener("click",e=>{
  const a=e.target.closest && e.target.closest('a[href*="#"]'); if(!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  const m=(a.getAttribute("href")||"").match(/^(?:index\.html)?#([\w-]+)$/); if(!m) return;
  const onIndex=/\/(index\.html)?$/.test(location.pathname); const t=document.getElementById(m[1]);
  if(onIndex && t){ e.preventDefault(); a.removeAttribute("target"); t.scrollIntoView({behavior:"smooth",block:"start"}); try{ history.replaceState(null,"","#"+m[1]); }catch(_){} const nl=document.getElementById("navlinks"); nl&&nl.classList.remove("open"); }
});
document.addEventListener("DOMContentLoaded",()=>{
  renderChrome(); window.TFDArt && TFDArt.hydrate(); initReveal();
});
})();
