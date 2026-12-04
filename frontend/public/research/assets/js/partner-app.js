/* Partner portal — overview, leads, team, performance, calculator, statement, contests, kit, profile */
(function(){
const A = TFDApp;
const {T,$,$$,inr,store,sess,sha,planPrice,V,esc,dateIN,timeIN,downloadCSV,copyText,collectedNet:coll,ordersOfPartner,refCodes,teamOf,getContests,contestState,contestScore,leaderboard,CONTEST_METRICS,rid} = A;
const SH = T.PARTNER_SHARE, PC = T.PARTNER;
const S0 = sess.get("tfd_partner_session",null);
let P = S0 && store.get("tfd_partners",[]).find(x=>x.id===S0.id);
if(!P || P.status==="suspended" || P.status!=="active"){ sess.del("tfd_partner_session"); location.replace("partner-login.html"); return; }

if(A.IS_DEMO && !document.getElementById("demoBar")){ const b=document.createElement("div"); b.id="demoBar"; b.style.cssText="background:#0A1B33;color:#FFD27A;text-align:center;font:600 13px Inter,sans-serif;padding:8px 12px;position:sticky;top:0;z-index:50"; b.textContent="DEMO ACCOUNT — sample data only. Nothing here is real money or a real client."; document.body.prepend(b); }
const base = location.href.replace(/[^/]*$/,"");
const linkOf = code => base+"index.html?ref="+code;
const myOrders = () => ordersOfPartner(P);
const myTeam = () => teamOf(P);
const allLeads = () => store.get("tfd_leads",[]);
const myLeads = () => allLeads().filter(l=>l.partnerCode===P.code);
const myPayouts = () => store.get("tfd_payouts",[]).filter(x=>x.code===P.code);
const first = n => String(n||"").trim().split(/\s+/)[0];
const initials = n => String(n||"?").trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase();
const maskName = n => { const p=String(n||"").trim().split(/\s+/); return p[0]+(p[1]?" "+p[1][0]+".":""); };
const ownerName = code => code===P.code ? "You (direct)" : ((myTeam().find(m=>m.code===code)||{}).name || code);
const monthKey = d => { d=new Date(d); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"); };
const toast = m => { const t=document.createElement("div"); t.className="toast"; t.textContent=m; document.body.appendChild(t); setTimeout(()=>t.remove(),3200); };
const head = (h,p) => `<h2 class="serif">${h}</h2><div class="psub">${p}</div>`;
const empty = m => `<div class="hint" style="padding:14px">${m}</div>`;
const planLabel = o => o.planName+" · "+(o.payMode==="daily"?"Daily AutoPay":T.BILLING[o.months].label+(o.payMode==="inst"?" · 2 instalments":""));
const waLink = (num, text) => "https://wa.me/"+(num?"91"+num:"")+"?text="+encodeURIComponent(text);

/* ---------- KYC reminder (admin-created partners) ---------- */
function kycBanner(){
  const pend = (T.BACKEND_AUTH && !A.IS_DEMO) ? P.kycPending : false; let b=document.getElementById("kycBar");
  if(!pend){ b&&b.remove(); return; }
  if(!b){ b=document.createElement("div"); b.id="kycBar"; b.className="note"; b.style.cssText="margin:0 0 14px;text-align:left"; const t=document.getElementById("t-ov"); t&&t.parentNode.insertBefore(b,t); }
  b.innerHTML='<b>Complete your KYC to start receiving commission.</b> Add your PAN, Aadhaar, bank details and sign the Partner Agreement. <a class="btn btn-primary sm" style="margin-left:8px" href="partner-kyc.html">Complete KYC</a>';
}

/* ---------- header / sidebar ---------- */
function chrome(){
  $("#tName").textContent = P.name; $("#tId").textContent = P.id+" · "+P.code;
  const n = myOrders().filter(o=>!o.cancelled).length, L = PC.LEVELS; let li=0; L.forEach((l,i)=>{ if(n>=l.min) li=i; });
  $("#lvlName").textContent = L[li].name;
  const nx = L[li+1]; $("#lvlNext").textContent = nx ? (nx.min-n)+" more client"+(nx.min-n===1?"":"s")+" to "+nx.name : "Top level reached 🎉";
  $("#lvlBar").style.width = nx ? Math.min(100,(n-L[li].min)/(nx.min-L[li].min)*100)+"%" : "100%";
  const due = myLeads().filter(l=>l.follow && l.follow<=new Date().toISOString().slice(0,10) && !["Converted","Not interested"].includes(l.status)).length;
  const cl=$("#cLeads"); cl.style.display=due?"":"none"; cl.textContent=due;
  const live = getContests().filter(c=>contestState(c)==="live").length, cc=$("#cCon"); cc.style.display=live?"":"none"; cc.textContent=live;
}
$$(".pside button[data-t]").forEach(b=>b.onclick=()=>gotoTab(b.dataset.t));
function gotoTab(t){ $$(".pside button[data-t]").forEach(x=>x.classList.toggle("on",x.dataset.t===t)); $$(".ptab").forEach(x=>x.classList.toggle("on",x.id==="t-"+t)); window.scrollTo({top:0}); }
$("#logout").onclick=()=>{ if(A.IS_DEMO){ try{ Object.keys(sessionStorage).filter(k=>k.startsWith("demo:")).forEach(k=>sessionStorage.removeItem(k)); sessionStorage.removeItem("tfd_demo_partner"); }catch(e){} } sess.del("tfd_partner_session"); location.href="partner-login.html"; };
function printTab(id){ const el=$("#"+id); el.classList.add("print-this"); window.print(); setTimeout(()=>el.classList.remove("print-this"),500); }

/* ---------- calculations ---------- */
function stats(code, from, to){
  const os = myOrders().filter(o=>o.ref===code && (!from||new Date(o.at)>=from) && (!to||new Date(o.at)<=to));
  const live = os.filter(o=>!o.cancelled);
  const sales = live.reduce((a,o)=>a+coll(o),0);
  return { orders:live, clients:live.length, sales, comm:sales*SH, last: live.length ? live.map(o=>o.at).sort().pop() : null };
}
function totals(){
  const os = myOrders().filter(o=>!o.cancelled), sales = os.reduce((a,o)=>a+coll(o),0), comm = sales*SH, paid = myPayouts().reduce((a,x)=>a+x.amount,0);
  const upc = os.reduce((a,o)=>a+(o.scheduledNet||0),0)*SH, mk = monthKey(new Date());
  const mo = os.filter(o=>monthKey(o.at)===mk), moSales = mo.reduce((a,o)=>a+coll(o),0);
  return { clients:os.length, sales, comm, paid, pending:Math.max(0,comm-paid), upc, moClients:mo.length, moComm:moSales*SH };
}
function syncLeads(){   /* a lead becomes "Converted" automatically when an order with the same mobile (last 4 digits) arrives via the same link */
  const ls = allLeads(); let ch=false; const os = myOrders();
  ls.forEach(l=>{ if(l.partnerCode!==P.code || l.status==="Converted") return; const o = os.find(x=>x.ref===l.ownerCode && x.mobileLast4===l.mobile.slice(-4)); if(o){ l.status="Converted"; l.orderId=o.id; ch=true; } });
  /* people who started checkout through my / my team's link but did not pay become leads automatically */
  const codes = refCodes(P), ab = store.get("tfd_abandoned",[]);
  ab.forEach(a=>{ if(!a.ref || !codes.includes(a.ref)) return; if(ls.some(l=>l.partnerCode===P.code && l.mobile===a.mobile)) return;
    if(os.some(o=>o.ref===a.ref && o.mobileLast4===a.mobile.slice(-4))) return;
    ls.push({id:rid("L-"),partnerCode:P.code,ownerCode:a.ref,name:a.name,mobile:a.mobile,city:a.city||"",plan:a.planName||"",source:"Checkout drop-off",status:"Left checkout",follow:new Date().toISOString().slice(0,10),notes:"Left checkout — "+a.step+(a.planName?" ("+a.planName+")":""),at:a.updated||a.at}); ch=true; });
  if(ch) store.set("tfd_leads",ls);
}
const TODAY = () => new Date().toISOString().slice(0,10);

/* =========================== OVERVIEW =========================== */
function barSVG(vals, labels){
  const W=520,H=200,pad=20,max=Math.max(...vals,1), bw=(W-2*pad)/vals.length;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly commission">`+vals.map((v,i)=>{ const h=(H-60)*v/max, x=pad+i*bw+bw*.16;
    return `<rect x="${x}" y="${H-26-h}" width="${bw*.68}" height="${Math.max(h,2)}" rx="7" fill="${i===vals.length-1?"#0E9F6E":"#9BDCC3"}"/><text x="${x+bw*.34}" y="${H-9}" text-anchor="middle" font-size="12" fill="#5B6B84">${labels[i]}</text><text x="${x+bw*.34}" y="${H-31-h}" text-anchor="middle" font-size="11" font-weight="700" fill="#0A1B33">${v?inr(v):""}</text>`; }).join("")+`</svg>`;
}
function ov(){
  syncLeads(); kycBanner();
  const t = totals(), ls = myLeads(), os = myOrders().filter(o=>!o.cancelled), tm = myTeam();
  const months = Array.from({length:6},(_,i)=>{ const d=new Date(); d.setDate(1); d.setMonth(d.getMonth()-(5-i)); return d; });
  const vals = months.map(d=>os.filter(o=>monthKey(o.at)===monthKey(d)).reduce((a,o)=>a+coll(o),0)*SH), labs = months.map(d=>d.toLocaleString("en-IN",{month:"short"}));
  const stat = PC.LEAD_STATUS, cnt = Object.fromEntries(stat.map(s=>[s,ls.filter(l=>l.status===s).length])), mx = Math.max(1,...Object.values(cnt));
  const due = ls.filter(l=>l.follow && l.follow<=TODAY() && !["Converted","Not interested"].includes(l.status)).sort((a,b)=>a.follow<b.follow?-1:1);
  const conv = ls.length ? Math.round(cnt["Converted"]/ls.length*100) : 0;
  const top = tm.map(m=>({m, s:stats(m.code)})).sort((a,b)=>b.s.sales-a.s.sales).slice(0,3);
  const live = getContests().filter(c=>contestState(c)==="live")[0];
  $("#t-ov").innerHTML = `<h2 class="serif">Namaste, ${esc(first(P.name))} 👋</h2><div class="psub">Partner ID ${P.id} · Active since ${dateIN(P.createdAt)}</div>${cnt["Left checkout"]?`<div style="margin:12px 0;background:#FFF7E6;border:1px solid #F5C969;border-radius:12px;padding:12px 14px;font-size:14px"><b>${cnt["Left checkout"]} left checkout without paying.</b> Call or WhatsApp them today. <a href="#" data-goto="leads" style="color:#0B7D56;font-weight:600">Open leads →</a></div>`:""}
  <div class="kpis"><div class="dcard"><span>Clients (active)</span><b>${t.clients}</b><span>${t.moClients} this month</span></div>
   <div class="dcard"><span>Sales collected (ex-GST)</span><b>${inr(t.sales)}</b></div>
   <div class="dcard"><span>Commission earned (${SH*100}%)</span><b style="color:var(--green-d)">${inr(t.comm)}</b><span>${inr(t.moComm)} this month</span></div>
   <div class="dcard"><span>Pending payout</span><b>${inr(t.pending)}</b><span>${t.paid?"Paid so far "+inr(t.paid):"Paid monthly to your bank"}</span></div></div>
  ${t.upc>0?`<div class="note ok">Plus <b>${inr(t.upc)}</b> commission will accrue as your clients' AutoPay instalments are collected.</div>`:""}
  <div class="card"><h3>Your referral link</h3><div class="mlink"><input id="myLink" readonly value="${linkOf(P.code)}"><button class="btn btn-primary sm" data-copy="myLink">Copy</button><a class="btn btn-ghost sm" target="_blank" rel="noopener" href="${waLink("","Get stock market research calls on WhatsApp from TFD Research Desk: "+linkOf(P.code))}">WhatsApp</a></div>
   <div class="hint" style="margin-top:6px">Partner code <b>${P.code}</b> · Clients can also type this code at checkout. Your team members each have their own link (My team).</div>
   <div class="acts" style="margin-top:12px"><button class="btn btn-dark sm" data-go="leads">+ Add a lead</button><button class="btn btn-ghost sm" data-go="team">+ Add team member</button><button class="btn btn-ghost sm" data-go="calc">Commission calculator</button><button class="btn btn-ghost sm" id="dlAll">⬇ Download clients CSV</button></div></div>
  ${live?contestMini(live):""}
  <div class="charts"><div class="card chart"><h3>Commission — last 6 months</h3>${barSVG(vals,labs)}<div class="hint">Based on collected net fee × ${SH*100}%, shown in the month the client joined.</div></div>
   <div class="card funnel"><h3>Lead funnel ${ls.length?`<span class="badge">${conv}% converted</span>`:""}</h3>${ls.length?stat.map(s=>`<div class="fr"><span>${s}</span><div><i style="width:${Math.max(8,cnt[s]/mx*100)}%">${cnt[s]}</i></div></div>`).join(""):empty("No leads yet. Add your first lead to start tracking.")}</div></div>
  <div class="two"><div class="card"><h3>Follow-ups due ${due.length?`<span class="badge warn">${due.length}</span>`:""}</h3>${due.length?`<div class="tbl"><table><tbody>${due.slice(0,6).map(l=>`<tr><td><b>${esc(l.name)}</b><div class="hint">${esc(l.status)} · due ${dateIN(l.follow)}</div></td><td><a class="btn btn-ghost sm" target="_blank" rel="noopener" data-wa="${l.id}" href="${leadWA(l)}">WhatsApp</a></td></tr>`).join("")}</tbody></table></div>`:empty("Nothing due today. 🎉")}</div>
   <div class="card"><h3>Top team members</h3>${top.length?`<div class="tbl"><table><tbody>${top.map(({m,s})=>`<tr><td><b>${esc(m.name)}</b><div class="hint">${s.clients} client${s.clients===1?"":"s"}</div></td><td style="text-align:right"><b>${inr(s.comm)}</b><div class="hint">commission generated</div></td></tr>`).join("")}</tbody></table></div>`:empty("Build your team to see rankings here.")}</div></div>`;
  $("#dlAll").onclick = dlClients;
  if(T.BACKEND_AUTH && !A.IS_DEMO) liveCard();
}

/* LIVE data from the server (commission ledger, payouts, masked client list, contests) when the backend is on */
async function liveCard(){
  const tk=(S0||{}).token, g=p=>T.apiX("/api/research/ops"+p,{method:"GET",token:tk});
  const [s,l,c]=await Promise.all([g("/partner/summary"),g("/partner/leads"),g("/partner/contests")]);
  const root=$("#t-ov"); if(!root || !s.ok) return;
  const k=root.querySelector(".kpis"); if(k) k.remove();            /* the demo tiles read this browser's storage, not the server */
  const d=x=>x?new Date(x).toLocaleDateString("en-IN",{day:"numeric",month:"short"}):"-";
  const ents=s.data.entries.slice(0,8), leads=l.ok?l.data.slice(0,10):[], cts=c.ok?c.data:[];
  const html=`<div id="liveCard"><div class="kpis"><div class="dcard"><span>Commission earned (${Math.round(s.data.share*100)}%)</span><b style="color:var(--green-d)">${inr(s.data.earned)}</b></div>
   <div class="dcard"><span>Paid to your bank</span><b>${inr(s.data.paid)}</b></div><div class="dcard"><span>Pending payout</span><b>${inr(s.data.balance)}</b><span>Paid monthly to your verified bank account</span></div>
   <div class="dcard"><span>Clients &amp; leads</span><b>${l.ok?l.data.length:0}</b></div></div>
   <div class="two"><div class="card"><h3>Recent commission</h3>${ents.length?`<div class="tbl"><table><tbody>${ents.map(e=>`<tr><td>${d(e.at)}</td><td>${esc(e.kind)}${e.net<0?" (reversed)":""}</td><td style="text-align:right;color:${e.amount<0?"#b42318":"inherit"}">${inr(e.amount)}</td></tr>`).join("")}</tbody></table></div>`:empty("Commission appears here after your clients pay.")}</div>
   <div class="card"><h3>Your clients &amp; leads</h3>${leads.length?`<div class="tbl"><table><tbody>${leads.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.plan||"-")}</td><td><span class="badge">${esc(x.status)}</span></td><td>${d(x.at)}</td></tr>`).join("")}</tbody></table></div>`:empty("Clients who join through your link or code will show here (names are masked).")}</div></div>
   ${cts.map(x=>`<div class="card"><h3>${esc(x.title)} <span class="hint">${esc(x.start)} → ${esc(x.end)}</span></h3><p class="hint">Reward: ${esc(x.reward||"-")} · Your rank: <b>${x.my_rank||"-"}</b> (${x.my_score})</p>${x.top.length?`<div class="tbl"><table><tbody>${x.top.map(r=>`<tr><td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.score}</td></tr>`).join("")}</tbody></table></div>`:""}</div>`).join("")}</div>`;
  const old=$("#liveCard"); if(old) old.remove();
  const h=root.querySelector(".psub"); (h||root).insertAdjacentHTML(h?"afterend":"afterbegin", html);
}
function contestMini(c){
  const sc = contestScore(c,P), tgt = (c.tiers||[]).map(x=>x.target).sort((a,b)=>a-b).find(x=>x>sc) || (c.tiers||[]).slice(-1)[0]?.target || 1;
  return `<div class="contest"><span class="trophy">🏆</span><h3>${esc(c.name)}</h3><p>${esc(c.desc||"")}</p><div class="tier">Your progress: <b>${fmtMetric(c,sc)}</b> · next target ${fmtMetric(c,tgt)}<div class="pbar"><i style="width:${Math.min(100,sc/tgt*100)}%"></i></div></div><div class="acts"><button class="btn btn-ghost sm" data-go="contest" style="margin-top:10px">View contest →</button></div></div>`;
}
const fmtMetric = (c,v) => c.metric==="sales" ? inr(v) : v+(c.metric==="combo"?" Combo":" client"+(v===1?"":"s"));

