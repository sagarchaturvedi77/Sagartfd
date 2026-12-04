/* Research portal — select-and-send call builder, live prices, alerts, auto weekly report */
(function(){
const {T,$,$$,store,sess,staffGuard,staffLogin,isActiveOrder,orderCovers,callMessage,updateMessage,waFormat,BANNED,rid,f2,pnlPct,sgn,esc,timeIN,dateIN,downloadCSV} = TFDApp;
const M = TFDMarket, R = T.RESEARCH, IDX = M.IDX;
const getCalls = () => store.get("tfd_calls",[]), saveCalls = v => store.set("tfd_calls",v);
const getDels = () => store.get("tfd_deliveries",[]);
const getAlerts = () => store.get("tfd_alerts",[]), saveAlerts = v => store.set("tfd_alerts",v);
const tick05 = v => Math.round(v/0.05)*0.05;
const r2 = v => Math.round(v*100)/100;
const num = v => (v===""||v==null||isNaN(+v)) ? null : +v;
const fmt = v => v==null ? "—" : (+v).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const SEGN = {options:"Index options", intraday:"Intraday", swing:"Swing"};

/* ---------- login ---------- */
function enter(){
  const s = staffGuard("research"); if(!s) return;
  $("#login").style.display="none"; $("#portal").style.display="grid"; $("#who").textContent="Signed in as "+s.name;
  M.start(); initBuilder(); initWeek(); refreshAll();
  M.onTick(onTick);
}
$("#lf").addEventListener("submit",async e=>{ e.preventDefault(); if(await staffLogin("research",$("#lid").value,$("#lpw").value)) enter(); else $("#lerr").textContent="Incorrect ID or password."; });
$("#out").onclick=()=>{ sess.del("tfd_staff_research"); location.reload(); };
function gotoTab(t){ $$(".pside button[data-t]").forEach(x=>x.classList.toggle("on",x.dataset.t===t)); $$(".ptab").forEach(x=>x.classList.toggle("on",x.id==="t-"+t)); }
$$(".pside button[data-t]").forEach(b=>b.onclick=()=>gotoTab(b.dataset.t));

function recipients(seg){ return store.get("tfd_orders",[]).filter(o=>isActiveOrder(o)&&orderCovers(o,seg)); }
function toast(m){ const t=document.createElement("div"); t.className="toast"; t.textContent=m; document.body.appendChild(t); setTimeout(()=>t.remove(),3800); }

/* =====================================================================
   PUBLISH A CALL — state + builder
   ===================================================================== */
const B = { seg:"options", side:"BUY", idx:"NIFTY", exp:"", strike:null, opt:"CE", entry:"", sl:"", t1:"", t2:"", preset:1, validity:"", reasons:new Set(), note:"" };

function instKey(){
  if(B.seg==="options") return (B.exp && B.strike!=null) ? M.optKey(B.idx,B.exp,B.strike,B.opt) : null;
  const s = $("#stk").value.trim().toUpperCase(); return s ? "STK:"+s : null;
}
function symbolText(){
  if(B.seg==="options"){ if(!B.exp||B.strike==null) return ""; const d = new Date(B.exp+"T00:00:00"); return IDX[B.idx].short+" "+d.getDate()+" "+d.toLocaleString("en-IN",{month:"short"}).toUpperCase()+" "+B.strike+" "+B.opt; }
  return $("#stk").value.trim().toUpperCase();
}
function liveOf(key){ if(!key) return null; if(key.startsWith("STK:") && !M.ensureStock(key.slice(4))) return null; return M.ltp(key); }

function initBuilder(){
  /* option lists */
  $("#idxPick").innerHTML = T.INDICES.map((i,n)=>`<label><input type="radio" name="idx" value="${i.key}" ${n===0?"checked":""}><span><b>${i.name}</b><em data-spot="${i.key}">—</em></span></label>`).join("");
  $("#stklist").innerHTML = T.STOCKS.map(s=>`<option value="${s[0]}">`).join("");
  $("#why").innerHTML = (R.RATIONALE.common).map(t=>`<button type="button" data-r="${esc(t)}">${esc(t)}</button>`).join("");
  $("#segR").addEventListener("change",e=>{ if(e.target.name==="seg"){ B.seg=e.target.value; segChanged(); } });
  $("#idxPick").addEventListener("change",e=>{ B.idx=e.target.value; fillExpiry(); instrumentChanged(); });
  $("#expSel").onchange=()=>{ B.exp=$("#expSel").value; fillStrikes(); instrumentChanged(); };
  $("#strikeSel").onchange=()=>{ B.strike=+$("#strikeSel").value; instrumentChanged(); };
  document.querySelectorAll('input[name=opt]').forEach(r=>r.onchange=()=>{ B.opt=r.value; if(r.checked){ instrumentChanged(); } });
  document.querySelectorAll('input[name=side]').forEach(r=>r.onchange=()=>{ if(r.checked){ B.side=r.value; applyPreset(); draw(); } });
  $("#stk").addEventListener("input",()=>{ $("#stk").value=$("#stk").value.toUpperCase(); instrumentChanged(); });
  $("#useLive").onclick=()=>{ useLive(); };
  $("#en").oninput=()=>{ B.entry=$("#en").value; if(B.preset!=null) applyPreset(true); draw(); };
  ["sl","t1","t2"].forEach(k=>$("#"+k).oninput=()=>{ B[k]=$("#"+k).value; B.preset=null; markPreset(); draw(); });
  $("#val").onchange=()=>{ B.validity=$("#val").value; draw(); };
  $("#note").oninput=()=>{ B.note=$("#note").value; draw(); };
  $("#why").onclick=e=>{ const b=e.target.closest("button[data-r]"); if(!b) return; const t=b.dataset.r; B.reasons.has(t)?B.reasons.delete(t):B.reasons.add(t); b.classList.toggle("on"); draw(); };
  $("#decl").onchange=()=>{};
  $("#pub").onclick=publish;
  segChanged(true);
}
function segChanged(first){
  const opt = B.seg==="options";
  $("#optBlock").style.display = opt ? "" : "none"; $("#stkBlock").style.display = opt ? "none" : "";
  $("#presets").innerHTML = R.PRESETS[B.seg].map((p,i)=>`<button type="button" data-i="${i}" class="${i===1?"on":""}">${p.label} · SL ${p.sl}% · T1 ${p.t1}% · T2 ${p.t2}%</button>`).join("");
  $("#presets").onclick=e=>{ const b=e.target.closest("button"); if(!b) return; B.preset=+b.dataset.i; applyPreset(true); draw(); };
  B.preset = 1;
  $("#val").innerHTML = R.VALIDITY[B.seg].map(v=>`<option>${esc(v)}</option>`).join(""); B.validity = R.VALIDITY[B.seg][0];
  $("#sideNote").textContent = opt ? "Most options calls are BUY of a CE or PE. SELL (option writing) needs margin and has very high risk." : "";
  if(opt){ fillExpiry(); }
  B.entry=""; B.sl=""; B.t1=""; B.t2="";
  instrumentChanged();
}
function fillExpiry(){
  const ex = M.expiries(B.idx);
  $("#expSel").innerHTML = ex.map(e=>`<option value="${e.iso}">${e.label}</option>`).join(""); B.exp = ex[0] ? ex[0].iso : "";
  fillStrikes();
}
function fillStrikes(){
  const st = M.strikes(B.idx, 8); $("#strikeSel").innerHTML = st.map(s=>`<option value="${s.strike}" ${s.atm?"selected":""}>${s.strike}${s.atm?"  (ATM)":""}</option>`).join("");
  B.strike = (st.find(s=>s.atm)||st[0]).strike;
}
function instrumentChanged(){
  const key = instKey(); if(key) M.watch(key);
  const px = liveOf(key);
  if(px!=null){ B.entry = String(r2(tick05(px))); } else B.entry="";
  $("#en").value = B.entry;
  if(B.preset!=null) applyPreset(true); else { B.sl=B.t1=B.t2=""; $("#sl").value=$("#t1").value=$("#t2").value=""; }
  draw();
}
function useLive(){ const px=liveOf(instKey()); if(px==null){ toast("No live price available for this instrument — enter the entry manually."); return; } B.entry=String(r2(tick05(px))); $("#en").value=B.entry; if(B.preset!=null) applyPreset(true); draw(); }
function applyPreset(silent){
  if(B.preset==null) return markPreset();
  const e = num(B.entry); markPreset();
  if(!(e>0)){ B.sl=B.t1=B.t2=""; $("#sl").value=$("#t1").value=$("#t2").value=""; return; }
  const p = R.PRESETS[B.seg][B.preset], buy = B.side==="BUY", k = buy?1:-1;
  const lv = pc => r2(tick05(e*(1+k*pc/100)));
  B.sl = String(r2(tick05(e*(1-k*p.sl/100)))); B.t1 = String(lv(p.t1)); B.t2 = String(lv(p.t2));
  $("#sl").value=B.sl; $("#t1").value=B.t1; $("#t2").value=B.t2;
}
function markPreset(){ $$("#presets button").forEach(b=>b.classList.toggle("on", B.preset!=null && +b.dataset.i===B.preset)); }

function build(){
  const c = { segment:B.seg, side:B.side, symbol:symbolText(), instKey:instKey(), entry:num(B.entry), sl:num(B.sl), t1:num(B.t1), t2:num(B.t2), validity:B.validity,
    rationale:[...B.reasons].concat(B.note.trim()?[B.note.trim()]:[]).join(". ") };
  if(B.seg==="options"){ c.spot = r2(M.ltp(B.idx)); c.inst = {idx:B.idx, exp:B.exp, strike:B.strike, opt:B.opt}; }
  return c;
}
function check(c){
  const errs=[], warns=[];
  if(!c.symbol) errs.push(B.seg==="options" ? "Select index, expiry and strike." : "Choose or type the stock.");
  if(B.seg!=="options" && c.symbol && !M.STK[c.symbol]) warns.push("“"+c.symbol+"” has no live price here — make sure the symbol and levels are correct.");
  if([c.entry,c.sl,c.t1].some(x=>x==null||!(x>0))) errs.push("Entry, stop-loss and Target 1 are required.");
  else {
    const buy=c.side==="BUY";
    if(buy){ if(!(c.sl<c.entry)) errs.push("For BUY, stop-loss must be below entry."); if(!(c.t1>c.entry)) errs.push("For BUY, Target 1 must be above entry."); if(c.t2!=null && !(c.t2>c.t1)) errs.push("Target 2 must be above Target 1."); }
    else { if(!(c.sl>c.entry)) errs.push("For SELL, stop-loss must be above entry."); if(!(c.t1<c.entry)) errs.push("For SELL, Target 1 must be below entry."); if(c.t2!=null && !(c.t2<c.t1)) errs.push("Target 2 must be below Target 1."); }
    if(!errs.length){ const rr=Math.abs(c.t1-c.entry)/Math.abs(c.entry-c.sl); warns.push("Risk–reward to Target 1: "+rr.toFixed(2)+" : 1"+(rr<1?" — reward is smaller than risk, consider revising.":"")); }
  }
  if(c.rationale.length<8) errs.push("Select at least one reason (or add a short note).");
  if(BANNED.test(c.rationale+" "+c.symbol)) errs.push("Remove prohibited wording (guarantee / sure-shot / 100% / risk-free / assured / BTST …). SEBI rules do not allow it.");
  if(B.seg==="options" && c.side==="SELL") warns.push("Option SELL: unlimited-risk strategy — make sure margin and risk are clearly understood by your clients.");
  return {errs,warns};
}
function draw(){
  const c=build(), r=check(c);
  const rc = recipients(c.segment).length;
  $("#rcp").textContent = "Will be sent to "+rc+" active subscriber"+(rc===1?"":"s")+" whose plan includes "+SEGN[c.segment]+" (demo queue).";
  $("#chk").innerHTML = (r.errs.length?`<div class="lint">${r.errs.map(esc).join("<br>")}</div>`:`<div class="lint ok">All checks passed.</div>`)+(r.warns.length?`<div class="hint" style="margin-bottom:10px">ℹ ${r.warns.map(esc).join("<br>ℹ ")}</div>`:"");
  const ok = !r.errs.length;
  $("#prev").innerHTML = `<div class="sample-tag">Preview — what subscribers will receive</div>` + (ok ? `<div class="msg">${waFormat(callMessage(c))}<div class="t">now ✓✓</div></div>` : `<div class="msg" style="color:#889">Select the instrument and levels to see the message…</div>`);
  liveBox();
  return {c,r};
}
function liveBox(){
  const key = instKey(), px = liveOf(key);
  $("#ltpName").textContent = symbolText() || "Select an instrument";
  $("#ltpPx").textContent = px==null ? "—" : "₹ "+fmt(px);
  const chg = key && !key.startsWith("OPT:") ? M.change(key.startsWith("STK:")?key:key) : null;
  $("#ltpCh").innerHTML = chg==null ? "" : `<span class="${chg>=0?"up":"dn"}" style="font-weight:700">${chg>=0?"▲":"▼"} ${Math.abs(chg).toFixed(2)}%</span>`;
  $("#ltpTag").innerHTML = M.isSim() ? '<span class="simtag">SIMULATED PRICE</span>' : '<span class="livetag">● LIVE</span>';
  const e=num(B.entry); const sl=num(B.sl), t1=num(B.t1);
  $("#rr").textContent = (e&&sl&&t1&&px) ? "Live "+fmt(px)+" vs your entry "+fmt(e)+(Math.abs(px-e)/e>0.01?"  — price has moved >1% from your entry; tap “Use live price”.":"") : "";
}
function publish(){
  const {c,r}=draw(), e=$("#perr");
  if(r.errs.length){ e.textContent="Please fix the issues above."; return; }
  if(!$("#decl").checked){ e.textContent="Please confirm the declaration."; return; }
  e.textContent="";
  const live = build(); const s=staffGuard("research"), id=rid("CALL-"), at=new Date().toISOString();
  const call = { id, at, by:s.name, ...live, status:"open", outcome:"Open", hit1:false, slEff:live.sl, message:callMessage(live), updates:[] };
  const calls=getCalls(); calls.push(call); saveCalls(calls);
  const dels=getDels(); recipients(live.segment).forEach(o=>dels.push({id:rid("D-"),callId:id,orderId:o.id,name:o.name,last4:o.mobileLast4,kind:"call",status:"queued",at})); store.set("tfd_deliveries",dels);
  /* LIVE MODE: backend sends the approved WhatsApp template to each recipient and records delivery status */
  $("#decl").checked=false; B.reasons.clear(); $$("#why button").forEach(b=>b.classList.remove("on")); B.note=""; $("#note").value="";
  const n = recipients(live.segment).length;
  refreshAll(); toast("✓ Published to "+n+" subscriber(s). The call is locked."); gotoTab("open");
}

/* =====================================================================
   LIVE TICK — refresh prices, board, open cards, alerts
   ===================================================================== */
function onTick(){
  /* index chips + board */
  $$("[data-spot]").forEach(el=>{ const v=M.ltp(el.dataset.spot); el.textContent = v==null?"—":fmt(v); });
  boardTick(); liveBox(); openTick(); scan(); renderAlerts();
}
function boardTick(){
  if(!$("#mb2").dataset.ready){
    $("#mb2").innerHTML = T.INDICES.map(i=>`<div class="mcard"><span>${i.name}</span><b data-bp="${i.key}">—</b><small data-bc="${i.key}"></small><svg viewBox="0 0 200 36" preserveAspectRatio="none" data-bs="${i.key}"></svg></div>`).join(""); $("#mb2").dataset.ready=1; }
  T.INDICES.forEach(i=>{
    const v=M.ltp(i.key), ch=M.change(i.key), el=$('[data-bp="'+i.key+'"]'), c=$('[data-bc="'+i.key+'"]'), sv=$('[data-bs="'+i.key+'"]');
    if(!el) return;
    const prev = +el.dataset.v||0; el.textContent=fmt(v); if(prev && v!==prev){ el.classList.remove("flash-up","flash-dn"); void el.offsetWidth; el.classList.add(v>prev?"flash-up":"flash-dn"); } el.dataset.v=v;
    c.className = ch>=0?"up":"dn"; c.textContent=(ch>=0?"▲ ":"▼ ")+Math.abs(ch).toFixed(2)+"% today";
    const h=M.spark(i.key); if(h.length>2){ const mn=Math.min(...h), mx=Math.max(...h), rg=(mx-mn)||1; sv.innerHTML=`<polyline fill="none" stroke="${ch>=0?"#0E9F6E":"#D64545"}" stroke-width="2" points="${h.map((y,k)=>(k/(h.length-1)*200).toFixed(1)+","+(34-(y-mn)/rg*32).toFixed(1)).join(" ")}"/>`; }
  });
  $("#feedtag").innerHTML = M.isSim() ? '<span class="simtag">SIMULATED PRICES — demo only, not real market data</span>' : (M.feedErr() ? `<span class="simtag">${esc(M.feedErr())}</span>` : '<span class="livetag">● LIVE FEED</span>');
  $("#demoTools").style.display = M.isSim() ? "" : "none";
  /* live calls table */
  const cs = getCalls().filter(c=>c.status==="open");
  $("#liveCalls").innerHTML = cs.length ? `<table><thead><tr><th>Call</th><th>Entry</th><th>Live</th><th>P&amp;L</th><th>SL</th><th>T1</th><th>T2</th></tr></thead><tbody>${cs.map(c=>{ const px=liveOf(c.instKey), pl=px==null?null:pnlPct(c,px); return `<tr><td>${c.side} ${esc(c.symbol)} <span class="badge gray">${SEGN[c.segment]}</span></td><td>${fmt(c.entry)}</td><td><b>${fmt(px)}</b></td><td class="${pl==null?"":pl>=0?"pl-up":"pl-dn"}">${pl==null?"—":sgn(pl)}</td><td>${fmt(c.slEff!=null?c.slEff:c.sl)}</td><td>${fmt(c.t1)}${c.hit1?" ✓":""}</td><td>${c.t2?fmt(c.t2):"—"}</td></tr>`; }).join("")}</tbody></table>` : `<div class="hint" style="padding:12px">No open calls. Use “Publish a call”.</div>`;
}

/* ---------- alerts ---------- */
function reached(c, px, lvl, dir){ return dir==="up" ? px>=lvl : px<=lvl; }
function scan(){
  const al = getAlerts(), fresh = []; const now = new Date();
  getCalls().filter(c=>c.status==="open").forEach(c=>{
    const px = liveOf(c.instKey); if(px==null) return;
    const buy = c.side==="BUY", sl = c.slEff!=null ? c.slEff : c.sl, tDir = buy?"up":"down", sDir = buy?"down":"up";
    const need = (kind, level) => { if(al.some(a=>a.callId===c.id && a.kind===kind)) return; const a={id:rid("AL-"),callId:c.id,kind,level,price:px,at:now.toISOString(),handled:false}; al.push(a); fresh.push(a); };
    if(reached(c,px,sl,sDir)) need("sl", sl);
    else if(!c.hit1 && reached(c,px,c.t1,tDir)) need("t1", c.t1);
    else if(c.hit1 && c.t2 && reached(c,px,c.t2,tDir)) need("t2", c.t2);
    if(c.segment!=="swing" && /^Today/.test(c.validity) && new Date(c.at).toDateString()===now.toDateString()){
      const [h,m] = R.SQUAREOFF_TIME.split(":").map(Number), cut = h*60+m, nowM = now.getHours()*60+now.getMinutes(), made = new Date(c.at), madeM = made.getHours()*60+made.getMinutes();
      if(madeM < cut && nowM >= cut && nowM <= 16*60) need("sq", px);   // only in the window after square-off time, for calls made before it
    }
  });
  if(fresh.length){ saveAlerts(al); fresh.forEach(notify); }
}
const AL_TXT = { t1:"Target 1 reached", t2:"Target 2 reached", sl:"Stop-loss hit", sq:"Square-off time" };
function notify(a){
  const c = getCalls().find(x=>x.id===a.callId); if(!c) return;
  const msg = (a.kind==="sl"?"🛑 ":a.kind==="sq"?"⏰ ":"✅ ")+AL_TXT[a.kind]+" — "+c.side+" "+c.symbol;
  toast(msg); beep();
  try{ if(window.Notification && Notification.permission==="granted") new Notification("TFD Research Desk", {body: msg+" · Open the portal to send the update."}); }catch(e){}
}
function beep(){ if(!R.ALERT_SOUND) return; try{ const ctx=new (window.AudioContext||window.webkitAudioContext)(); [0,.2,.4].forEach((t,i)=>{ const o=ctx.createOscillator(), g=ctx.createGain(); o.frequency.value=[880,988,1175][i]; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(.12,ctx.currentTime+t); g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+t+.17); o.start(ctx.currentTime+t); o.stop(ctx.currentTime+t+.18); }); }catch(e){} }
function activeAlerts(){ const open = new Set(getCalls().filter(c=>c.status==="open").map(c=>c.id)); return getAlerts().filter(a=>!a.handled && open.has(a.callId)); }
function renderAlerts(){
  const as = activeAlerts(), box=$("#alerts");
  const sig = as.map(a=>a.id).join(","); if(box.dataset.sig!==sig){
    box.dataset.sig=sig;
    box.innerHTML = as.map(a=>{ const c=getCalls().find(x=>x.id===a.callId); const cls = a.kind==="sl"?"s":a.kind==="sq"?"q":"t";
      return `<div class="alertitem ${cls}"><span class="ico bell">${a.kind==="sl"?"🛑":a.kind==="sq"?"⏰":"🎯"}</span><div class="sp"><b>${AL_TXT[a.kind]} — ${c.side} ${esc(c.symbol)}</b><small>${a.kind==="sq"?"Intraday window is ending. Close the call or extend it.":"Level "+fmt(a.level)+" was crossed (price "+fmt(a.price)+"). Send the update to your subscribers."}</small></div>
      <button class="btn ${a.kind==="sl"?"btn-red":"btn-primary"} sm" data-al="${a.id}" data-act="send">${a.kind==="sq"?"Close call & notify":"Review & send update"}</button><button class="btn btn-ghost sm" data-al="${a.id}" data-act="ign">Ignore</button></div>`; }).join("");
  }
  const n=as.length, b=$("#acnt"); b.style.display=n?"":"none"; b.textContent=n;
  document.title = (n?"("+n+") ⚠ ":"")+"Research Portal | TFD Research Desk";
}
$("#alerts").addEventListener("click",e=>{
  const b=e.target.closest("button[data-al]"); if(!b) return; const al=getAlerts(), a=al.find(x=>x.id===b.dataset.al); if(!a) return;
  if(b.dataset.act==="ign"){ a.handled=true; saveAlerts(al); $("#alerts").dataset.sig=""; renderAlerts(); return; }
  const kind = a.kind==="t1"?"t1":a.kind==="t2"?"t2":a.kind==="sl"?"sl":"close";
  openUpdate(a.callId, kind, a.kind==="sq" ? a.price : a.level, a.id);
});
function handleAlerts(callId){ const al=getAlerts(); al.forEach(a=>{ if(a.callId===callId) a.handled=true; }); saveAlerts(al); $("#alerts").dataset.sig=""; }

$("#notifBtn").onclick=()=>{ if(!window.Notification){ $("#notifSt").textContent="Not supported in this browser."; return; } Notification.requestPermission().then(p=>{ $("#notifSt").textContent = p==="granted"?"✓ Enabled":"Blocked in browser settings."; }); };
if(window.Notification && Notification.permission==="granted") $("#notifSt").textContent="✓ Enabled";

/* demo tools */
$("#dtGo").onclick=()=>{ const c=getCalls().find(x=>x.id===$("#dtCall").value); if(!c) return; const to=$("#dtTo").value, buy=c.side==="BUY";
  let lvl = to==="sl" ? (c.slEff!=null?c.slEff:c.sl) : (to==="t2" && c.t2 ? c.t2 : c.t1); const beyond = to==="sl" ? (buy?-1:1) : (buy?1:-1);
  M.forcePrice(c.instKey, r2(Math.max(0.05, lvl + beyond*Math.max(0.05, Math.abs(lvl)*0.002)))); onTick(); toast("Price moved to "+to.toUpperCase()+" level (simulator)."); };
$("#dtRel").onclick=()=>{ getCalls().filter(c=>c.status==="open").forEach(c=>M.clearForce(c.instKey)); onTick(); toast("Simulator price released."); };

/* =====================================================================
   UPDATE MODAL
   ===================================================================== */
const NOTES = { t1:["Book partial profit and trail stop-loss to cost.","Book profit as per your plan.","Hold the rest with trailing stop-loss."], t2:["Book full profit.","Exit remaining position."], sl:["Exit if still holding.","Wait for the next call."], close:["Exit at market.","Square off before the close."] };
function openUpdate(callId, kind, price, alertId){
  const c = getCalls().find(x=>x.id===callId); if(!c) return;
  const px = liveOf(c.instKey);
  const st = { kind, price: price!=null ? price : (px!=null?px:c.entry), note:"", trail:false };
  const type = ()=> kind==="t1"||kind==="t2" ? "target" : kind==="sl" ? "sl" : kind==="trail" ? "trail" : "close";
  const label = ()=> kind==="t1" ? "Target 1" : kind==="t2" ? "Target 2" : "";
  const mk = ()=>{ const u={type:type(), label:label(), price:+st.price, note:st.note, at:new Date().toISOString()}; return u; };
  const title = {t1:"Target 1 reached",t2:"Target 2 reached",sl:"Stop-loss hit",close:"Close call",trail:"Trail stop-loss"}[kind];
  const draw2 = ()=>{
    const u = mk(), ok = u.price>0 && !BANNED.test(st.note), n = recipients(c.segment).length;
    $("#md").innerHTML = `<button class="x" id="mx">×</button><h3>${title} — ${c.side} ${esc(c.symbol)}</h3><p class="hint">Entry ${fmt(c.entry)} · SL ${fmt(c.slEff!=null?c.slEff:c.sl)} · T1 ${fmt(c.t1)}${c.t2?" · T2 "+fmt(c.t2):""} · Live ${fmt(liveOf(c.instKey))}</p>
     <div class="two" style="margin-top:12px"><div>
       <div class="fld"><label>${kind==="trail"?"New stop-loss (₹)":"Price (₹)"}</label><input type="number" step="0.05" id="mp" value="${st.price}"></div>
       <label style="font-size:13px;font-weight:600;color:var(--navy)">Note (tap to add)</label>
       <div class="chipbtns" id="mn" style="margin-top:6px">${(NOTES[kind]||["Trail stop-loss to cost."]).map(t=>`<button type="button" data-n="${esc(t)}" class="${st.note===t?"on":""}">${esc(t)}</button>`).join("")}</div>
       <div class="fld"><input type="text" id="mt" maxlength="120" placeholder="Custom note (optional)" value="${esc(st.note)}"></div>
       ${kind==="t1" && c.t2 ? `<div class="note info">Target 2 is still open — the call stays active until Target 2 or stop-loss. Consider sending a “trail stop-loss to cost” update next.</div>`:""}
       ${BANNED.test(st.note)?`<div class="lint">Remove prohibited wording.</div>`:""}
       <button class="btn ${kind==="sl"?"btn-red":"btn-primary"}" id="msend" ${ok?"":"disabled"}>Send to ${n} subscriber${n===1?"":"s"}</button> <button class="btn btn-ghost" id="mcancel">Cancel</button>
     </div><div><div class="phone light" style="width:270px;margin:0 auto"><div class="screen" style="height:360px"><div class="wa-top"><div class="wa-av">TFD</div><div><b>TFD Research Desk</b><small>Update preview</small></div></div><div class="chat"><div class="msg upd">${ok?waFormat(updateMessage(c,u)):"…"}</div></div></div></div></div></div>`;
    $("#mx").onclick=$("#mcancel").onclick=closeModal;
    $("#mp").oninput=()=>{ st.price=$("#mp").value; const p=$("#mp"); draw2(); const q=$("#mp"); q.focus(); q.setSelectionRange(q.value.length,q.value.length); };
    $("#mn").onclick=e=>{ const b=e.target.closest("button"); if(!b) return; st.note=b.dataset.n; draw2(); };
    $("#mt").oninput=()=>{ st.note=$("#mt").value; const q=$("#mt"); draw2(); const z=$("#mt"); z.focus(); z.setSelectionRange(z.value.length,z.value.length); };
    $("#msend").onclick=()=>{ sendUpdate(callId, mk()); closeModal(); };
  };
  $("#mb").classList.add("on"); draw2();
}
function closeModal(){ $("#mb").classList.remove("on"); }
$("#mb").addEventListener("click",e=>{ if(e.target.id==="mb") closeModal(); });

function sendUpdate(callId, u){
  const calls=getCalls(), c=calls.find(x=>x.id===callId); if(!c||c.status!=="open") return;
  u.message = updateMessage(c,u); c.updates.push(u);
  const done = (outcome)=>{ c.status="closed"; c.outcome=outcome; c.exit=u.price; c.closedAt=u.at; c.pnl=pnlPct(c,u.price); M.clearForce(c.instKey); };
  if(u.type==="target"){ if(u.label==="Target 1"){ c.hit1=true; if(!c.t2) done("Target 1 hit"); else c.outcome="Target 1 hit · running to Target 2"; } else done("Target 2 hit"); }
  else if(u.type==="sl") done(c.hit1 ? "Stop-loss hit after Target 1" : "Stop-loss hit");
  else if(u.type==="trail"){ c.slEff=u.price; c.outcome=(c.hit1?"Target 1 hit · ":"")+"stop-loss trailed to "+fmt(u.price); const al=getAlerts().filter(a=>!(a.callId===c.id&&a.kind==="sl")); saveAlerts(al); }
  else done("Closed manually");
  saveCalls(calls);
  const dels=getDels(); dels.filter(d=>d.callId===callId&&d.kind==="call").forEach(d=>dels.push({...d,id:rid("D-"),kind:"update",at:u.at})); store.set("tfd_deliveries",dels);
  if(u.type!=="trail") handleAlerts(callId); else { $("#alerts").dataset.sig=""; }
  /* LIVE MODE: backend sends the update template to the same recipients */
  refreshAll(); toast("✓ Update sent to "+dels.filter(d=>d.callId===callId&&d.kind==="update"&&d.at===u.at).length+" subscriber(s).");
}

/* =====================================================================
   OPEN CALLS TAB
   ===================================================================== */
function trackBg(c, pos){
  const sl=c.slEff!=null?c.slEff:c.sl, tmax=c.t2||c.t1, buy=c.side==="BUY", p=pos;
  const a=p(sl), e=p(c.entry), t=p(tmax), RED="#F7C6C0", GRN="#BFEBD8", G="#E8EDF4";
  const [lo,hi] = buy ? [a,t] : [t,a];
  return buy ? `linear-gradient(90deg,${G} 0 ${a}%,${RED} ${a}% ${e}%,${GRN} ${e}% ${t}%,${G} ${t}% 100%)` : `linear-gradient(90deg,${G} 0 ${t}%,${GRN} ${t}% ${e}%,${RED} ${e}% ${a}%,${G} ${a}% 100%)`;
}
function openCards(){
  const cs = getCalls().filter(c=>c.status==="open").slice().reverse();
  $("#t-open").innerHTML = `<h2 class="serif">Open calls &amp; updates</h2><div class="psub">Live price, distance to your levels, and one-tap updates. When a level is hit you also get an alert at the top of the screen.</div>` +
  (cs.length ? cs.map(c=>{
    const sl=c.slEff!=null?c.slEff:c.sl, lv=[sl,c.entry,c.t1,c.t2].filter(x=>x!=null), lo=Math.min(...lv), hi=Math.max(...lv), pad=(hi-lo)*0.12||1, L=lo-pad, H=hi+pad;
    const pos = v => Math.max(0,Math.min(100,(v-L)/(H-L)*100)), mk=(v,lab,top)=>`<i style="left:${pos(v)}%"></i><em class="${top?"top":""}" style="left:${pos(v)}%">${lab} ${fmt(v)}</em>`;
    return `<div class="ocall" id="oc-${c.id}" data-id="${c.id}" data-lo="${L}" data-hi="${H}">
     <div class="top"><div><h3>${c.side} ${esc(c.symbol)} <span class="badge gray">${SEGN[c.segment]}</span></h3><div class="hint">${timeIN(c.at)} · ${esc(c.outcome)} · valid ${esc(c.validity)}</div></div>
       <div style="text-align:right"><div class="live" data-lv>—</div><div class="pl" data-pl></div></div></div>
     <div class="track" style="background:${trackBg(c,pos)}">${mk(sl,"SL",0)}${mk(c.entry,"Entry",1)}${mk(c.t1,"T1",0)}${c.t2?mk(c.t2,"T2",1):""}<span class="now" data-now style="left:50%"></span></div>
     <div class="acts">
       <button class="btn btn-primary sm" data-oa="${c.id}|${c.hit1&&c.t2?"t2":"t1"}">✅ ${c.hit1&&c.t2?"Target 2 hit":"Target 1 hit"} — send update</button>
       <button class="btn btn-red sm" data-oa="${c.id}|sl">🛑 Stop-loss hit — send update</button>
       ${c.hit1?`<button class="btn btn-ghost sm" data-oa="${c.id}|trail">Trail stop-loss</button>`:""}
       <button class="btn btn-ghost sm" data-oa="${c.id}|close">Close call</button></div>
     <div class="hint" style="margin-top:8px">Subscribers on this call: ${store.get("tfd_deliveries",[]).filter(d=>d.callId===c.id&&d.kind==="call").length}${c.updates.length?" · Updates sent: "+c.updates.length:""}</div></div>`; }).join("")
  : `<div class="card"><div class="hint">No open calls. Publish a call first.</div></div>`);
  openTick();
}
function openTick(){
  $$("#t-open .ocall").forEach(card=>{
    const c = getCalls().find(x=>x.id===card.dataset.id); if(!c) return; const px=liveOf(c.instKey); if(px==null) return;
    const L=+card.dataset.lo, H=+card.dataset.hi, pos=Math.max(0,Math.min(100,(px-L)/(H-L)*100)), pl=pnlPct(c,px);
    $("[data-lv]",card).textContent="₹ "+fmt(px); $("[data-now]",card).style.left=pos+"%";
    const e=$("[data-pl]",card); e.textContent=sgn(pl)+" on entry"; e.className="pl "+(pl>=0?"up":"dn");
    const sl=c.slEff!=null?c.slEff:c.sl, buy=c.side==="BUY";
    card.classList.toggle("hit", (buy?px>=c.t1:px<=c.t1)); card.classList.toggle("slhit", (buy?px<=sl:px>=sl));
  });
}
$("#t-open").addEventListener("click",e=>{ const b=e.target.closest("button[data-oa]"); if(!b) return; const [id,kind]=b.dataset.oa.split("|"); const c=getCalls().find(x=>x.id===id); const lvl = kind==="t1"?c.t1:kind==="t2"?c.t2:kind==="sl"?(c.slEff!=null?c.slEff:c.sl):null;
  openUpdate(id, kind, kind==="trail" ? c.entry : lvl); });

/* =====================================================================
   HISTORY
   ===================================================================== */
function histTab(){
  const cs=getCalls(), done=cs.filter(c=>c.status==="closed"), wins=done.filter(c=>c.pnl>0).length, loss=done.filter(c=>c.pnl<=0).length;
  const avg = done.length ? done.reduce((a,c)=>a+c.pnl,0)/done.length : null;
  $("#t-hist").innerHTML = `<h2 class="serif">History &amp; audit log</h2><div class="psub">Every call is time-stamped and locked. Keep these records — SEBI requires research records to be maintained.</div>
   <div class="kpis"><div class="dcard"><span>Calls published</span><b>${cs.length}</b></div><div class="dcard"><span>Closed in profit</span><b>${wins}</b></div><div class="dcard"><span>Closed in loss</span><b>${loss}</b></div><div class="dcard"><span>Avg per closed call</span><b>${avg==null?"—":sgn(avg)}</b></div></div>
   <div class="note">These figures are <b>internal only</b>. Do not show or advertise them publicly until the data is independently verified as required by SEBI.</div>
   <div class="acts" style="margin-bottom:12px"><button class="btn btn-ghost sm" id="csvH">Download CSV</button></div>
   <div class="card tbl">${cs.length?`<table><thead><tr><th>Published</th><th>Segment</th><th>Call</th><th>Entry</th><th>SL</th><th>T1 / T2</th><th>Outcome</th><th>Exit</th><th>Result</th></tr></thead><tbody>${cs.slice().reverse().map(c=>`<tr><td>${timeIN(c.at)}</td><td>${SEGN[c.segment]}</td><td>${c.side} ${esc(c.symbol)}</td><td>${fmt(c.entry)}</td><td>${fmt(c.sl)}</td><td>${fmt(c.t1)}${c.t2?" / "+fmt(c.t2):""}</td><td>${esc(c.outcome)}</td><td>${c.exit!=null?fmt(c.exit):"—"}</td><td class="${c.pnl==null?"":c.pnl>=0?"pl-up":"pl-dn"}">${c.pnl==null?"—":sgn(c.pnl)}</td></tr>`).join("")}</tbody></table>`:`<div class="hint" style="padding:14px">No calls yet.</div>`}</div>`;
  const b=$("#csvH"); if(b) b.onclick=()=>downloadCSV("tfd-research-calls.csv",[["Published","Segment","Side","Instrument","Entry","SL","T1","T2","Outcome","Exit","Result %"]].concat(cs.map(c=>[c.at,c.segment,c.side,c.symbol,c.entry,c.sl,c.t1,c.t2||"",c.outcome,c.exit!=null?c.exit:"",c.pnl!=null?c.pnl.toFixed(2):""])));
}

/* =====================================================================
   WEEKLY REPORT (auto)
   ===================================================================== */
const EVENTS = ["RBI policy","US Fed meeting","Monthly expiry","Weekly expiry","Quarterly results","Inflation (CPI) data","GDP data","Budget / policy event","Global market cues","Crude oil move"];
const W = { events:new Set() };
function initWeek(){
  $("#evChips").innerHTML = EVENTS.map(e=>`<button type="button" data-e="${e}">${e}</button>`).join("");
  $("#evChips").onclick=e=>{ const b=e.target.closest("button"); if(!b) return; const t=b.dataset.e; W.events.has(t)?W.events.delete(t):W.events.add(t); b.classList.toggle("on"); weekDraw(); };
  $("#lvlGrid").innerHTML = ["NIFTY","BANKNIFTY"].map(k=>`<div style="margin-bottom:6px"><b style="font-size:13px">${IDX[k].name}</b><div class="lvls" style="margin-top:6px">${[["s1","Support 1"],["s2","Support 2"],["r1","Resistance 1"],["r2","Resistance 2"]].map(([f,l])=>`<div class="fld" style="margin-bottom:6px"><label>${l}</label><input type="number" step="1" data-lv="${k}.${f}"></div>`).join("")}</div></div>`).join("");
  $("#lvlGrid").addEventListener("input",weekDraw); $("#wkNote").oninput=weekDraw; $("#wkRange").onchange=weekDraw;
  $("#wkSuggest").onclick=()=>{ ["NIFTY","BANKNIFTY"].forEach(k=>{ const sp=M.ltp(k), st=IDX[k].step*2, f=(x)=>Math.round(x/st)*st; const v={s1:f(sp*0.99),s2:f(sp*0.98),r1:f(sp*1.01),r2:f(sp*1.02)}; Object.entries(v).forEach(([a,b])=>$('[data-lv="'+k+'.'+a+'"]').value=b); }); weekDraw(); };
  $("#wkb").onclick=sendWeekly;
  weekDraw();
}
function weekRange(){
  const v=$("#wkRange").value, now=new Date(), d=new Date(now.getFullYear(),now.getMonth(),now.getDate()); const dow=(d.getDay()+6)%7;   // Mon=0
  let from, to=new Date(now);
  if(v==="week"){ from=new Date(d); from.setDate(d.getDate()-dow); }
  else if(v==="last"){ from=new Date(d); from.setDate(d.getDate()-dow-7); to=new Date(from); to.setDate(from.getDate()+4); to.setHours(23,59,59,999); }
  else { from=new Date(d); from.setDate(d.getDate()-6); }
  return {from,to};
}
function weekData(){
  const {from,to} = weekRange();
  const calls = getCalls().filter(c=>{ const t=new Date(c.at); return t>=from && t<=to; }).sort((a,b)=>new Date(a.at)-new Date(b.at));
  const rows = calls.map(c=>{
    if(c.status==="closed") return {c, kind: /Stop/.test(c.outcome)?"sl":/Target/.test(c.outcome)?"tg":"mn", pl:c.pnl, txt:c.outcome};
    const px=liveOf(c.instKey); return {c, kind:"op", pl: px==null?null:pnlPct(c,px), txt: c.hit1?"Target 1 hit · still open":"Open"};
  });
  const closed = rows.filter(r=>r.kind!=="op");
  return { from, to, rows, closed, tg:rows.filter(r=>r.kind==="tg").length, sl:rows.filter(r=>r.kind==="sl").length, mn:rows.filter(r=>r.kind==="mn").length, op:rows.filter(r=>r.kind==="op").length,
    avg: closed.length ? closed.reduce((a,r)=>a+r.pl,0)/closed.length : null };
}
function lvlText(k){ const g=f=>num($('[data-lv="'+k+'.'+f+'"]').value); const s=[g("s1"),g("s2")].filter(x=>x!=null), r=[g("r1"),g("r2")].filter(x=>x!=null); const parts=[]; if(s.length) parts.push("support "+s.map(x=>x.toLocaleString("en-IN")).join(" / ")); if(r.length) parts.push("resistance "+r.map(x=>x.toLocaleString("en-IN")).join(" / ")); return parts.length ? IDX[k].name+": "+parts.join(" · ") : ""; }
function weekMessage(d){
  const dr = d.from.toLocaleDateString("en-IN",{day:"numeric",month:"short"})+" – "+d.to.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"});
  const L = ["*WEEKLY REPORT · "+dr+"*","","*Research calls this period (all calls — wins and losses)*"];
  if(!d.rows.length) L.push("No calls were published in this period.");
  d.rows.forEach(r=>{ const ic = r.kind==="tg"?"✅":r.kind==="sl"?"🛑":r.kind==="mn"?"➖":"⏳"; L.push(ic+" "+r.c.side+" "+r.c.symbol+" — "+r.txt+(r.pl==null?"":" · "+sgn(r.pl)+(r.kind==="op"?" (live)":""))); });
  if(d.rows.length){ L.push("", "*Summary:* "+d.rows.length+" calls · "+d.tg+" target · "+d.sl+" stop-loss"+(d.mn?" · "+d.mn+" closed manually":"")+" · "+d.op+" open");
    if(d.avg!=null) L.push("Average on closed calls: "+sgn(d.avg)+" (on entry price, before brokerage, taxes and slippage — not your actual result)."); }
  const lv = ["NIFTY","BANKNIFTY"].map(lvlText).filter(Boolean), ev=[...W.events], note=$("#wkNote").value.trim();
  if(lv.length||ev.length||note){ L.push("", "*Next week view*"); lv.forEach(x=>L.push(x)); if(ev.length) L.push("Events to watch: "+ev.join(", ")+"."); if(note) L.push(note); }
  L.push("", "_"+R.FULL_DISCLAIMER+"_", "SEBI RA Reg. No.: "+T.RA_REG_NO);
  return L.join("\n");
}
function weekDraw(){
  const d = weekData(), msg = weekMessage(d);
  $("#wkPeriod").textContent = d.from.toLocaleDateString("en-IN",{day:"numeric",month:"short"})+" → "+d.to.toLocaleDateString("en-IN",{day:"numeric",month:"short"});
  $("#wkStats").innerHTML = [["Calls",d.rows.length],["Target hit",d.tg],["Stop-loss hit",d.sl],["Open",d.op],["Avg / closed call",d.avg==null?"—":sgn(d.avg)]].map(([a,b])=>`<div class="dcard"><span>${a}</span><b>${b}</b></div>`).join("");
  $("#wkTable").innerHTML = d.rows.length ? `<table><thead><tr><th>Call</th><th>Segment</th><th>Entry</th><th>Outcome</th><th>Result</th></tr></thead><tbody>${d.rows.map(r=>`<tr><td>${r.c.side} ${esc(r.c.symbol)}</td><td>${SEGN[r.c.segment]}</td><td>${fmt(r.c.entry)}</td><td>${esc(r.txt)}</td><td class="${r.pl==null?"":r.pl>=0?"pl-up":"pl-dn"}">${r.pl==null?"—":sgn(r.pl)}${r.kind==="op"?" (live)":""}</td></tr>`).join("")}</tbody></table>` : `<div class="hint" style="padding:10px 0">No calls in this period yet — the report fills itself as you publish and close calls.</div>`;
  $("#wkPrev").innerHTML = `<div class="sample-tag">Auto-generated preview</div><div class="msg">${waFormat(msg)}<div class="t">now ✓✓</div></div>`;
  const bad = BANNED.test($("#wkNote").value); $("#wkl").innerHTML = bad?`<div class="lint">Remove prohibited wording from the note.</div>`:"";
  const rc = recipientsWeekly().length; $("#wkr").textContent = "Will go to "+rc+" subscriber(s) (Swing, Index Options and Combo plans). Demo queue.";
  return {d,msg,bad};
}
function recipientsWeekly(){ const seen=new Set(); return ["swing","options"].flatMap(s=>recipients(s)).filter(o=>!seen.has(o.id)&&seen.add(o.id)); }
function sendWeekly(){
  const {d,msg,bad}=weekDraw(); if(bad) return;
  if(!d.rows.length){ $("#wke").textContent="No calls in this period — nothing to report yet."; return; } $("#wke").textContent="";
  const at=new Date().toISOString(), id=rid("WK-"), rec=recipientsWeekly(), dels=getDels();
  rec.forEach(o=>dels.push({id:rid("D-"),callId:id,orderId:o.id,name:o.name,last4:o.mobileLast4,kind:"weekly",status:"queued",at})); store.set("tfd_deliveries",dels);
  const wk=store.get("tfd_weekly",[]); wk.push({id,at,message:msg,recipients:rec.length}); store.set("tfd_weekly",wk);
  $("#wkNote").value=""; W.events.clear(); $$("#evChips button").forEach(b=>b.classList.remove("on")); $$("#lvlGrid input").forEach(i=>i.value=""); weekDraw();
  toast("✓ Weekly report queued for "+rec.length+" subscriber(s).");
}

/* =====================================================================
   REFRESH
   ===================================================================== */
function refreshAll(){
  openCards(); histTab(); boardTick(); draw(); renderAlerts(); scan();
  const oc = getCalls().filter(c=>c.status==="open"); $("#dtCall").innerHTML = oc.map(c=>`<option value="${c.id}">${c.side} ${esc(c.symbol)}</option>`).join("") || "<option value=''>No open calls</option>";
  weekDraw();
}
window.__research = { B, scan, getAlerts };   /* handy for testing */
enter();
})();
