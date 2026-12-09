// Race replay state. The server draws the chart at its final frame and embeds every saved frame and its positions;
// this script only moves things with CSS transforms (a paper curtain over the lines, end markers, labels) and updates
// numbers at saved checkpoints. About 30 seconds in all, stops at the last checkpoint, pauses off screen, and under
// reduced motion keeps the final frame until the viewer scrubs or presses play.
(() => {
  const fig = document.getElementById("race");
  const dataEl = document.getElementById("replay-data"), geoEl = document.getElementById("race-geo");
  if (!fig || !dataEl || !geoEl) return;
  const data = JSON.parse(dataEl.textContent), geo = JSON.parse(geoEl.textContent);
  const last = data.frames.length - 1;
  const svg = fig.querySelector("svg"), curtain = svg.querySelector(".curtain"), hit = svg.querySelector(".hit");
  const ends = [...svg.querySelectorAll(".end")], labs = [...svg.querySelectorAll(".lab")], vals = [...svg.querySelectorAll(".lab .v")];
  const tip = fig.querySelector(".tip");
  const box = document.querySelector(".transport");
  const range = box.querySelector('input[type="range"]'), playBtn = box.querySelector('[data-act="play"]');
  const label = document.getElementById("scrub-label");
  const lanes = [...document.querySelectorAll("#replay [data-live]")];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const STEP = Math.round(30000 / (last + 1));
  const utc = (t) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
  let i = last, timer = null, playing = false, autoPaused = false, started = false;

  function show(j) {
    i = j;
    const f = data.frames[j], x = geo.x[j];
    curtain.style.transform = `translateX(${x + 2 - geo.plotLeft}px)`;
    ends.forEach((e, t) => { e.style.transform = `translate(${x}px,${geo.y[j][t]}px)`; });
    labs.forEach((e, t) => { e.style.transform = `translate(${x + 9}px,${geo.ly[j][t]}px)`; });
    vals.forEach((v, t) => { v.textContent = f.s[t]; });
    lanes.forEach((el) => { el.textContent = f.s[Number(el.dataset.live)]; });
    range.value = String(j);
    label.textContent = `Checkpoint ${f.k} of ${data.n}, ${utc(f.t)}${j === last ? ": final" : ""}`;
  }
  function setPlaying(on) {
    playing = on;
    playBtn.setAttribute("aria-label", on ? "Pause replay" : "Play replay");
    playBtn.querySelector("i").className = `fa-solid ${on ? "fa-pause" : "fa-play"}`;
  }
  function stop() { clearTimeout(timer); timer = null; setPlaying(false); }
  function tick() {
    if (i >= last) return stop(); // stop condition: the last saved checkpoint
    show(i + 1);
    timer = i >= last ? (stop(), null) : setTimeout(tick, STEP);
  }
  function play() {
    started = true;
    if (i >= last) show(0);
    setPlaying(true);
    clearTimeout(timer);
    timer = setTimeout(tick, STEP);
  }

  playBtn.addEventListener("click", () => (playing ? stop() : play()));
  box.querySelector('[data-act="restart"]').addEventListener("click", () => { stop(); show(0); play(); });
  box.querySelector('[data-act="end"]').addEventListener("click", () => { stop(); show(last); });
  range.addEventListener("input", () => { stop(); started = true; show(Number(range.value)); });

  // play once when the chart is first seen, pause while it is off screen
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          if (!started && !reduce.matches) play();
          else if (autoPaused) { autoPaused = false; play(); }
        } else if (playing) { autoPaused = true; stop(); }
      }
    }, { threshold: 0.5 }).observe(svg);
  }

  // tap tooltip: team, checkpoint and score of the nearest saved point already shown
  let tipTimer = null;
  hit.addEventListener("click", (ev) => {
    const r = svg.getBoundingClientRect(), k = geo.width / r.width;
    const px = (ev.clientX - r.left) * k, py = (ev.clientY - r.top) * k;
    let j = 0;
    for (let q = 0; q <= i; q++) if (Math.abs(geo.x[q] - px) < Math.abs(geo.x[j] - px)) j = q;
    let t = 0;
    geo.y[j].forEach((y, q) => { if (Math.abs(y - py) < Math.abs(geo.y[j][t] - py)) t = q; });
    const f = data.frames[j];
    tip.textContent = `${data.teams[t]}, checkpoint ${f.k}: score ${f.s[t]}`;
    tip.hidden = false;
    const bw = fig.querySelector(".chart-box").clientWidth, tw = tip.offsetWidth;
    const left = Math.min(Math.max(0, geo.x[j] / k - tw / 2), bw - tw), top = Math.max(0, geo.y[j][t] / k - 40);
    tip.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { tip.hidden = true; }, 4000);
  });

  show(last);
})();
