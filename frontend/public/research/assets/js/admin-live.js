/* Admin screens backed by the real server (used when TFD.BACKEND_AUTH is on): clients & refunds, AutoPay stop, KYC review,
   calls + per-client delivery log, partner payouts and contests. Everything goes through /api/research/ops with the staff admin token. */
window.AdminLive = (function(){
  var T = window.TFD, ctx = null;
  var $ = function(s){ return document.querySelector(s); };
  var esc = function(s){ return String(s==null?"":s).replace(/[&<>"]/g,function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); };
  var inr = function(n){ return "₹"+Number(n||0).toLocaleString("en-IN"); };
  var dt = function(x){ return x ? new Date(x).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}) : "-"; };
  function api(path, method, body){ return T.apiX("/api/research/ops"+path,{method:method||"GET",token:ctx.token(),body:body}); }
  function head(t,s){ return '<div class="phead"><h2 class="serif">'+t+'</h2><p>'+s+'</p></div>'; }
  function badge(t,cls){ return '<span class="badge '+(cls||"")+'">'+esc(t)+'</span>'; }
  function kra(r){ var s=r.kra_status||"unchecked"; if(r.kyc_ok) return badge(s==="submitted_to_kra"?"KYC verified (ours)":"KRA "+s); if(r.kyc_review==="submitted") return badge("KYC to review","warn"); return badge(s==="unchecked"?"KYC not checked":"KRA "+s, s==="unchecked"?"":"bad"); }
  function msg(el, text){ var m=$(el); if(m) m.textContent=text||""; }

  async function clients(){
    var r = await api("/clients"), q = await api("/kyc-queue");
    var rows = r.ok ? r.data : [], queue = q.ok ? q.data : [];
    var kq = queue.length ? '<div class="card"><h3>KYC waiting for review ('+queue.length+')</h3><div class="tbl"><table><thead><tr><th>Client</th><th>PAN</th><th>Submitted</th><th>Documents</th><th></th></tr></thead><tbody>'+queue.map(function(k){
      return '<tr><td>'+esc(k.name)+'<br><span class="mono">'+esc(k.ref)+'</span></td><td class="mono">'+esc(k.pan_masked||"-")+'</td><td>'+dt(k.submitted_at)+'</td><td>'+k.docs.map(function(d){ return '<button class="btn btn-ghost sm" data-kf="'+esc(k.ref)+'|'+d+'">'+d.replace("_"," ")+'</button>'; }).join(" ")+'</td>'
      +'<td><div class="row-actions"><button class="btn btn-primary sm" data-kd="'+esc(k.ref)+'|1">Filed with KRA — approve</button><button class="btn btn-ghost sm" data-kd="'+esc(k.ref)+'|0">Reject</button></div></td></tr>'; }).join("")+'</tbody></table></div><div class="hint">Verify the documents, file the KYC with a KRA, then approve. Clients who are approved here are marked KYC-complete.</div></div>' : "";
    $("#t-subs").innerHTML = head("Clients &amp; refunds","Every paying client (one-time and AutoPay). Refunds are pro-rata of the unexpired period, in full within the 5-day free-look, and never carry a breakage fee.")+kq+
      '<div class="card tbl">'+(rows.length?'<table><thead><tr><th>Client</th><th>Plan</th><th>Status</th><th>KYC</th><th>Partner</th><th>Refund (pro-rata)</th><th></th></tr></thead><tbody>'+rows.map(function(c){
        var st = c.type==="autopay" ? badge(c.status+(c.charges_failed?" · "+c.charges_failed+" failed":""), c.charges_failed||c.status==="cancelled"?"bad":"") : badge(c.status, c.status==="paid"?"":"warn");
        var act = "";
        if(c.type==="order" && c.refund.eligible) act += '<button class="btn btn-ghost sm" data-rf="'+esc(c.ref)+'|'+c.refund.amount+'">Refund '+inr(c.refund.amount)+'</button>';
        if(c.type==="autopay" && c.status==="active") act += '<button class="btn btn-ghost sm" data-stop="'+esc(c.ref)+'">Stop AutoPay</button>';
        return '<tr><td><b>'+esc(c.name)+'</b><br><span class="mono">'+esc(c.mobile)+'</span><br><span class="mono">'+esc(c.ref)+'</span></td><td>'+esc(c.plan||"-")+'<br><span class="hint">'+(c.type==="autopay"?"AutoPay · "+esc(c.mode||""):(c.months||"")+" month(s) · "+inr(c.total))+'</span></td><td>'+st+'<br><span class="hint">'+dt(c.paid_at||c.created_at)+'</span></td><td>'+kra(c)+'</td><td class="mono">'+esc(c.referral||"-")+'</td><td>'+(c.refund.eligible?inr(c.refund.amount)+'<br><span class="hint">'+esc(c.refund.reason)+'</span>':'<span class="hint">'+esc(c.refund.reason)+'</span>')+'</td><td><div class="row-actions">'+act+'</div></td></tr>'; }).join("")+'</tbody></table>':'<p class="hint" style="padding:14px">No paying clients yet.</p>')+'</div><div class="hint" id="clMsg"></div>';
  }
  async function autopay(){
    var r = await api("/clients?kind=autopay"), rows = r.ok ? r.data : [];
    $("#t-auto").innerHTML = head("AutoPay &amp; collections","Live AutoPay mandates. A failed debit pauses that client's calls until it is collected. Stopping a mandate is permanent and mails the client (partner in copy).")+
      '<div class="card tbl">'+(rows.length?'<table><thead><tr><th>Client</th><th>Mode</th><th>Status</th><th>Debits paid</th><th>Debits failed</th><th>Partner</th><th></th></tr></thead><tbody>'+rows.map(function(c){
        return '<tr><td><b>'+esc(c.name)+'</b><br><span class="mono">'+esc(c.ref)+'</span></td><td>'+esc(c.mode)+'</td><td>'+badge(c.status, c.status==="cancelled"?"bad":"")+(c.cancelled_by?'<br><span class="hint">by '+esc(c.cancelled_by)+'</span>':'')+'</td><td>'+c.charges_paid+'</td><td>'+(c.charges_failed?'<b style="color:#b42318">'+c.charges_failed+'</b>':0)+'</td><td class="mono">'+esc(c.referral||"-")+'</td><td>'+(c.status==="active"?'<button class="btn btn-ghost sm" data-stop="'+esc(c.ref)+'">Stop AutoPay</button>':'')+'</td></tr>'; }).join("")+'</tbody></table>':'<p class="hint" style="padding:14px">No AutoPay mandates yet.</p>')+'</div><div class="hint" id="clMsg"></div>';
  }
  async function payouts(){
    var l = await api("/partners/ledger"), p = await api("/payouts"), led = l.ok ? l.data : [], hist = p.ok ? p.data : [];
    $("#t-pay").innerHTML = head("Partner payouts","Commission = 70% of the net fee (excluding GST). Refunds reverse it automatically. Pay only partners whose KYC and bank details are complete; record the UTR and TDS here.")+
      '<div class="card tbl">'+(led.length?'<table><thead><tr><th>Partner</th><th>Earned</th><th>Paid</th><th>Pending</th><th>KYC</th><th>Record payout</th></tr></thead><tbody>'+led.map(function(a){
        return '<tr><td><b>'+esc(a.name)+'</b><br><span class="mono">'+esc(a.code)+'</span></td><td>'+inr(a.earned)+'</td><td>'+inr(a.paid)+'</td><td><b>'+inr(a.balance)+'</b></td><td>'+(a.kyc_pending?badge("pending","warn"):badge("done"))+(a.bank?'<br><span class="mono">'+esc(a.bank)+'</span>':'')+'</td><td>'+(a.balance>0&&!a.kyc_pending?'<form data-po="'+esc(a.id)+'" style="display:flex;gap:6px;flex-wrap:wrap"><input name="amount" type="number" step="0.01" max="'+a.balance+'" placeholder="Amount" style="width:90px" required><input name="tds" type="number" step="0.01" placeholder="TDS" style="width:70px"><input name="utr" placeholder="UTR" style="width:110px"><button class="btn btn-primary sm">Pay</button></form>':'<span class="hint">-</span>')+'</td></tr>'; }).join("")+'</tbody></table>':'<p class="hint" style="padding:14px">No partners yet.</p>')+'</div>'+
      '<div class="card"><h3>Payout history</h3><div class="tbl">'+(hist.length?'<table><thead><tr><th>Date</th><th>Partner</th><th>Amount</th><th>TDS</th><th>Net paid</th><th>UTR</th></tr></thead><tbody>'+hist.map(function(h){ return '<tr><td>'+dt(h.at)+'</td><td class="mono">'+esc(h.code)+'</td><td>'+inr(h.amount)+'</td><td>'+inr(h.tds)+'</td><td>'+inr(h.net_paid)+'</td><td class="mono">'+esc(h.utr||"-")+'</td></tr>'; }).join("")+'</tbody></table>':'<p class="hint">No payouts yet.</p>')+'</div></div><div class="hint" id="clMsg"></div>';
  }
  async function calls(){
    var r = await api("/calls"), rows = r.ok ? r.data : [];
    $("#t-calls").innerHTML = head("Calls &amp; delivery","Publishing a call queues one WhatsApp message per active client (AutoPay clients with a failed debit are skipped). Every message is logged with sent / delivered / read status as proof.")+
      '<div class="card"><h3>Publish a call</h3><form id="callF"><div class="fld"><label>Title</label><input name="title" maxlength="120" required placeholder="BUY RELIANCE (swing)"></div><div class="fld"><label>Call details</label><textarea name="body" rows="3" maxlength="1500" required placeholder="Entry, stop-loss, targets, rationale"></textarea></div><button class="btn btn-primary sm">Publish &amp; send</button> <span class="hint" id="callMsg"></span></form></div>'+
      '<div class="card tbl"><h3>Published calls</h3>'+(rows.length?'<table><thead><tr><th>When</th><th>Call</th><th>Clients</th><th>Delivery</th><th></th></tr></thead><tbody>'+rows.map(function(c){
        var d = c.delivery||{}; return '<tr><td>'+dt(c.at)+'<br><span class="hint">'+esc(c.by)+'</span></td><td><b>'+esc(c.title)+'</b><br><span class="hint">'+esc(c.body.slice(0,90))+'</span></td><td>'+c.recipients+'</td><td>'+Object.keys(d).map(function(k){ return badge(k+" "+d[k], k==="failed"?"bad":(k==="queued"||k==="held_kyc"?"warn":"")); }).join(" ")+'</td><td><button class="btn btn-ghost sm" data-dl="'+esc(c.id)+'">View log</button></td></tr>'; }).join("")+'</tbody></table>':'<p class="hint">No calls published yet.</p>')+'</div><div id="dlog"></div>';
  }
  async function contests(){
    var r = await api("/contests"), rows = r.ok ? r.data : [];
    $("#t-con").innerHTML = head("Partner contests","Create a contest window; the leaderboard is computed from real commission entries (sales or net revenue), so refunded sales stop counting.")+
      '<div class="card"><h3>New contest</h3><form id="ctF" class="grid2"><div class="fld"><label>Title</label><input name="title" required></div><div class="fld"><label>Metric</label><select name="metric"><option value="sales">Number of sales</option><option value="revenue">Net revenue</option></select></div><div class="fld"><label>Start</label><input name="start" type="date" required></div><div class="fld"><label>End</label><input name="end" type="date" required></div><div class="fld"><label>Reward</label><input name="reward"></div><div class="fld"><label>Terms</label><input name="terms"></div><div><button class="btn btn-primary sm">Create contest</button> <span class="hint" id="ctMsg"></span></div></form></div>'+
      rows.map(function(c){ return '<div class="card"><h3>'+esc(c.title)+' <span class="hint">'+esc(c.start)+' → '+esc(c.end)+' · '+esc(c.metric)+'</span></h3><p class="hint">Reward: '+esc(c.reward||"-")+'</p>'+(c.leaderboard.length?'<table><thead><tr><th>#</th><th>Partner</th><th>Score</th></tr></thead><tbody>'+c.leaderboard.slice(0,10).map(function(l){ return '<tr><td>'+l.rank+'</td><td>'+esc(l.name)+' <span class="mono">'+esc(l.code)+'</span></td><td>'+l.score+'</td></tr>'; }).join("")+'</tbody></table>':'<p class="hint">No qualifying sales yet.</p>')+'<button class="btn btn-ghost sm" data-ctdel="'+esc(c.id)+'">Delete contest</button></div>'; }).join("");
  }

  function render(){ clients(); autopay(); payouts(); calls(); contests(); }

  async function onClick(e){
    var b = e.target.closest("button"); if(!b) return;
    var d = b.dataset, res;
    if(d.rf){ var p=d.rf.split("|"); if(!confirm("Refund ₹"+p[1]+" for "+p[0]+" to the client's original payment source? This cannot be undone.")) return;
      res = await api("/refund/"+encodeURIComponent(p[0]),"POST",{}); msg("#clMsg", res.ok ? "Refund of ₹"+res.data.amount+" initiated." : T.errText(res)); if(res.ok) render(); }
    else if(d.stop){ if(!confirm("Stop AutoPay "+d.stop+"? No further debits will be made.")) return;
      res = await T.apiX("/api/research/autopay/admin/"+encodeURIComponent(d.stop)+"/cancel",{method:"POST",token:ctx.token(),body:{}}); msg("#clMsg", res.ok ? "AutoPay stopped." : T.errText(res)); if(res.ok) render(); }
    else if(d.kd){ var q=d.kd.split("|"), approve=q[1]==="1", note=approve?"":(prompt("Reason for rejection (shown to the client):")||""); if(!approve && !note) return;
      res = await api("/kyc/"+encodeURIComponent(q[0])+"/decision","POST",{approve:approve,note:note}); if(res.ok) render(); else alert(T.errText(res)); }
    else if(d.kf){ var f=d.kf.split("|"); res = await fetch(T.BACKEND_URL+"/api/research/ops/kyc/"+encodeURIComponent(f[0])+"/file/"+f[1],{headers:{Authorization:"Bearer "+ctx.token()}});
      if(res.ok){ var blob=await res.blob(); window.open(URL.createObjectURL(blob),"_blank"); } else alert("Could not open the document."); }
    else if(d.dl){ var rr = await api("/calls/"+encodeURIComponent(d.dl)+"/deliveries"), rows = rr.ok ? rr.data : [];
      $("#dlog").innerHTML = '<div class="card tbl"><h3>Delivery log</h3>'+(rows.length?'<table><thead><tr><th>Client</th><th>Mobile</th><th>Status</th><th>Sent</th><th>Delivered</th><th>Read</th><th></th></tr></thead><tbody>'+rows.map(function(x){
        return '<tr><td>'+esc(x.name)+'<br><span class="mono">'+esc(x.client_ref)+'</span></td><td class="mono">'+esc(x.mobile)+'</td><td>'+badge(x.status, x.status==="failed"?"bad":(x.status==="queued"||x.status==="held_kyc"?"warn":""))+(x.error?'<br><span class="hint">'+esc(x.error)+'</span>':'')+'</td><td>'+dt(x.sent_at)+'</td><td>'+dt(x.delivered_at)+'</td><td>'+dt(x.read_at)+'</td><td>'+(x.status==="failed"||x.status==="queued"?'<button class="btn btn-ghost sm" data-rt="'+esc(x.id)+'" data-call="'+esc(d.dl)+'">Retry</button>':'')+'</td></tr>'; }).join("")+'</tbody></table>':'<p class="hint">No recipients.</p>')+'</div>'; }
    else if(d.rt){ await api("/deliveries/"+encodeURIComponent(d.rt)+"/retry","POST",{}); b.dataset.dl = d.call; var fake={target:{closest:function(){ return {dataset:{dl:d.call}}; }}}; onClick(fake); }
    else if(d.ctdel){ if(!confirm("Delete this contest?")) return; await api("/contests/"+encodeURIComponent(d.ctdel),"DELETE"); contests(); }
  }
  async function onSubmit(e){
    var f = e.target; var fd = Object.fromEntries(new FormData(f).entries());
    if(f.id==="callF"){ e.preventDefault(); var r = await api("/calls","POST",{title:fd.title,body:fd.body}); msg("#callMsg", r.ok ? "Queued for "+r.data.recipients+" clients."+(r.data.held_for_kyc?" ("+r.data.held_for_kyc+" held until KYC.)":"") : T.errText(r)); if(r.ok) calls(); }
    else if(f.id==="ctF"){ e.preventDefault(); var c = await api("/contests","POST",fd); msg("#ctMsg", c.ok ? "Created." : T.errText(c)); if(c.ok) contests(); }
    else if(f.dataset.po){ e.preventDefault(); var amt=parseFloat(fd.amount||0); if(!confirm("Record payout of ₹"+amt+"? Make sure the bank transfer is done.")) return;
      var p = await api("/payouts","POST",{partner_id:f.dataset.po,amount:amt,tds:parseFloat(fd.tds||0),utr:fd.utr||""}); msg("#clMsg", p.ok ? "Payout recorded." : T.errText(p)); if(p.ok) payouts(); else alert(T.errText(p)); }
  }
  function init(c){ ctx = c; document.addEventListener("click", function(e){ if(e.target.closest("#portal")) onClick(e); }); document.addEventListener("submit", function(e){ if(e.target.closest("#portal")) onSubmit(e); }); }
  return { init: init, render: render };
})();