/* =========================== LEADS =========================== */
function leadWA(l){
  const link = linkOf(l.ownerCode||P.code);
  if(l.status==="Left checkout") return waLink(l.mobile,"Hi "+first(l.name)+", this is "+first(P.name)+". I saw you were looking at TFD Research Desk"+(l.plan?" ("+l.plan+")":"")+" but could not finish. Do you have any question I can help with? You can complete it here: "+link);
  return waLink(l.mobile, "Hi "+first(l.name)+", this is "+first(P.name)+". Sharing TFD Research Desk — they send stock market research calls (entry, target, stop-loss) directly on WhatsApp. Plans start at ₹5,999/month. No guaranteed returns; market risk applies. Details: "+link);
}
let LF = {status:"", owner:"", q:""};
function leads(){
  syncLeads();
  const tm = myTeam(), ls = myLeads().slice().reverse().filter(l=>(!LF.status||l.status===LF.status)&&(!LF.owner||l.ownerCode===LF.owner)&&(!LF.q||(l.name+l.mobile+l.city).toLowerCase().includes(LF.q.toLowerCase())));
  const owners = [[P.code,"You"]].concat(tm.map(m=>[m.code,m.name]));
  const lc = myLeads().filter(l=>l.status==="Left checkout").length;
  $("#t-leads").innerHTML = head("Leads","Keep track of everyone you speak to. A lead turns to “Converted” automatically when they buy through your link.")+(lc?`<div style="margin-bottom:14px;background:#FFF7E6;border:1px solid #F5C969;border-radius:12px;padding:12px 14px;font-size:14px"><b>${lc} ${lc>1?"people":"person"} started subscribing through your link but did not finish.</b> They are in your list as “Left checkout”. Message them now — they are warm. <button class="btn btn-primary sm" id="gotoLC" style="margin-left:8px">Show them</button></div>`:"")+`
  <div class="card"><h3>Add a lead</h3><form id="lf" novalidate>
    <div class="grid3"><div class="fld"><label>Name</label><input type="text" id="ln" maxlength="60"></div><div class="fld"><label>Mobile</label><input type="tel" id="lm" maxlength="10" inputmode="numeric"></div><div class="fld"><label>City</label><input type="text" id="lc" maxlength="40"></div></div>
    <div class="grid3"><div class="fld"><label>Interested in</label><select id="lp"><option value="">Not sure</option>${T.PLANS.map(p=>`<option>${p.name}</option>`).join("")}</select></div><div class="fld"><label>Source</label><select id="ls">${["WhatsApp","Phone call","Friend / family","Social media","Existing client","Other"].map(x=>`<option>${x}</option>`).join("")}</select></div><div class="fld"><label>Assign to</label><select id="lo">${owners.map(([c,n])=>`<option value="${c}">${esc(n)}</option>`).join("")}</select></div></div>
    <div class="grid2"><div class="fld"><label>Follow-up date</label><input type="date" id="lfd" min="${TODAY()}"></div><div class="fld"><label>Notes</label><input type="text" id="lnote" maxlength="120"></div></div>
    <label class="chk"><input type="checkbox" id="lcon"><span>This person has agreed to be contacted about TFD Research Desk. I will not promise any returns or give any calls myself.</span></label>
    <div class="ferr" id="le" style="margin-bottom:8px"></div><button class="btn btn-primary sm" type="submit">Add lead</button></form></div>
  <div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;align-items:center"><h3 style="margin:0;flex:1">All leads (${myLeads().length})</h3>
    <select id="fS"><option value="">All status</option>${PC.LEAD_STATUS.map(s=>`<option ${LF.status===s?"selected":""}>${s}</option>`).join("")}</select>
    <select id="fO"><option value="">All owners</option>${owners.map(([c,n])=>`<option value="${c}" ${LF.owner===c?"selected":""}>${esc(n)}</option>`).join("")}</select>
    <input type="search" id="fQ" placeholder="Search" value="${esc(LF.q)}" style="width:150px"><button class="btn btn-ghost sm" id="dlLeads">⬇ CSV</button></div>
   <div class="tbl">${ls.length?`<table><thead><tr><th>Lead</th><th>Interest</th><th>Owner</th><th>Status</th><th>Follow-up</th><th></th></tr></thead><tbody>${ls.map(l=>`<tr><td><b>${esc(l.name)}</b><div class="hint">+91 ${esc(l.mobile)} · ${esc(l.city||"—")}${l.notes?" · "+esc(l.notes):""}</div></td><td>${esc(l.plan||"—")}<div class="hint">${esc(l.source)}</div></td><td>${esc(ownerName(l.ownerCode))}</td>
     <td><select data-ls="${l.id}">${PC.LEAD_STATUS.map(s=>`<option ${l.status===s?"selected":""}>${s}</option>`).join("")}</select></td><td><input type="date" data-lf="${l.id}" value="${l.follow||""}"></td>
     <td><div class="row-actions"><a class="btn btn-ghost sm" target="_blank" rel="noopener" data-wa="${l.id}" href="${leadWA(l)}">WhatsApp</a><button class="btn btn-ghost sm" data-ld="${l.id}" style="color:var(--red)">Delete</button></div></td></tr>`).join("")}</tbody></table>`:empty(myLeads().length?"No leads match the filter.":"No leads yet.")}</div></div>`;
  $("#lf").addEventListener("submit",e=>{
    e.preventDefault(); const err=$("#le"), name=$("#ln").value.trim(), mob=$("#lm").value.trim();
    if(name.length<2) return err.textContent="Enter the lead's name.";
    if(!V.mobile(mob)) return err.textContent="Enter a valid 10-digit mobile number.";
    if(myLeads().some(l=>l.mobile===mob)) return err.textContent="You already have a lead with this mobile number.";
    if(!$("#lcon").checked) return err.textContent="Please confirm the lead has agreed to be contacted.";
    const L=allLeads(); L.push({id:rid("L-"),partnerCode:P.code,ownerCode:$("#lo").value,name,mobile:mob,city:$("#lc").value.trim(),plan:$("#lp").value,source:$("#ls").value,status:"New",follow:$("#lfd").value,notes:$("#lnote").value.trim(),at:new Date().toISOString()});
    store.set("tfd_leads",L); refresh(); toast("Lead added."); });
  if($("#gotoLC")) $("#gotoLC").onclick=()=>{ LF.status="Left checkout"; leads(); };
  $("#fS").onchange=()=>{ LF.status=$("#fS").value; leads(); }; $("#fO").onchange=()=>{ LF.owner=$("#fO").value; leads(); };
  $("#fQ").oninput=()=>{ LF.q=$("#fQ").value; const p=$("#fQ").selectionStart; leads(); const q=$("#fQ"); q.focus(); q.setSelectionRange(p,p); };
  $("#dlLeads").onclick=dlLeads;
}
document.addEventListener("change",e=>{
  const s=e.target.closest("select[data-ls]"); if(s){ const L=allLeads(), l=L.find(x=>x.id===s.dataset.ls); if(l){ l.status=s.value; store.set("tfd_leads",L); refresh(); } }
  const d=e.target.closest("input[data-lf]"); if(d){ const L=allLeads(), l=L.find(x=>x.id===d.dataset.lf); if(l){ l.follow=d.value; store.set("tfd_leads",L); refresh(); } }
});
document.addEventListener("click",e=>{
  const w=e.target.closest("a[data-wa]"); if(w){ const L=allLeads(), l=L.find(x=>x.id===w.dataset.wa); if(l && ["New","Left checkout","Contacted","Interested"].includes(l.status)){ l.status=l.status==="Left checkout"?"Contacted":"Link sent"; store.set("tfd_leads",L); setTimeout(refresh,300); } }
  const del=e.target.closest("button[data-ld]"); if(del && confirm("Delete this lead?")){ store.set("tfd_leads",allLeads().filter(x=>x.id!==del.dataset.ld)); refresh(); }
  const cp=e.target.closest("button[data-copy]"); if(cp){ copyText($("#"+cp.dataset.copy).value, cp, "Copy"); }
  const cv=e.target.closest("button[data-cv]"); if(cv){ copyText(cv.dataset.cv, cv, cv.dataset.lbl||"Copy"); }
  const go=e.target.closest("[data-go]"); if(go) gotoTab(go.dataset.go);
});

