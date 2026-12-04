/* TFD visual effects: scroll progress, background particles, hero mandala + rising arrow,
   count-up numbers, story-chapter highlighting. Pure decoration — no data, no network. */
(function(){
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var D = document;

  /* ---------- scroll progress bar ---------- */
  var bar = D.createElement("div"); bar.className = "progress"; D.body.appendChild(bar);
  function prog(){ var h = D.documentElement; var m = h.scrollHeight - h.clientHeight; bar.style.width = (m > 0 ? (h.scrollTop / m) * 100 : 0) + "%"; }
  addEventListener("scroll", prog, {passive:true}); prog();

  /* ---------- mandala (lotus petals, gold line art) ---------- */
  function mandala(){
    var s = '<svg viewBox="-200 -200 400 400" fill="none" stroke="#F2C46D" stroke-width="1.1" xmlns="http://www.w3.org/2000/svg">';
    var rings = [[190,24,.9],[160,20,.8],[128,16,.9],[96,12,1],[64,8,1]];
    rings.forEach(function(r){
      var R = r[0], n = r[1];
      s += '<circle r="' + R + '" stroke-dasharray="2 5" opacity=".5"/>';
      for (var i = 0; i < n; i++){
        var a = (360 / n) * i;
        var w = R * Math.PI / n * .9, L = R * .26;
        s += '<g transform="rotate(' + a + ')"><path d="M0 -' + R + ' C ' + w + ' -' + (R - L * .5) + ' ' + w + ' -' + (R - L) + ' 0 -' + (R - L * 1.25) + ' C -' + w + ' -' + (R - L) + ' -' + w + ' -' + (R - L * .5) + ' 0 -' + R + ' Z" opacity="' + r[2] + '"/></g>';
      }
    });
    s += '<circle r="26"/><circle r="12" fill="#C7102E" stroke="none" opacity=".8"/></svg>';
    return s;
  }
  var hero = D.querySelector(".hero");
  if (hero){
    var m1 = D.createElement("div"); m1.className = "mandala"; m1.innerHTML = mandala();
    var m2 = D.createElement("div"); m2.className = "mandala two"; m2.innerHTML = mandala();
    hero.insertBefore(m2, hero.firstChild); hero.insertBefore(m1, hero.firstChild);
    /* rising arrow echoing the TFD logo */
    var ar = D.createElement("div"); ar.className = "hero-arrow";
    ar.innerHTML = '<svg viewBox="0 0 1200 300" preserveAspectRatio="none"><defs><linearGradient id="gA" x1="0" x2="1"><stop offset="0" stop-color="#024398" stop-opacity="0"/><stop offset=".5" stop-color="#E9A23B"/><stop offset="1" stop-color="#C7102E"/></linearGradient></defs>' +
      '<path class="a-line" d="M0 270 L130 240 L230 255 L360 190 L470 210 L610 140 L720 160 L860 90 L960 110 L1120 30" fill="none" stroke="url(#gA)" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path class="a-head" d="M1085 22 L1150 18 L1135 78 L1118 52 L1090 60 Z" fill="#C7102E"/></svg>';
    hero.insertBefore(ar, hero.firstChild);
  }

  /* ---------- background particles: golden embers + faint ₹ ---------- */
  var cv;
  if (D.body.hasAttribute("data-fx") && !reduce){
    cv = D.createElement("canvas"); cv.id = "fx"; D.body.insertBefore(cv, D.body.firstChild);
    var ctx = cv.getContext("2d"), W, H, dpr = Math.min(devicePixelRatio || 1, 2), P = [];
    function size(){ W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr,0,0,dpr,0,0); }
    size(); addEventListener("resize", size);
    var N = W < 700 ? 22 : 44;
    function mk(init){
      var rupee = Math.random() < .16;
      return { x: Math.random() * W, y: init ? Math.random() * H : H + 20, r: rupee ? 10 + Math.random() * 10 : 1 + Math.random() * 2.4,
        vy: .15 + Math.random() * .45, ph: Math.random() * 6.28, sw: .3 + Math.random() * .8, a: .12 + Math.random() * .3, rupee: rupee,
        c: Math.random() < .7 ? "233,162,59" : "199,16,46" };
    }
    for (var i = 0; i < N; i++) P.push(mk(true));
    var running = true;
    D.addEventListener("visibilitychange", function(){ running = !D.hidden; if (running) loop(); });
    function loop(){
      if (!running) return;
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < P.length; i++){
        var p = P[i]; p.y -= p.vy; p.ph += .01; p.x += Math.sin(p.ph) * p.sw;
        if (p.y < -30){ P[i] = mk(false); continue; }
        var fade = Math.min(1, (H - p.y) / 120, p.y / 120 + .2);
        ctx.globalAlpha = Math.max(0, p.a * fade);
        if (p.rupee){ ctx.font = "600 " + p.r * 2 + "px Georgia,serif"; ctx.fillStyle = "rgba(" + p.c + ",1)"; ctx.fillText("₹", p.x, p.y); }
        else { var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.2); g.addColorStop(0, "rgba(" + p.c + ",1)"); g.addColorStop(1, "rgba(" + p.c + ",0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3.2, 0, 6.283); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(loop);
    }
    loop();
  }

  /* ---------- count-up numbers: <span data-count="9" data-suffix=" / 10"> ---------- */
  var cnt = D.querySelectorAll("[data-count]");
  if (cnt.length){
    var io = new IntersectionObserver(function(es){
      es.forEach(function(e){
        if (!e.isIntersecting) return; io.unobserve(e.target);
        var el = e.target, to = parseFloat(el.dataset.count), dec = (el.dataset.count.split(".")[1] || "").length, suf = el.dataset.suffix || "", t0 = performance.now(), dur = 1500;
        if (reduce){ el.textContent = to.toFixed(dec) + suf; return; }
        (function step(t){ var k = Math.min(1, (t - t0) / dur), v = to * (1 - Math.pow(1 - k, 3)); el.textContent = v.toFixed(dec) + suf; if (k < 1) requestAnimationFrame(step); })(t0);
      });
    }, {threshold:.5});
    cnt.forEach(function(el){ io.observe(el); });
  }

  /* ---------- story chapters: fill line + highlight current chapter ---------- */
  var chs = D.querySelector(".chapters");
  if (chs){
    var fill = chs.querySelector(".fill"), items = [].slice.call(chs.querySelectorAll(".chap"));
    function story(){
      var r = chs.getBoundingClientRect(), vh = innerHeight, mid = vh * .55;
      var pct = Math.max(0, Math.min(1, (mid - r.top) / r.height));
      fill.style.height = (pct * (r.height - 16)) + "px";
      items.forEach(function(it){ var b = it.getBoundingClientRect(); it.classList.toggle("on", b.top < mid && b.bottom > vh * .2 || b.top < mid && b.top > 0); });
    }
    addEventListener("scroll", story, {passive:true}); addEventListener("resize", story); story();
  }
})();
