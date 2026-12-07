/* DEMO partner account — login ID: DEMO. Fills THIS browser tab (sessionStorage "demo:" keys) with realistic sample data.
   Nothing is sent to the server, nothing touches real orders/commission/admin totals, and it disappears when the tab is closed. */
(function(){
const A = TFDApp, T = A.T, DEMO_HASH = "7bbcb93185067161eff953057624c2601875352fd86a13d0bcd2df6244968dc4";
function rng(seed){ return () => (seed = (seed*1664525 + 1013904223) % 4294967296) / 4294967296; }
const iso = d => new Date(d).toISOString(), day = n => new Date(Date.now() - n*864e5);
function seed(){
  const r = rng(20261204), pick = a => a[Math.floor(r()*a.length)];
  const now = new Date(), ymd = d => iso(d).slice(0,10);
  const P = { id:"DEMO", code:"DEMO01", name:"Rohit Verma", mobile:"9000000000", email:"demo@thefinancialdoctor.in", city:"Indore", state:"Madhya Pradesh", status:"active",
    createdAt:iso(day(165)), panMasked:"ABCXXXX1Z", aadhaarLast4:"4821", bank:{ name:"HDFC Bank", ifsc:"HDFC0001234", acctMasked:"XXXXXX4590" }, agreement:{ at:iso(day(164)), version:"v1.0" } };
  const others = [["Neha Joshi","NEHA02","Bhopal"],["Amit Saxena","AMIT03","Jabalpur"],["Pooja Rathore","POOJA04","Ujjain"],["Karan Malhotra","KARAN05","Delhi"]]
    .map(([name,code,city],i)=>({ id:"D-P"+(i+2), code, name, mobile:"90000000"+(10+i), email:code.toLowerCase()+"@example.com", city, state:"Madhya Pradesh", status:"active", createdAt:iso(day(150-i*10)), panMasked:"XXXXX0000X", aadhaarLast4:"0000", bank:{name:"—",ifsc:"—",acctMasked:"—"} }));
  const team = [["Sandeep Patel","T01","Indore",10,150],["Ritu Sharma","T02","Dewas",8,120],["Vikas Chouhan","T03","Ujjain",12,85],["Anjali Mishra","T04","Indore",5,40]]
    .map(([name,t,city,share,ago],i)=>({ id:"D-M"+(i+1), partnerCode:"DEMO01", code:"DEMO01-"+t, name, mobile:"91000000"+(10+i), city, share, notes:"", active:true, at:iso(day(ago)) }));
  const names = ["Suresh Kulkarni","Meena Agarwal","Deepak Tiwari","Farhan Sheikh","Kavita Jain","Manoj Yadav","Rekha Soni","Harish Gupta","Nitin Bhatia","Seema Dubey","Rahul Pandey","Pallavi Deshmukh","Arvind Rawat","Sunita Mehta","Imran Khan","Gaurav Solanki","Divya Nair","Lalit Joshi","Prakash Verma","Shweta Kapoor","Ajay Thakur","Bharti Sethi","Yogesh Patil","Nandini Rao","Vivek Chaturvedi","Komal Bansal","Tarun Ahuja","Isha Goyal","Rajesh Mandloi","Preeti Sahu"];
  const cities = ["Indore","Bhopal","Ujjain","Dewas","Sehore","Jabalpur","Gwalior","Raipur","Pune","Nagpur"];
  const mixes = [["swing",1],["swing",3],["intraday",1],["intraday",1],["intraday",3],["options",1],["combo",1],["combo",3],["combo",6],["swing",1]];
  const orders = []; let k=0;
  const sources = [["DEMO01",14],["DEMO01-T01",9],["DEMO01-T02",6],["DEMO01-T03",5],["DEMO01-T04",2],["NEHA02",7],["AMIT03",5],["POOJA04",4],["KARAN05",3]];
  sources.forEach(([ref,n])=>{ for(let i=0;i<n;i++,k++){
    const [pid,months] = pick(mixes), plan = T.PLANS.find(p=>p.id===pid), inst = months===1 && r()<.3, pr = A.planPrice(plan, months, null, inst?"inst":"full");
    const ago = ref==="DEMO01-T04" ? Math.floor(r()*38) : Math.floor(Math.pow(r(),1.4)*145), at = iso(day(ago));
    const cancelled = r()<.06;
    orders.push({ id:"ORD-D"+String(1000+k), at, plan:pid, planName:plan.name, months, fee:pr.fee, payMode:pr.mode, autopay:inst?"UPI AutoPay":null, collectedNet:pr.payNowNet, scheduledNet:inst?pr.net-pr.payNowNet:0,
      schedule:pr.schedule.map(x=>({no:x.no,due:iso(new Date(+new Date(at)+x.inDays*864e5)),amount:x.amount,net:x.net,status:x.no===1||new Date(+new Date(at)+x.inDays*864e5)<now?"paid":"scheduled"})),
      couponCode:null, couponOff:0, net:pr.net, gst:pr.gst, total:pr.total, ref, name:names[k%names.length], city:pick(cities), mobileLast4:String(1000+Math.floor(r()*8999)), cancelled }); } });
  /* a few orders from today / this week so the dashboard never looks empty */
  orders.slice(0,3).forEach((o,i)=>{ o.at = iso(day(i)); o.cancelled=false; });
  const L = (name,mobile,city,plan,source,status,follow,notes,ago,owner)=>({ id:"L-D"+Math.random().toString(36).slice(2,7).toUpperCase(), partnerCode:"DEMO01", ownerCode:owner||"DEMO01", name,mobile,city,plan,source,status,follow:follow?ymd(day(-follow)):"",notes,at:iso(day(ago)) });
  const leads = [
    L("Mahesh Kothari","9811100011","Indore","Intraday Research","WhatsApp","Interested",0,"Wants a demo of how calls are sent",2),
    L("Sonal Agrawal","9811100012","Bhopal","Swing Research","Instagram","Contacted",1,"Working professional, will decide after salary",3),
    L("Dinesh Parmar","9811100013","Dewas","Complete Combo","Referral","Link sent",0,"Link sent on WhatsApp, waiting for payment",1),
    L("Reena Choudhary","9811100014","Ujjain","Index Options","Reel","New",0,"",0),
    L("Tushar Bhargava","9811100015","Indore","Intraday Research","Checkout drop-off","Left checkout",0,"Left checkout — at payment step",0),
    L("Aarti Singhal","9811100016","Indore","","Walk-in","Not interested",0,"Not looking right now",9),
    L("Naveen Bisht","9811100017","Bhopal","Swing Research","WhatsApp","Contacted",2,"Asked about refund policy, explained 5-day free-look",4),
    L("Jyoti Pawar","9811100018","Dewas","Intraday Research","Team","Interested",-1,"Call back tomorrow evening",5,"DEMO01-T02"),
    L("Hemant Rajput","9811100019","Ujjain","Complete Combo","Team","New",0,"",1,"DEMO01-T03")];
  const payouts = [[2150,"UTR"+(380000+Math.floor(r()*9999))+"0",95],[3480,"UTR"+(390000+Math.floor(r()*9999))+"1",64],[4120,"UTR"+(400000+Math.floor(r()*9999))+"2",33],[2760,"UTR"+(410000+Math.floor(r()*9999))+"3",4]]
    .map(([amount,utr,ago])=>({ code:"DEMO01", amount, utr, at:iso(day(ago)) }));
  const m0 = new Date(now.getFullYear(), now.getMonth(), 1), m1 = new Date(now.getFullYear(), now.getMonth()+1, 0), nx = new Date(now.getFullYear(), now.getMonth()+1, 1), nx1 = new Date(now.getFullYear(), now.getMonth()+2, 0);
  const contests = [
    { id:"CON-D1", name:"December Sprint", desc:"Bring the most paying clients this month. Every tier reward is paid on top of your commission.", metric:"clients", start:ymd(m0), end:ymd(m1),
      tiers:[{target:5,reward:"₹1,000 bonus"},{target:10,reward:"₹2,500 bonus"},{target:15,reward:"₹5,000 bonus + trophy"}], rankPrizes:[{rank:1,reward:"₹10,000"},{rank:2,reward:"₹5,000"},{rank:3,reward:"₹2,500"}],
      terms:"Cancelled or refunded clients are not counted. TFD's decision is final.", status:"published", createdAt:iso(day(12)), winners:[], declared:false },
    { id:"CON-D2", name:"Combo Champions — next month", desc:"Sell the Complete Combo plan and win.", metric:"combo", start:ymd(nx), end:ymd(nx1), tiers:[{target:3,reward:"₹1,500 bonus"},{target:6,reward:"₹4,000 bonus"}],
      rankPrizes:[{rank:1,reward:"₹8,000"}], terms:"", status:"published", createdAt:iso(day(2)), winners:[], declared:false }];
  const st = A.store; st.set("tfd_partners",[P,...others]); st.set("tfd_team",team); st.set("tfd_orders",orders); st.set("tfd_leads",leads); st.set("tfd_payouts",payouts); st.set("tfd_contests",contests);
  st.set("tfd_abandoned",[]);
}
/* returns true when the credentials are the DEMO login; sets the demo tab flag and fills the sample data */
window.TFDDemo = { /* admin clicked "Open demo partner" a moment ago (flag valid 30 s, single use) */
  async fromAdmin(){ let t=0; try{ t=+localStorage.getItem("tfd_demo_go")||0; localStorage.removeItem("tfd_demo_go"); }catch(e){} if(!t||Date.now()-t>30000) return false;
    sessionStorage.setItem("tfd_demo_partner","1"); seed(); A.sess.set("tfd_partner_session",{id:"DEMO",at:Date.now()}); return true; },
  async try(id, pw){
  if(String(id).trim().toUpperCase()!=="DEMO" || await A.sha("DEMO:"+pw)!==DEMO_HASH) return false;
  sessionStorage.setItem("tfd_demo_partner","1"); seed(); A.sess.set("tfd_partner_session",{id:"DEMO",at:Date.now()}); return true; } };
})();