/* =========================== TEAM =========================== */
function team(){
  const tm = myTeam();
  $("#t-team").innerHTML = head("My team","Add the people who help you sell. Each member gets their own unique link, so every sale is recorded against them. TFD pays commission only to you — any share you give your team is your own arrangement.")+`
  <div class="card"><h3>Add a team member</h3><form id="tf" novalidate>
    <div class="grid3"><div class="fld"><label>Name</label><input type="text" id="tn" maxlength="60"></div><div class="fld"><label>Mobile</label><input type="tel" id="tm" maxlength="10" inputmode="numeric"></div><div class="fld"><label>City</label><input type="text" id="tc" maxlength="40"></div></div>
    <div class="grid2"><div class="fld"><label>Share you give this member (% of your commission)</label><input type="number" id="tsh" min="0" max="80" step="1" value="0"><div class="hint">Only for your own records — it does not change what TFD pays you.</div></div><div class="fld"><label>Notes (optional)</label><input type="text" id="tnote" maxlength="100"></div></div>
    <div class="ferr" id="te" style="margin-bottom:8px"></div><button class="btn btn-primary sm" type="submit">Add member &amp; create link</button> <span class="hint">${tm.length}/${PC.MAX_TEAM} members</span></form></div>
  <div class="note info"><b>Team rules:</b> your team must follow the same partner rules — no tips or calls, no profit promises, never collect money, only approved messages. You are responsible for their conduct.</div>
  ${tm.length?tm.map(m=>{ const s=stats(m.code), ml=myLeads().filter(l=>l.ownerCode===m.code), cv=ml.filter(l=>l.status==="Converted").length; const pay = s.comm*(m.share||0)/100;
    return `<div class="tcard"><div class="hd"><div class="avatar">${initials(m.name)}</div><div style="flex:1;min-width:160px"><b style="font-size:16px">${esc(m.name)}</b> ${m.active===false?'<span class="badge gray">Inactive</span>':'<span class="badge">Active</span>'}<div class="hint">+91 ${esc(m.mobile||"—")} · ${esc(m.city||"—")} · joined ${dateIN(m.at)}${m.notes?" · "+esc(m.notes):""}</div></div>
      <div class="acts" style="margin:0"><button class="btn btn-ghost sm" data-tview="${m.code}">View records</button><button class="btn btn-ghost sm" data-ttog="${m.code}">${m.active===false?"Activate":"Deactivate"}</button></div></div>
     <div class="nums"><div><span>Clients</span><b>${s.clients}</b></div><div><span>Net sales (ex-GST)</span><b>${inr(s.sales)}</b></div><div><span>Commission generated</span><b>${inr(s.comm)}</b></div><div><span>Leads → converted</span><b>${ml.length} → ${cv}</b></div></div>
     <div class="mlink"><input id="ml-${m.code}" readonly value="${linkOf(m.code)}"><button class="btn btn-primary sm" data-copy="ml-${m.code}">Copy</button><a class="btn btn-ghost sm" target="_blank" rel="noopener" href="${waLink(m.mobile,"Hi "+first(m.name)+", here is your personal TFD Research Desk link to share with clients: "+linkOf(m.code))}">Send to member</a></div>
     <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px"><span class="hint">Your share to member:</span><input type="number" min="0" max="80" step="1" value="${m.share||0}" data-tsh="${m.code}" style="width:80px"><span class="hint">% → <b>${inr(pay)}</b> on commission so far</span><button class="btn btn-ghost sm" data-tsave="${m.code}">Save</button></div></div>`; }).join(""):`<div class="card">${empty("No team members yet. Add your first member above — they get a unique link instantly.")}</div>`}`;
  $("#tf").addEventListener("submit",e=>{
    e.preventDefault(); const err=$("#te"), name=$("#tn").value.trim(), mob=$("#tm").value.trim(), sh=+$("#tsh").value||0;
    if(name.length<2) return err.textContent="Enter the member's name.";
    if(mob && !V.mobile(mob)) return err.textContent="Enter a valid 10-digit mobile number (or leave blank).";
    if(sh<0||sh>80) return err.textContent="Share must be between 0 and 80%.";
    if(myTeam().length>=PC.MAX_TEAM) return err.textContent="Team limit reached.";
    const T2=store.get("tfd_team",[]); const n = Math.max(0,...myTeam().map(m=>+m.code.split("-T")[1]||0))+1;
    T2.push({id:rid("M-"),partnerCode:P.code,code:P.code+"-T"+String(n).padStart(2,"0"),name,mobile:mob,city:$("#tc").value.trim(),share:sh,notes:$("#tnote").value.trim(),active:true,at:new Date().toISOString()});
    store.set("tfd_team",T2); refresh(); toast("Member added — unique link created."); });
}
document.addEventListener("click",e=>{
  const tg=e.target.closest("button[data-ttog]"); if(tg){ const T2=store.get("tfd_team",[]), m=T2.find(x=>x.code===tg.dataset.ttog); if(m){ m.active = m.active===false; store.set("tfd_team",T2); refresh(); } }
  const sv=e.target.closest("button[data-tsave]"); if(sv){ const T2=store.get("tfd_team",[]), m=T2.find(x=>x.code===sv.dataset.tsave), v=+$('[data-tsh="'+sv.dataset.tsave+'"]').value; if(m && v>=0 && v<=80){ m.share=v; store.set("tfd_team",T2); refresh(); toast("Saved."); } }
  const vw=e.target.closest("button[data-tview]"); if(vw) memberModal(vw.dataset.tview);
  if(e.target.id==="mb"||e.target.closest("[data-mx]")) $("#mb").classList.remove("on");
});
function memberModal(code){
  const m = code===P.code ? {code:P.code,name:"You (direct)",share:0} : myTeam().find(x=>x.code===code), s=stats(code), ml=myLeads().filter(l=>l.ownerCode===code);
  $("#md").innerHTML = `<button class="x" data-mx>×</button><h3>${esc(m.name)} — records</h3><p class="hint">${s.clients} client(s) · ${inr(s.sales)} net sales · ${inr(s.comm)} commission generated</p>
   <h4 style="margin:14px 0 6px">Clients</h4><div class="tbl">${s.orders.length?`<table><thead><tr><th>Date</th><th>Client</th><th>Plan</th><th>Collected</th><th>Commission</th></tr></thead><tbody>${s.orders.map(o=>`<tr><td>${dateIN(o.at)}</td><td>${esc(o.name)} <span class="hint">…${o.mobileLast4}</span></td><td>${esc(planLabel(o))}</td><td>${inr(coll(o))}</td><td><b>${inr(coll(o)*SH)}</b></td></tr>`).join("")}</tbody></table>`:empty("No clients yet.")}</div>
   <h4 style="margin:14px 0 6px">Leads</h4><div class="tbl">${ml.length?`<table><thead><tr><th>Name</th><th>Status</th><th>Follow-up</th></tr></thead><tbody>${ml.map(l=>`<tr><td>${esc(l.name)}</td><td>${esc(l.status)}</td><td>${l.follow?dateIN(l.follow):"—"}</td></tr>`).join("")}</tbody></table>`:empty("No leads.")}</div>
   <div class="acts" style="margin-top:14px"><button class="btn btn-ghost sm" id="mdl">⬇ Download this member's records</button></div>`;
  $("#mb").classList.add("on");
  $("#mdl").onclick=()=>downloadCSV("tfd-"+code+"-records.csv",[["Type","Date","Name","Plan / status","Collected net (ex-GST)","Commission"]].concat(s.orders.map(o=>["Client",o.at.slice(0,10),o.name,planLabel(o),coll(o),Math.round(coll(o)*SH)])).concat(ml.map(l=>["Lead",l.at.slice(0,10),l.name,l.status,"",""])));
}

