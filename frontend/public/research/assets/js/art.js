/* Inline SVG art (original illustrations). Use <span data-icon="name"> or <div data-art="name"> */
(function(){
const S = (inner, vb="0 0 48 48") => `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICON = {
  plan:    S('<rect x="6" y="9" width="36" height="30" rx="5"/><path d="M6 18h36M14 27h10M14 32h6"/><circle cx="34" cy="29" r="4"/>'),
  pay:     S('<rect x="5" y="11" width="38" height="26" rx="5"/><path d="M5 20h38M11 30h8"/><path d="M33 28l3 3 5-6" stroke-width="2.6"/>'),
  whatsapp:S('<path d="M10 38l2.5-8A15 15 0 1 1 18 35.5z"/><path d="M19 19c0 5 4 9 9 9l2-2-3-2-1.5 1c-1.5-.5-3-2-3.5-3.5l1-1.5-2-3z"/>'),
  bell:    S('<path d="M12 33V22a12 12 0 0 1 24 0v11l3 4H9z"/><path d="M20 41a4 4 0 0 0 8 0"/><path d="M24 6v3"/>'),
  broker:  S('<path d="M6 36l10-10 8 6 16-18"/><path d="M30 14h10v10"/><path d="M6 42h36"/>'),
  target:  S('<circle cx="22" cy="26" r="15"/><circle cx="22" cy="26" r="8"/><circle cx="22" cy="26" r="2"/><path d="M24 24l14-14M32 10h6v6"/>'),
  shield:  S('<path d="M24 5l16 6v12c0 10-7 17-16 20C15 40 8 33 8 23V11z"/><path d="M17 24l5 5 9-10"/>'),
  doc:     S('<path d="M12 5h17l9 9v29H12z"/><path d="M29 5v9h9M18 24h14M18 31h14M18 38h8"/>'),
  user:    S('<circle cx="24" cy="16" r="8"/><path d="M8 42c0-9 7-15 16-15s16 6 16 15"/>'),
  link:    S('<path d="M21 27a8 8 0 0 0 11 0l6-6a8 8 0 0 0-11-11l-3 3"/><path d="M27 21a8 8 0 0 0-11 0l-6 6a8 8 0 0 0 11 11l3-3"/>'),
  rupee:   S('<path d="M14 10h22M14 18h22M14 10c10 0 14 4 14 8s-4 8-14 8l14 14"/>'),
  bank:    S('<path d="M6 19L24 8l18 11z"/><path d="M10 22v14M19 22v14M29 22v14M38 22v14M6 40h36"/>'),
  card:    S('<rect x="6" y="10" width="36" height="28" rx="4"/><circle cx="17" cy="23" r="5"/><path d="M27 20h10M27 27h8M10 33h12"/>'),
  camera:  S('<path d="M7 16h8l3-5h12l3 5h8v22H7z"/><circle cx="24" cy="26" r="7"/>'),
  pen:     S('<path d="M9 39l3-10L33 8l7 7-21 21z"/><path d="M28 13l7 7"/>'),
  chart:   S('<path d="M7 40V8M7 40h34"/><rect x="13" y="24" width="5" height="12"/><rect x="23" y="16" width="5" height="20"/><rect x="33" y="10" width="5" height="26"/>'),
  swing:   S('<path d="M6 34c6-14 10-14 14-6s8 6 14-12 8-2 8-2"/><path d="M6 42h36"/>'),
  intraday:S('<circle cx="24" cy="25" r="16"/><path d="M24 14v11l7 4"/><path d="M19 5h10"/>'),
  options: S('<path d="M8 38V20M18 38V12M28 38V24M38 38V8"/><path d="M5 42h38"/>'),
  combo:   S('<rect x="6" y="6" width="16" height="16" rx="3"/><rect x="26" y="6" width="16" height="16" rx="3"/><rect x="6" y="26" width="16" height="16" rx="3"/><rect x="26" y="26" width="16" height="16" rx="3"/>'),
  check:   S('<path d="M10 25l9 9 19-21"/>'),
  lock:    S('<rect x="9" y="21" width="30" height="21" rx="4"/><path d="M15 21v-6a9 9 0 0 1 18 0v6"/><circle cx="24" cy="31" r="3"/>'),
  gift:    S('<rect x="6" y="18" width="36" height="8" rx="2"/><path d="M9 26v16h30V26M24 18v24"/><path d="M24 18c-6 0-10-3-8-7s8-1 8 7zM24 18c6 0 10-3 8-7s-8-1-8 7z"/>'),
  alert:   S('<path d="M24 6L4 41h40z"/><path d="M24 19v10M24 34v1"/>'),
  phone:   S('<rect x="13" y="4" width="22" height="40" rx="5"/><path d="M21 9h6M22 39h4"/>')
};

/* Flat illustration of a person (Indian skin tones, kurta) holding a phone */
function person({skin="#B97A4B", hair="#1A1410", shirt="#0E9F6E", scarf="", female=false, bg="#E8F6F0"}={}){
  const hairShape = female
    ? `<path d="M118 120c-8-40 12-62 42-62s50 22 42 62c0 22-6 40-10 50l-6-34c-12-6-30-6-42 0l-6 34c-4-10-20-28-20-50z" fill="${hair}"/>`
    : `<path d="M122 112c-4-34 14-50 38-50s42 16 38 50c-8-14-22-20-38-20s-30 6-38 20z" fill="${hair}"/>`;
  return `<svg viewBox="0 0 320 340" aria-hidden="true">
    <circle cx="160" cy="170" r="150" fill="${bg}"/>
    <path d="M70 340c0-70 40-110 90-110s90 40 90 110z" fill="${shirt}"/>
    <path d="M140 232l20 36 20-36" fill="#fff" opacity=".9"/>
    ${scarf?`<path d="M96 262c20 14 40 20 64 20s44-6 64-20l8 24c-22 16-46 24-72 24s-50-8-72-24z" fill="${scarf}"/>`:""}
    <rect x="144" y="196" width="32" height="40" rx="12" fill="${skin}"/>
    ${female?hairShape:""}
    <ellipse cx="160" cy="146" rx="42" ry="50" fill="${skin}"/>
    ${female?"":hairShape}
    <circle cx="144" cy="148" r="3.6" fill="#1b1b1b"/><circle cx="176" cy="148" r="3.6" fill="#1b1b1b"/>
    <path d="M148 172c8 8 16 8 24 0" stroke="#7a3b22" stroke-width="3.4" fill="none" stroke-linecap="round"/>
    ${female?`<circle cx="160" cy="130" r="2.8" fill="#C0392B"/>`:""}
    <rect x="198" y="226" width="54" height="84" rx="9" fill="#14233f" transform="rotate(12 225 268)"/>
    <rect x="203" y="234" width="44" height="64" rx="5" fill="#EFE7DC" transform="rotate(12 225 268)"/>
    <rect x="208" y="244" width="30" height="12" rx="4" fill="#fff" transform="rotate(12 225 268)"/>
    <rect x="208" y="262" width="34" height="12" rx="4" fill="#DCF8C6" transform="rotate(12 225 268)"/>
    <path d="M212 304c-12 2-30-2-40-14" stroke="${skin}" stroke-width="16" stroke-linecap="round" fill="none"/>
  </svg>`;
}

const ART = {
  traderM: () => person({skin:"#B97A4B", shirt:"#12294B", bg:"#E5EEF9"}),
  traderF: () => person({skin:"#C68A5B", shirt:"#C8962E", female:true, bg:"#FFF3DC"}),
  partnerM:() => person({skin:"#A8683C", shirt:"#0E9F6E", scarf:"#F59E0B", bg:"#E3F6EE"}),
  /* animated candlestick scene for hero background */
  candles: () => {
    const bars=[[20,60,30],[44,40,48],[68,52,24],[92,30,50],[116,44,36],[140,22,56],[164,36,40],[188,16,60],[212,28,44],[236,10,64]];
    return `<svg viewBox="0 0 270 110" preserveAspectRatio="none" aria-hidden="true">`+
      bars.map((b,i)=>`<g class="cndl" style="animation-delay:${i*.12}s"><line x1="${b[0]+6}" y1="${b[1]-8}" x2="${b[0]+6}" y2="${b[1]+b[2]+8}" stroke="${i%3==1?'#F87171':'#34D399'}" stroke-width="2"/><rect x="${b[0]}" y="${b[1]}" width="12" height="${b[2]}" rx="2" fill="${i%3==1?'#F87171':'#34D399'}"/></g>`).join("")+
      `<path class="trend" d="M10 90 L60 70 L100 76 L150 46 L200 40 L262 14" stroke="#FCD34D" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`;
  }
};

window.TFDArt = {
  icon: n => ICON[n] || "",
  hydrate(root=document){
    root.querySelectorAll("[data-icon]").forEach(el=>{ if(!el.dataset.done){ el.innerHTML = ICON[el.dataset.icon]||""; el.dataset.done=1; } });
    root.querySelectorAll("[data-art]").forEach(el=>{ if(!el.dataset.done){ const f=ART[el.dataset.art]; if(f) el.innerHTML=f(); el.dataset.done=1; } });
    /* Photo slots: drop a real photo at assets/img/<name> and it replaces the illustration automatically */
    root.querySelectorAll("[data-photo]").forEach(el=>{
      const img=new Image(); img.alt=el.dataset.alt||""; img.src="assets/img/"+el.dataset.photo;
      img.onload=()=>{ el.innerHTML=""; el.appendChild(img); el.classList.add("has-photo"); };
    });
  }
};
})();
