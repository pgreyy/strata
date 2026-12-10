// Race replay. The server draws every chart variant at the final checkpoint and embeds every saved frame and position;
// this script only moves things with CSS transforms (curtain, cursor, end markers, labels), changes numbers, and keeps
// the inspector in step. At 1x a full replay takes about 30 seconds (1250 ms per checkpoint). Opens on the last
// checkpoint, play starts from checkpoint 1, stops at the last, pauses off screen. Reduced motion: no playback.
(() => {
  const dataEl = document.getElementById("replay-data"), geoEl = document.getElementById("race-geo"), inspEl = document.getElementById("insp-data");
  if (!dataEl || !geoEl || !inspEl) return;
  const D = JSON.parse(dataEl.textContent), G = JSON.parse(geoEl.textContent), I = JSON.parse(inspEl.textContent);
  const KEYS = ["vault", "trend", "micro", "fade"], ICONS = ["fa-building-columns", "fa-arrow-trend-up", "fa-coins", "fa-arrow-trend-down"];
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const n = D.n, first = D.first, STEP = 1250;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const svgs = $$("#race svg.chart").map((svg, v) => ({
    svg, g: G[v], curtain: $(".curtain", svg), cursor: $(".cursor", svg), ends: $$(".end", svg), labs: $$(".lab", svg), vals: $$(".lab .v", svg), lines: $$(".ln", svg), hit: $(".hit", svg),
  }));
  const box = $(".race-controls"), range = $('input[type="range"]', box), playBtn = $('[data-act="play"]', box), restartBtn = $('[data-act="restart"]', box);
  const badge = $("#cp-badge"), atFinal = $("#at-final"), notFinal = $("#not-final"), tip = $("#race .tip");
  const sign = (v, d = 2) => `${v > 0.00005 ? "+" : ""}${v.toFixed(d)}`;
  let c = n, team = D.inspected, speed = 1, timer = null, playing = false, autoPaused = false, started = false;

  function frameAt(k) { const j = k - first; return j >= 0 && j < D.frames.length ? j : -1; }

  function inspector() {
    const j = frameAt(c), t = team, f = D.frames[j];
    $("#insp-team").innerHTML = `<i class="fa-solid ${ICONS[t]}" aria-hidden="true"></i> ${D.teams[t]}`;
    $("#insp-team").parentElement.parentElement.dataset.team = KEYS[t];
    $("#insp-assets").textContent = I.assets[t].join(" · ");
    $("#insp-kappa").textContent = `x${I.kappa[t].toFixed(2)}`;
    const arc = $(".gauge-arc");
    arc.dataset.team = KEYS[t];
    $("#insp-note").textContent = j < 0 ? `Checkpoint ${c} of ${n}: scores start at checkpoint ${first}.` : `Checkpoint ${c} of ${n}${c === n ? ": final" : ""}.`;
    if (j < 0) {
      $("#insp-score").textContent = "n/a";
      $("#insp-sub").textContent = `Each score averages the last ${first} checkpoints`;
      $("#insp-formula").textContent = "";
      arc.setAttribute("stroke-dashoffset", String(I.arc));
    } else {
      const sc = f.sc[t], tw = f.tw[t] * 100, dd = f.dd[t] * 100, k = I.kappa[t];
      $("#insp-score").textContent = f.s[t];
      $("#insp-sub").textContent = `Return ${sign(tw)}% · Max drawdown ${dd.toFixed(2)}%`;
      const core = I.mddMode === "raw" ? k * tw - I.lambda * dd : k * (tw - I.lambda * dd);
      const bonus = sc - core;
      const expr = I.mddMode === "raw" ? `x${k.toFixed(2)} x ${sign(tw)}% - ${I.lambda} x ${dd.toFixed(2)}%` : `x${k.toFixed(2)} x (${sign(tw)}% - ${I.lambda} x ${dd.toFixed(2)}%)`;
      $("#insp-formula").textContent = `${expr}${Math.abs(bonus) > 0.0005 ? ` + ${bonus.toFixed(3)} bonus` : ""} = ${f.s[t]}`;
      const norm = I.max > I.min ? (sc - I.min) / (I.max - I.min) : 0.5;
      arc.setAttribute("stroke-dashoffset", String(Math.round(I.arc * (1 - norm))));
      const lead = f.sc.indexOf(Math.max(...f.sc));
      $("#insp-leader").textContent = `#1 ${D.teams[lead]}`;
    }
  }

  function show(k) {
    c = Math.max(1, Math.min(n, k));
    const j = frameAt(c);
    for (const s of svgs) {
      const x = s.g.cx[c - 1];
      s.curtain.style.transform = `translateX(${c === n ? s.g.w - s.g.pl : x + 2 - s.g.pl}px)`;
      s.cursor.style.transform = `translateX(${x}px)`;
      s.ends.forEach((e, t) => { if (j < 0) e.style.opacity = "0"; else { e.style.opacity = ""; e.style.transform = `translate(${x}px,${s.g.y[j][t]}px)`; } });
      s.labs.forEach((e, t) => { if (j < 0) e.style.opacity = "0"; else { e.style.opacity = ""; e.style.transform = `translate(${x + 11}px,${s.g.ly[j][t]}px)`; } });
      if (j >= 0) s.vals.forEach((v, t) => { v.textContent = D.frames[j].s[t]; });
    }
    range.value = String(c);
    range.setAttribute("aria-valuetext", `Checkpoint ${c} of ${n}`);
    badge.textContent = `Checkpoint ${c} / ${n}`;
    atFinal.hidden = c !== n; notFinal.hidden = c === n;
    inspector();
  }

  function select(t) {
    team = t;
    $$(".legend-pill").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.i) === t)));
    svgs.forEach((s) => s.lines.forEach((l, q) => l.classList.toggle("sel", q === t)));
    inspector();
  }

  function setPlaying(on) {
    playing = on;
    playBtn.setAttribute("aria-label", on ? "Pause replay" : "Play replay from checkpoint 1");
    $("i", playBtn).className = `fa-solid ${on ? "fa-pause" : "fa-play"}`;
  }
  function stop() { clearInterval(timer); timer = null; setPlaying(false); }
  function play(from) {
    if (reduce.matches) return;
    started = true;
    if (from !== undefined) show(from); else if (c >= n) show(1);
    setPlaying(true);
    clearInterval(timer);
    timer = setInterval(() => { if (c >= n) return stop(); show(c + 1); if (c >= n) stop(); }, Math.round(STEP / speed));
  }
  function motionPolicy() {
    playBtn.disabled = restartBtn.disabled = reduce.matches;
    playBtn.title = restartBtn.title = reduce.matches ? "Playback is off because your device asks for reduced motion. Use the slider." : "";
    if (reduce.matches) { stop(); show(n); }
  }
  reduce.addEventListener?.("change", motionPolicy);

  playBtn.addEventListener("click", () => (playing ? stop() : play()));
  restartBtn.addEventListener("click", () => { stop(); play(1); });
  $$(".speed", box).forEach((b) => b.addEventListener("click", () => {
    speed = Number(b.dataset.speed);
    $$(".speed", box).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    if (playing) play(c);
  }));
  range.addEventListener("input", () => { stop(); started = true; show(Number(range.value)); });
  $$(".legend-pill").forEach((b) => b.addEventListener("click", () => select(Number(b.dataset.i))));
  svgs.forEach((s) => s.labs.forEach((l) => l.addEventListener("click", () => select(Number(l.dataset.i)))));

  // hover zones: nearest checkpoint follows the pointer while paused; a tap or click also picks the nearest team
  let tipTimer = null;
  function nearest(s, ev) {
    const r = s.svg.getBoundingClientRect(), scale = s.g.w / r.width;
    const px = (ev.clientX - r.left) * scale, py = (ev.clientY - r.top) * scale;
    let k = 1;
    s.g.cx.forEach((x, q) => { if (Math.abs(x - px) < Math.abs(s.g.cx[k - 1] - px)) k = q + 1; });
    return { k, py, scale };
  }
  for (const s of svgs) {
    s.hit.addEventListener("pointermove", (ev) => { if (ev.pointerType === "mouse" && !playing) show(nearest(s, ev).k); });
    s.hit.addEventListener("click", (ev) => {
      stop();
      const { k, py, scale } = nearest(s, ev);
      show(k);
      const j = frameAt(k);
      if (j < 0) { tip.textContent = `Checkpoint ${k}: scores start at checkpoint ${first}`; }
      else {
        let t = 0;
        s.g.y[j].forEach((y, q) => { if (Math.abs(y - py) < Math.abs(s.g.y[j][t] - py)) t = q; });
        select(t);
        tip.textContent = `${D.teams[t]}, checkpoint ${k}: score ${D.frames[j].s[t]}`;
      }
      tip.hidden = false;
      const bw = s.svg.parentElement.clientWidth, tw = tip.offsetWidth;
      const x = s.g.cx[k - 1] / scale, y = j < 0 ? 10 : s.g.y[j][team] / scale;
      tip.style.transform = `translate(${Math.round(Math.min(Math.max(0, x - tw / 2), bw - tw))}px,${Math.round(Math.max(0, y - 40))}px)`;
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => { tip.hidden = true; }, 4000);
    });
  }

  // pause while off screen, resume when back; ?play=1 (from the toast) starts playback once visible
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          if (D.autoplay && !started && !reduce.matches) play(1);
          else if (autoPaused) { autoPaused = false; play(c); }
        } else if (playing) { autoPaused = true; stop(); }
      }
    }, { threshold: 0.4 }).observe($("#race"));
  }

  // on-chain parity in the inspector follows the "Check this result" run
  document.addEventListener("strata:check", (e) => {
    const { round, state } = e.detail;
    $$(`[data-parity="${round}"]`).forEach((el) => {
      el.dataset.state = state;
      el.textContent = { idle: "Not checked", running: "Checking", ok: "MATCH", bad: "Mismatch" }[state];
    });
  });

  motionPolicy();
  show(n);
})();