/* =========================== TEAM PERFORMANCE =========================== */
let PERIOD = "all";
function periodRange(){ const n=new Date(), y=n.getFullYear(), m=n.getMonth();
  if(PERIOD==="month") return [new Date(y,m,1),null]; if(PERIOD==="last") return [new Date(y,m-1,1),new Date(y,m,0,23,59,59)]; if(PERIOD==="90") return [new Date(Date.now()-90*864e5),null]; return [null,null]; }
function perfRows(){
  const [f,t] = periodRange(), tm = myTeam();
  const mk = (code,name,m) => { const s=stats(code,f,t), ls=myLeads().filter(l=>l.ownerCode===code), cv=ls.filter(l=>l.status==="Converted").length, share=m?(m.share||0):0;
    return {code,name,active:m?m.active!==false:true,leads:ls.length,conv:cv,clients:s.clients,sales:s.sales,comm:s.comm,share,pay:s.comm*share/100,last:s.last,link:linkOf(code)}; };
  return [mk(P.code,"You (direct)",null)].concat(tm.map(m=>mk(m.code,m.name,m)));
}
function perf(){
  const rows = perfRows(), tot = rows.reduce((a,r)=>({clients:a.clients+r.clients,sales:a.sales+r.sales,comm:a.comm+r.comm,pay:a.pay+r.pay,leads:a.leads+r.leads,conv:a.conv+r.conv}),{clients:0,sales:0,comm:0,pay:0,leads:0,conv:0});
  const mx = Math.max(1,...rows.map(r=>r.comm));
  $("#t-perf").innerHTML = head("Team performance","Everyone's results in one place — you and each team member. Download or print for your records.")+`
  <div class="acts no-print" style="margin-bottom:14px"><select id="pp"><option value="all" ${PERIOD==="all"?"selected":""}>All time</option><option value="month" ${PERIOD==="month"?"selected":""}>This month</option><option value="last" ${PERIOD==="last"?"selected":""}>Last month</option><option value="90" ${PERIOD==="90"?"selected":""}>Last 90 days</option></select>
   <button class="btn btn-dark sm" id="dlPerf">⬇ Team summary (CSV)</button><button class="btn btn-ghost sm" id="dlCl">⬇ All clients (CSV)</button><button class="btn btn-ghost sm" id="dlLd">⬇ Leads (CSV)</button><button class="btn btn-ghost sm" id="prPerf">🖨 Print / Save PDF</button></div>
  <div class="kpis"><div class="dcard"><span>Clients</span><b>${tot.clients}</b></div><div class="dcard"><span>Net sales (ex-GST)</span><b>${inr(tot.sales)}</b></div><div class="dcard"><span>Total commission</span><b style="color:var(--green-d)">${inr(tot.comm)}</b></div><div class="dcard"><span>Owed to team (your arrangement)</span><b>${inr(tot.pay)}</b></div></div>
  <div class="card"><h3>Commission by person</h3>${rows.map(r=>`<div class="fr" style="display:flex;align-items:center;gap:10px;margin:8px 0;font-size:13.5px"><span style="width:140px;font-weight:600">${esc(r.name)}</span><div style="flex:1;background:#EEF3F9;border-radius:8px;height:22px;overflow:hidden"><i style="display:block;height:100%;width:${r.comm/mx*100}%;background:linear-gradient(90deg,var(--green),#34D399)"></i></div><b style="width:90px;text-align:right">${inr(r.comm)}</b></div>`).join("")}</div>
  <div class="card tbl"><table><thead><tr><th>Person</th><th>Link code</th><th>Leads</th><th>Converted</th><th>Clients</th><th>Net sales</th><th>Commission</th><th>Team share</th><th>Owed</th><th>Last sale</th></tr></thead><tbody>${rows.map(r=>`<tr><td><b>${esc(r.name)}</b>${r.active?"":' <span class="badge gray">Inactive</span>'}</td><td class="mono">${r.code}</td><td>${r.leads}</td><td>${r.conv}${r.leads?` <span class="hint">(${Math.round(r.conv/r.leads*100)}%)</span>`:""}</td><td>${r.clients}</td><td>${inr(r.sales)}</td><td><b>${inr(r.comm)}</b></td><td>${r.share?r.share+"%":"—"}</td><td>${r.share?inr(r.pay):"—"}</td><td>${r.last?dateIN(r.last):"—"}</td></tr>`).join("")}
   <tr style="background:var(--bg);font-weight:700"><td>Total</td><td></td><td>${tot.leads}</td><td>${tot.conv}</td><td>${tot.clients}</td><td>${inr(tot.sales)}</td><td>${inr(tot.comm)}</td><td></td><td>${inr(tot.pay)}</td><td></td></tr></tbody></table></div>
  <div class="hint">Commission shown = collected net fee × ${SH*100}%. “Owed” = your own team-share arrangement; TFD pays only you. Cancelled orders are excluded.</div>`;
  $("#pp").onchange=()=>{ PERIOD=$("#pp").value; perf(); };
  $("#dlPerf").onclick=()=>downloadCSV("tfd-team-performance.csv",[["Person","Code","Link","Status","Leads","Converted leads","Clients","Net sales ex-GST","Commission","Team share %","Owed to member","Last sale"]].concat(rows.map(r=>[r.name,r.code,r.link,r.active?"Active":"Inactive",r.leads,r.conv,r.clients,Math.round(r.sales),Math.round(r.comm),r.share,Math.round(r.pay),r.last?r.last.slice(0,10):""])).concat([["TOTAL","","","",tot.leads,tot.conv,tot.clients,Math.round(tot.sales),Math.round(tot.comm),"",Math.round(tot.pay),""]]));
  $("#dlCl").onclick=dlClients; $("#dlLd").onclick=dlLeads; $("#prPerf").onclick=()=>printTab("t-perf");
}
function dlClients(){ downloadCSV("tfd-clients-commission.csv",[["Date","Order","Client","Mobile (last 4)","Source","Plan","Collected net ex-GST","Commission","Status"]].concat(myOrders().map(o=>[o.at.slice(0,10),o.id,o.name,"…"+o.mobileLast4,ownerName(o.ref),planLabel(o),Math.round(coll(o)),Math.round(coll(o)*SH),o.cancelled?"Cancelled":"Active"]))); }
function dlLeads(){ downloadCSV("tfd-leads.csv",[["Added","Name","Mobile","City","Interest","Source","Owner","Status","Follow-up","Notes"]].concat(myLeads().map(l=>[l.at.slice(0,10),l.name,l.mobile,l.city,l.plan,l.source,ownerName(l.ownerCode),l.status,l.follow||"",l.notes||""]))); }

