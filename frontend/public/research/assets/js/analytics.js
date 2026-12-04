/* TFD Research Desk analytics — same GA4 properties as thefinancialdoctor.in (loaded when the browser is idle).
   Sends page views + a few conversion events. Never sends names, phone numbers, emails, PAN or bank details. */
(function(){
  var IDS=["G-BSMNKJ97HM","G-F41MQLQDID"];
  window.dataLayer=window.dataLayer||[];
  function gtag(){ window.dataLayer.push(arguments); }
  window.gtag=window.gtag||gtag;
  gtag("js",new Date());
  IDS.forEach(function(id){ gtag("config",id,{ page_title:document.title, content_group:"research_desk" }); });
  function load(){ var s=document.createElement("script"); s.async=true; s.src="https://www.googletagmanager.com/gtag/js?id="+IDS[0]; document.head.appendChild(s); }
  window.addEventListener("load",function(){ if("requestIdleCallback" in window) requestIdleCallback(load,{timeout:4000}); else setTimeout(load,1500); });
  window.TFDtrack=function(name,params){ try{ gtag("event",name,Object.assign({ site_section:"research_desk" },params||{})); }catch(e){} };
  /* automatic click tracking */
  document.addEventListener("click",function(e){
    var a=e.target.closest&&e.target.closest("a,button"); if(!a) return;
    var h=(a.getAttribute("href")||"").toLowerCase(), t=(a.textContent||"").trim().slice(0,40);
    if(h.indexOf("wa.me")>-1||h.indexOf("whatsapp.com")>-1) TFDtrack("whatsapp_click",{ link_text:t });
    else if(h.indexOf("checkout.html")>-1) TFDtrack("select_plan",{ link_text:t, link_url:h.split("?")[0] });
    else if(h.indexOf("partner-join.html")>-1) TFDtrack("partner_cta_click",{ link_text:t });
    else if(h.indexOf("mailto:")===0) TFDtrack("email_click",{ link_text:t });
  },true);
})();
