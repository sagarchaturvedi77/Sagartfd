/* ============================================================
   TFD MARKET FEED
   - provider "simulated": random-walk spot + Black-Scholes option premium (DEMO ONLY — NOT real market data)
   - provider "api":       polls your backend (see config.js → MARKET) for real prices
   Keys:  NIFTY · STK:RELIANCE · OPT:NIFTY|2026-11-24|25900|CE
   ============================================================ */
(function(){
const T = window.TFD, M = T.MARKET;
const IDX = Object.fromEntries(T.INDICES.map(i=>[i.key,i]));
const STK = Object.fromEntries(T.STOCKS.map(s=>[s[0],s[1]]));
const SK = "tfd_mkt_v1";
let S = null;                         // {spot:{}, open:{}, over:{}}
const watch = new Set(), listeners = [], hist = {};
let timer = null, lastOk = null, feedErr = "";

/* ---------- state ---------- */
function load(){
  try{ S = JSON.parse(sessionStorage.getItem(SK)); }catch(e){}
  if(!S || !S.spot) S = {spot:{}, open:{}, over:{}};
  T.INDICES.forEach(i=>{ if(!S.spot[i.key]){ S.spot[i.key] = i.base*(1+(Math.random()-.5)*0.004); S.open[i.key] = S.spot[i.key]*(1+(Math.random()-.5)*0.003); } });
}
function save(){ try{ sessionStorage.setItem(SK, JSON.stringify(S)); }catch(e){} }
function ensureStock(sym){
  if(S.spot["STK:"+sym]) return true;
  if(STK[sym]==null) return false;
  S.spot["STK:"+sym] = STK[sym]*(1+(Math.random()-.5)*0.01); S.open["STK:"+sym] = S.spot["STK:"+sym]*(1+(Math.random()-.5)*0.006); return true;
}

/* ---------- Black-Scholes (simulator only) ---------- */
const ncdf = x => { const t=1/(1+0.2316419*Math.abs(x)), d=0.3989423*Math.exp(-x*x/2), p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274)))); return x>0?1-p:p; };
function bs(S0,K,Tyr,sigma,r,type){
  if(Tyr<=0) return Math.max(0, type==="CE"?S0-K:K-S0);
  const d1=(Math.log(S0/K)+(r+sigma*sigma/2)*Tyr)/(sigma*Math.sqrt(Tyr)), d2=d1-sigma*Math.sqrt(Tyr);
  return type==="CE" ? S0*ncdf(d1)-K*Math.exp(-r*Tyr)*ncdf(d2) : K*Math.exp(-r*Tyr)*ncdf(-d2)-S0*ncdf(-d1);
}
const tick05 = v => Math.max(0.05, Math.round(v/0.05)*0.05);
const optKey = (idx,exp,strike,type) => "OPT:"+idx+"|"+exp+"|"+strike+"|"+type;
function parseOpt(key){ const [idx,exp,strike,type] = key.slice(4).split("|"); return {idx,exp,strike:+strike,type}; }
function expiryMs(iso){ return new Date(iso+"T15:30:00+05:30").getTime(); }

/* ---------- read ---------- */
function ltp(key){
  if(!key) return null;
  if(S.over[key]!=null) return S.over[key];
  if(key.startsWith("OPT:")){
    const o = parseOpt(key), spot = S.spot[o.idx]; if(spot==null||!IDX[o.idx]) return null;
    if(M.provider==="api" && S.api && S.api[key]!=null) return S.api[key];
    const Ty = Math.max(0, (expiryMs(o.exp)-Date.now())/(365*864e5));
    return Math.round(tick05(bs(spot,o.strike,Ty,IDX[o.idx].iv,M.riskFreeRate,o.type))*100)/100;
  }
  if(key.startsWith("STK:")) ensureStock(key.slice(4));
  if(M.provider==="api" && S.api && S.api[key]!=null) return S.api[key];
  return S.spot[key]!=null ? Math.round(S.spot[key]*100)/100 : null;
}
function change(key){   /* day change % for indices / stocks */
  const o = S.open[key], p = S.spot[key]; if(!o||!p) return 0; return (p-o)/o*100;
}
function spark(key){ return (hist[key]||[]).slice(-40); }