/* =========================== CALCULATOR =========================== */
const CALC = { plan:"swing", months:1, coupon:"", clients:5, days:PC.TRADING_DAYS_PER_MONTH, mix:{swing:2,intraday:2,options:1,combo:1}, mixMonths:1, teamShare:0, goal:50000 };
function perClient(planId, months, couponCode){
  const plan = T.PLANS.find(p=>p.id===planId), cp = (couponCode && !T.BILLING[months].daily && T.COUPONS[couponCode] && !T.COUPONS[couponCode].disabled) ? T.COUPONS[couponCode] : null;
  const pr = planPrice(plan, months, cp, "full"); return {plan, pr, comm:pr.net*SH, tfd:pr.net*(1-SH)};
}
function calcOutHTML(){
  const c=CALC, pc=perClient(c.plan,+c.months,c.coupon), daily=T.BILLING[+c.months].daily, n=+c.clients||0, total = daily ? pc.comm*c.days*n : pc.comm*n;
  return `<div class="calcbox"><div style="font-size:13px;color:#9FB4D4">${daily?"Your monthly commission":"Your commission"} (${n} client${n===1?"":"s"})</div><div class="big">${inr(total)}</div>
     <div class="bar"><i style="width:${SH*100}%;background:#34D399"></i><i style="width:${Math.round((1-SH)*100)}%;background:#3B5B88"></i></div>
     <div class="row"><span>Plan fee</span><b>${inr(pc.pr.fee)}${daily?" / day":""}</b></div>${pc.pr.couponOff?`<div class="row"><span>Coupon discount</span><b>− ${inr(pc.pr.couponOff)}</b></div>`:""}
     <div class="row"><span>Net fee (ex-GST)</span><b>${inr(pc.pr.net)}</b></div><div class="row"><span>GST ${T.GST*100}% (client pays; goes to government)</span><b>${inr(pc.pr.gst)}</b></div>
     <div class="row"><span>Client pays in total</span><b>${inr(pc.pr.total)}</b></div><div class="row"><span style="color:#34D399">Your ${SH*100}% per client${daily?" per day":""}</span><b style="color:#34D399">${inr(pc.comm)}</b></div><div class="row"><span>TFD ${Math.round((1-SH)*100)}%</span><b>${inr(pc.tfd)}</b></div>
     ${daily?`<div class="row"><span>Per client per month (${c.days} days)</span><b>${inr(pc.comm*c.days)}</b></div>`:""}</div>`;
}
function calc(){
  const c=CALC, pc=perClient(c.plan,+c.months,c.coupon), daily=T.BILLING[+c.months].daily, n=+c.clients||0;
  const total = daily ? pc.comm*c.days*n : pc.comm*n;
  const mixRows = T.PLANS.map(p=>({p, n:+c.mix[p.id]||0, comm:perClient(p.id,+c.mixMonths,"").comm})), mixTotal=mixRows.reduce((a,r)=>a+r.n*r.comm,0), keep = mixTotal*(1-c.teamShare/100);
  const gPer = T.PLANS.map(p=>({p, comm:perClient(p.id,+c.mixMonths,"").comm}));
  const opt = (arr,sel) => arr.map(([v,l])=>`<option value="${v}" ${String(v)===String(sel)?"selected":""}>${l}</option>`).join("");
  $("#t-calc").innerHTML = head("Commission calculator","See exactly what you earn. Commission = "+(SH*100)+"% of the net fee (after any coupon, before GST).")+`
  <div class="two"><div class="card"><h3>1. Per-client commission</h3>
    <div class="grid2"><div class="fld"><label>Plan</label><select id="cPlan">${opt(T.PLANS.map(p=>[p.id,p.name+" — "+inr(p.monthly)+"/mo"]),c.plan)}</select></div><div class="fld"><label>Billing</label><select id="cMon">${opt(Object.entries(T.BILLING).map(([k,b])=>[k,b.daily?"Daily AutoPay":b.label+(b.discount?" ("+b.discount*100+"% off)":"")]),c.months)}</select></div></div>
    <div class="grid2"><div class="fld"><label>Coupon used by client</label><select id="cCpn"><option value="">None</option>${Object.keys(T.COUPONS).filter(k=>!T.COUPONS[k].disabled).map(k=>`<option ${c.coupon===k?"selected":""}>${k}</option>`).join("")}</select></div><div class="fld"><label>Number of clients</label><input type="number" id="cN" min="0" max="1000" value="${c.clients}"></div></div>
    ${daily?`<div class="fld"><label>Average trading days per client per month: <b>${c.days}</b></label><input type="range" id="cDays" min="1" max="26" value="${c.days}"></div>`:""}
    <input type="range" id="cNr" min="0" max="100" value="${Math.min(100,c.clients)}"><div class="hint">Drag to change the number of clients</div></div>
   <div id="calcOut">${calcOutHTML()}</div></div>
  <div class="two"><div class="card"><h3>2. Monthly income planner</h3><p class="hint" style="margin-bottom:10px">How many new clients per month on each plan?</p>
    <div class="fld"><label>Billing period for these clients</label><select id="mMon">${opt([[1,"1 month"],[3,"3 months"],[6,"6 months"]],c.mixMonths)}</select></div>
    ${mixRows.map(r=>`<div style="display:grid;grid-template-columns:1fr 90px 110px;gap:10px;align-items:center;margin-bottom:8px"><span style="font-weight:600;font-size:14px">${r.p.name}</span><input type="number" min="0" max="500" data-mix="${r.p.id}" value="${r.n}"><b style="text-align:right">${inr(r.n*r.comm)}</b></div>`).join("")}
    <div class="fld" style="margin-top:12px"><label>Share you give your team (%)</label><input type="number" id="mTs" min="0" max="80" value="${c.teamShare}"></div>
    <div style="background:var(--green-l);border-radius:12px;padding:14px;margin-top:6px"><div class="hint">Commission from ${mixRows.reduce((a,r)=>a+r.n,0)} new clients</div><div style="font:800 28px Inter;color:var(--green-d)">${inr(mixTotal)}</div>${c.teamShare?`<div class="hint">After team share: <b>${inr(keep)}</b></div>`:""}<div class="hint" style="margin-top:6px">If you repeat this every month for a year: <b>${inr(keep*12)}</b></div></div></div>
   <div class="card"><h3>3. Goal planner</h3><div class="fld"><label>I want to earn per month (₹)</label><input type="number" id="gG" min="1000" step="1000" value="${c.goal}"></div>
    <p class="hint" style="margin-bottom:10px">New clients needed every month (${+c.mixMonths===1?"1 month":c.mixMonths+" months"} plans):</p>
    <table><thead><tr><th>Plan</th><th>Per client</th><th>Clients needed</th></tr></thead><tbody>${gPer.map(g=>`<tr><td>${g.p.name}</td><td>${inr(g.comm)}</td><td><b>${Math.ceil(c.goal/g.comm)}</b></td></tr>`).join("")}</tbody></table>
    <div class="hint" style="margin-top:10px">Tip: a team of 5 each bringing ${Math.max(1,Math.ceil(c.goal/gPer[1].comm/5))} Intraday clients a month reaches this goal.</div></div></div>
  <div class="hint">Estimates only. Actual commission depends on payments collected (instalment / daily AutoPay commission accrues as each payment is collected) and on cancellations. Commission is paid monthly to your bank account after TDS as applicable.</div>`;
  const rr = () => calc();
  $("#cPlan").onchange=()=>{ c.plan=$("#cPlan").value; rr(); }; $("#cMon").onchange=()=>{ c.months=+$("#cMon").value; if(T.BILLING[c.months].daily) c.coupon=""; rr(); }; $("#cCpn").onchange=()=>{ c.coupon=$("#cCpn").value; rr(); };
  $("#cN").onchange=()=>{ c.clients=Math.max(0,+$("#cN").value||0); rr(); }; $("#cNr").oninput=()=>{ c.clients=+$("#cNr").value; $("#cN").value=c.clients; $("#calcOut").innerHTML=calcOutHTML(); };
  const d=$("#cDays"); if(d) d.oninput=()=>{ c.days=+d.value; $("#calcOut").innerHTML=calcOutHTML(); };
  $("#mMon").onchange=()=>{ c.mixMonths=+$("#mMon").value; rr(); }; $("#mTs").onchange=()=>{ c.teamShare=Math.min(80,Math.max(0,+$("#mTs").value||0)); rr(); }; $("#gG").onchange=()=>{ c.goal=Math.max(1000,+$("#gG").value||1000); rr(); };
  $$("[data-mix]").forEach(i=>i.onchange=()=>{ c.mix[i.dataset.mix]=Math.max(0,+i.value||0); rr(); });
}

/* =========================== CLIENTS =========================== */
let CF = {src:"", st:""};
function clients(){
  const os = myOrders().filter(o=>(!CF.src||o.ref===CF.src)&&(!CF.st||(CF.st==="c"?o.cancelled:!o.cancelled))).slice().reverse();
  const owners=[[P.code,"You (direct)"]].concat(myTeam().map(m=>[m.code,m.name])), t=totals();
  $("#t-clients").innerHTML = head("Clients & commission","Every sale that came through your link or your team's links.")+`
  <div class="kpis"><div class="dcard"><span>Collected (ex-GST)</span><b>${inr(t.sales)}</b></div><div class="dcard"><span>Commission earned</span><b style="color:var(--green-d)">${inr(t.comm)}</b></div><div class="dcard"><span>Paid out</span><b>${inr(t.paid)}</b></div><div class="dcard"><span>Pending payout</span><b>${inr(t.pending)}</b></div></div>
  <div class="acts no-print" style="margin-bottom:12px"><select id="cs"><option value="">All sources</option>${owners.map(([c,n])=>`<option value="${c}" ${CF.src===c?"selected":""}>${esc(n)}</option>`).join("")}</select><select id="cst"><option value="">All status</option><option value="a" ${CF.st==="a"?"selected":""}>Active</option><option value="c" ${CF.st==="c"?"selected":""}>Cancelled</option></select><button class="btn btn-ghost sm" id="dlC2">⬇ CSV</button></div>
  <div class="card tbl">${os.length?`<table><thead><tr><th>Date</th><th>Order</th><th>Client</th><th>Source</th><th>Plan</th><th>Collected</th><th>Commission</th><th>Status</th></tr></thead><tbody>${os.map(o=>`<tr><td>${dateIN(o.at)}</td><td class="mono">${o.id}</td><td>${esc(o.name)} <span class="hint">(…${o.mobileLast4})</span></td><td>${esc(ownerName(o.ref))}</td><td>${esc(planLabel(o))}</td><td>${inr(coll(o))}${o.scheduledNet?` <span class="hint">(+${inr(o.scheduledNet)} due)</span>`:""}</td><td><b>${inr(coll(o)*SH)}</b></td><td>${o.cancelled?'<span class="badge bad">Cancelled</span>':'<span class="badge">Active</span>'}</td></tr>`).join("")}</tbody></table>`:empty(myOrders().length?"No clients match the filter.":"No sales yet. Share your link — or open it in another tab here and complete a demo checkout to see it appear.")}</div>
  ${myPayouts().length?`<div class="card tbl"><h3>Payouts received</h3><table><thead><tr><th>Date</th><th>Amount</th><th>Bank UTR</th></tr></thead><tbody>${myPayouts().slice().reverse().map(x=>`<tr><td>${dateIN(x.at)}</td><td>${inr(x.amount)}</td><td class="mono">${esc(x.utr)}</td></tr>`).join("")}</tbody></table></div>`:""}
  <div class="hint">Demo statement. In the live version a sale appears here only after the client's payment is confirmed.</div>`;
  $("#cs").onchange=()=>{ CF.src=$("#cs").value; clients(); }; $("#cst").onchange=()=>{ CF.st=$("#cst").value; clients(); }; $("#dlC2").onclick=dlClients;
}