/* ---------- tick ---------- */
function stepSim(){
  const keys = [...T.INDICES.map(i=>i.key), ...Object.keys(S.spot).filter(k=>k.startsWith("STK:"))];
  const shock = (Math.random()+Math.random()+Math.random()+Math.random()-2)*1.7;   // ~N(0,1)
  keys.forEach(k=>{
    const vol = k.startsWith("STK:") ? 0.00045 : 0.00022;
    const common = (S.spot.NIFTY?1:0) * 0;   // (kept simple)
    S.spot[k] *= 1 + vol*((Math.random()+Math.random()+Math.random()+Math.random()-2)*1.7 + shock*0.35);
  });
  /* forced option prices drift slightly so they look live */
  Object.keys(S.over).forEach(k=>{ S.over[k] = Math.max(0.05, S.over[k]*(1+(Math.random()-.5)*0.004)); });
}
async function pollApi(){
  const keys = [...watch]; if(!keys.length||!M.apiUrl) return;
  try{
    const r = await fetch(M.apiUrl+"?keys="+encodeURIComponent(keys.join(",")), {cache:"no-store"});
    if(!r.ok) throw new Error("HTTP "+r.status);
    const j = await r.json(); S.api = Object.assign(S.api||{}, j);
    Object.keys(j).forEach(k=>{ if(!k.startsWith("OPT:")) S.spot[k] = j[k]; });
    lastOk = Date.now(); feedErr = "";
  }catch(e){ feedErr = "Live feed not reachable ("+e.message+")"; }
}
async function tick(){
  if(M.provider==="api") await pollApi(); else { stepSim(); lastOk = Date.now(); }
  [...T.INDICES.map(i=>i.key), ...watch].forEach(k=>{ if(k.startsWith("OPT:")) return; const v = S.spot[k]; if(v==null) return; (hist[k] = hist[k]||[]).push(v); if(hist[k].length>120) hist[k].shift(); });
  save(); listeners.forEach(fn=>{ try{ fn(); }catch(e){ console.error(e); } });
}
function start(){ if(timer) return; load(); tick(); timer = setInterval(tick, M.pollMs||1500); }

/* ---------- expiry dates ---------- */
const iso = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const isHol = d => d.getDay()===0 || d.getDay()===6 || T.HOLIDAYS.includes(iso(d));
function prevTrading(d){ const x = new Date(d); while(isHol(x)) x.setDate(x.getDate()-1); return x; }
function lastWeekdayOfMonth(y,m,wd){ const d = new Date(y,m+1,0); while(d.getDay()!==wd) d.setDate(d.getDate()-1); return d; }
function expiries(idxKey){
  const cfg = IDX[idxKey].expiry, now = new Date(), out = [], nowMs = Date.now();
  const add = (d,kind)=>{ const e = prevTrading(d), k = iso(e); if(expiryMs(k) < nowMs) return; if(!out.some(x=>x.iso===k)) out.push({iso:k, kind, label:e.toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short",year:"numeric"})+" · "+kind}); };
  if(cfg.weekly!=null){ for(let i=0;i<28;i++){ const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+i); if(d.getDay()===cfg.weekly) add(d,"Weekly"); } }
  for(let m=0;m<3;m++){ const y=new Date(now.getFullYear(),now.getMonth()+m,1); add(lastWeekdayOfMonth(y.getFullYear(),y.getMonth(),cfg.monthly), "Monthly"); }
  /* a date that is both weekly and monthly is shown as Monthly */
  out.sort((a,b)=>a.iso<b.iso?-1:1);
  return out.slice(0, cfg.weekly!=null ? 6 : 3).map(e=>{ const isMonthly = [0,1,2].some(m=>{ const y=new Date(now.getFullYear(),now.getMonth()+m,1); return iso(prevTrading(lastWeekdayOfMonth(y.getFullYear(),y.getMonth(),cfg.monthly)))===e.iso; }); return isMonthly ? {...e, kind:"Monthly", label:e.label.replace(/Weekly$/,"Monthly")} : e; });
}
function strikes(idxKey, n=8){
  const step = IDX[idxKey].step, spot = ltp(idxKey), atm = Math.round(spot/step)*step;
  return Array.from({length:2*n+1},(_,i)=>atm+(i-n)*step).map(k=>({strike:k, atm:k===atm}));
}

/* ---------- demo helpers ---------- */
function forcePrice(key, price){ S.over[key] = price; save(); listeners.forEach(fn=>fn()); }
function clearForce(key){ delete S.over[key]; save(); }
function mkStock(sym){ return "STK:"+sym; }

window.TFDMarket = { start, ltp, change, spark, watch:k=>{ if(k) watch.add(k); }, unwatch:k=>watch.delete(k), onTick:fn=>listeners.push(fn),
  optKey, parseOpt, expiries, strikes, forcePrice, clearForce, mkStock, feedLabel:()=>M.provider==="api" ? (feedErr||"LIVE feed") : "SIMULATED (demo)",
  isSim:()=>M.provider!=="api", feedErr:()=>feedErr, lastOk:()=>lastOk, IDX, STK, ensureStock:(s)=>{ load_if(); return ensureStock(s); } };
function load_if(){ if(!S) load(); }
})();