/* =========================== CONTESTS =========================== */
function daysLeft(c){ return Math.max(0,Math.ceil((new Date(c.end+"T23:59:59")-Date.now())/864e5)); }
function contests(){
  const all = getContests().filter(c=>!c.cancelled && c.status!=="draft"), live=all.filter(c=>contestState(c)==="live"), up=all.filter(c=>contestState(c)==="upcoming"), fin=all.filter(c=>["closed","ended"].includes(contestState(c))).reverse();
  const mine = all.flatMap(c=>(c.winners||[]).filter(w=>w.code===P.code).map(w=>({c,w})));
  const card = c => {
    const sc=contestScore(c,P), lb=leaderboard(c), pos=lb.findIndex(x=>x.p.code===P.code)+1, tiers=(c.tiers||[]).slice().sort((a,b)=>a.target-b.target);
    return `<div class="contest"><span class="trophy">🏆</span><h3>${esc(c.name)}</h3><p>${esc(c.desc||"")}</p><p style="margin-top:6px;font-size:13px">📅 ${dateIN(c.start)} → ${dateIN(c.end)} · <b>${daysLeft(c)} day${daysLeft(c)===1?"":"s"} left</b> · Counts: ${CONTEST_METRICS[c.metric]}</p>
     <div class="tier">Your score: <b style="font-size:17px">${fmtMetric(c,sc)}</b> · Rank: <b>${pos?"#"+pos+" of "+lb.length:"not ranked yet"}</b></div>
     ${tiers.map(t=>`<div class="tier">🎯 Reach <b>${fmtMetric(c,t.target)}</b> → <b>${esc(t.reward)}</b> ${sc>=t.target?"✅ Achieved!":"— "+fmtMetric(c,t.target-sc)+" to go"}<div class="pbar"><i style="width:${Math.min(100,sc/t.target*100)}%"></i></div></div>`).join("")}
     ${(c.rankPrizes||[]).length?`<div class="tier">🥇 Top performers: ${(c.rankPrizes||[]).map(r=>"<b>#"+r.rank+"</b> "+esc(r.reward)).join(" · ")}</div>`:""}</div>
     <div class="card tbl lb"><h3>Leaderboard — ${esc(c.name)}</h3>${lb.length?`<table><thead><tr><th>Rank</th><th>Partner</th><th>Score</th></tr></thead><tbody>${lb.slice(0,8).map((x,i)=>`<tr class="${x.p.code===P.code?"me":""}"><td class="medal">${["🥇","🥈","🥉"][i]||"#"+(i+1)}</td><td>${x.p.code===P.code?"You":esc(maskName(x.p.name))}</td><td>${fmtMetric(c,x.score)}</td></tr>`).join("")}</tbody></table>`:empty("Be the first on the board — make a sale!")}${c.terms?`<div class="hint" style="margin-top:10px"><b>Terms:</b> ${esc(c.terms)}</div>`:""}</div>`;
  };
  $("#t-contest").innerHTML = head("Contests","Special challenges from TFD. Reach the target or rank at the top to win rewards. Team sales count towards your score.")+
   mine.map(({c,w})=>`<div class="winbanner">🎉 You won in “${esc(c.name)}”: <b>${esc(w.reward)}</b> ${w.paid?"· Reward paid ✅":"· Reward will be processed by TFD"}</div>`).join("")+
   (live.length?live.map(card).join(""):`<div class="card">${empty("No live contest right now. Check back soon — TFD announces new contests here.")}</div>`)+
   (up.length?`<div class="card"><h3>Coming soon</h3>${up.map(c=>`<p><b>${esc(c.name)}</b> — starts ${dateIN(c.start)} · ${esc(c.desc||"")}</p>`).join("")}</div>`:"")+
   (fin.length?`<div class="card tbl"><h3>Past contests</h3><table><thead><tr><th>Contest</th><th>Period</th><th>Status</th><th>Winners</th></tr></thead><tbody>${fin.map(c=>`<tr><td><b>${esc(c.name)}</b></td><td>${dateIN(c.start)} – ${dateIN(c.end)}</td><td>${c.declared?"Declared":"Results being finalised"}</td><td>${(c.winners||[]).length?(c.winners||[]).map(w=>esc(maskName((A.getPartners().find(p=>p.code===w.code)||{}).name||w.code))+" ("+esc(w.reward)+")").join(", "):"—"}</td></tr>`).join("")}</tbody></table></div>`:"");
}

/* =========================== MARKETING KIT =========================== */
function kit(){
  const lk = linkOf(P.code);
  const msgs = [
    "Hi! I'm sharing TFD Research Desk — they send stock market research calls (entry, target, stop-loss) directly on WhatsApp. Plans start at ₹5,999/month. Details: "+lk,
    "Looking for clear research with a defined stop-loss on every call? TFD Research Desk shares calls on WhatsApp. No guaranteed returns — market risk applies. Know more: "+lk,
    "Can't watch the market all day? Swing research calls for working professionals — check once, act at your own pace. Know more: "+lk
  ];
  $("#t-kit").innerHTML = head("Marketing kit","Approved links and messages. Copy, share, and do not change the claims.")+`
  <div class="card" style="margin-bottom:16px"><h3>Partner Program — presentation &amp; PDF</h3><p class="hint" style="margin:6px 0 12px">Send these to anyone who wants to know how the model works. Simple language, with screenshots.</p><div class="acts"><a class="btn btn-primary sm" href="assets/downloads/TFD-Partner-Program.pdf" download>Download PDF</a> <a class="btn btn-ghost sm" href="assets/downloads/TFD-Partner-Program.pptx" download>Download PPT</a></div>
  <p class="hint" style="margin:14px 0 8px"><b>For creators / influencers</b> — send this to anyone who makes reels and wants to earn by sharing their link.</p><div class="acts"><a class="btn btn-primary sm" href="assets/downloads/TFD-Creator-Partner-Program.pdf" download>Creator PDF</a> <a class="btn btn-ghost sm" href="assets/downloads/TFD-Creator-Partner-Program.pptx" download>Creator PPT</a></div></div>
  <div class="two"><div class="card"><h3>Your links</h3><div class="mlink" style="margin-bottom:8px"><input id="k1" readonly value="${lk}"><button class="btn btn-primary sm" data-copy="k1">Copy</button></div>
    <div class="mlink" style="margin-bottom:8px"><input id="k2" readonly value="${lk}#plans"><button class="btn btn-ghost sm" data-copy="k2">Plans</button></div>
    <div class="mlink"><input id="k3" readonly value="${base}partner.html"><button class="btn btn-ghost sm" data-copy="k3">Partner page</button></div><div class="hint" style="margin-top:8px">The second link opens directly at the plans. Recruiting someone as a partner? Send the third link — they register on their own.</div></div>
   <div class="box bad"><h3><span data-icon="alert"></span>Partner rules — please follow</h3><ul><li>Do not give calls, tips or advice yourself</li><li>Never promise profit or guaranteed returns</li><li>Never collect money — clients pay only on the website</li><li>No profit screenshots or unapproved testimonials</li><li>Direct all research and support questions to TFD</li></ul></div></div>
  <div class="card"><h3>Approved share messages</h3>${msgs.map((m,i)=>`<div style="background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;font-size:13.5px;margin-bottom:10px">${esc(m)}<div class="acts" style="margin-top:8px"><button class="btn btn-ghost sm" data-cv="${esc(m)}" data-lbl="Copy message">Copy message</button><a class="btn btn-ghost sm" target="_blank" rel="noopener" href="${waLink("",m)}">Share on WhatsApp</a></div></div>`).join("")}</div>`;
  window.TFDArt && TFDArt.hydrate($("#t-kit"));
}

/* =========================== PROFILE =========================== */
function prof(){
  $("#t-prof").innerHTML = head("My profile","Sensitive details are masked for your safety.")+`<div class="two"><div class="card"><h3>Details</h3><div class="review" style="grid-template-columns:1fr">${[["Name",P.name],["Partner ID",P.id],["Partner code",P.code],["Mobile","+91 "+P.mobile],["Email",P.email],["City",P.city+", "+P.state],["PAN",P.panMasked],["Aadhaar","XXXX XXXX "+P.aadhaarLast4],["Bank",P.bank.name+" · "+P.bank.acctMasked+" · "+P.bank.ifsc],["Agreement",(P.agreement ? "Signed "+dateIN(P.agreement.at)+" ("+P.agreement.version+")" : (P.panMasked && P.panMasked!=="Pending KYC" ? "Signed" : "Pending — KYC and agreement to be completed"))]].map(r=>`<div><span>${r[0]}</span>${esc(r[1])}</div>`).join("")}</div><div class="hint" style="margin-top:10px">To change KYC or bank details, write to ${T.BRAND.email}.</div></div>
   <div class="card"><h3>Change password</h3><form id="pf" novalidate><div class="fld"><label>Current password</label><input type="password" id="pw0" autocomplete="current-password"></div><div class="fld"><label>New password</label><input type="password" id="pw1" autocomplete="new-password"><div class="hint">Min 8 characters with letters and numbers.</div></div><div class="ferr" id="pe" style="margin-bottom:8px"></div><button class="btn btn-primary sm" type="submit">Update password</button></form></div></div>`;
  $("#pf").addEventListener("submit",async e=>{ e.preventDefault(); const err=$("#pe"), a=$("#pw0").value, b=$("#pw1").value;
    if(T.BACKEND_AUTH){
      if(!(b.length>=8&&/[A-Za-z]/.test(b)&&/\d/.test(b))) return err.textContent="New password needs 8+ characters with letters and numbers.";
      const r=await T.apiX("/api/research/account/password/change",{token:(S0||{}).token,body:{current_password:a,new_password:b}});
      if(!r.ok) return err.textContent=T.errText(r); err.style.color="var(--green-d)"; err.textContent="✓ Password updated."; $("#pw0").value=$("#pw1").value=""; return; }
    if(P.pwHash!==await sha(P.id+":"+a)) return err.textContent="Current password is incorrect.";
    if(!(b.length>=8&&/[A-Za-z]/.test(b)&&/\d/.test(b))) return err.textContent="New password needs 8+ characters with letters and numbers.";
    const ps=store.get("tfd_partners",[]), x=ps.find(y=>y.id===P.id); x.pwHash=await sha(P.id+":"+b); store.set("tfd_partners",ps); P=x; err.style.color="var(--green-d)"; err.textContent="✓ Password updated."; $("#pw0").value=$("#pw1").value=""; });
}

/* =========================== boot =========================== */
function refresh(){ P = store.get("tfd_partners",[]).find(x=>x.id===P.id)||P; chrome(); ov(); leads(); team(); perf(); calc(); clients(); contests(); kit(); prof(); }
refresh();
})();
