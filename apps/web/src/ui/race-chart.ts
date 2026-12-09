// Race chart: one line per team over the 24 checkpoints, from the replay's saved frames only (no interpolated values).
// Teams differ by colour, dash pattern, end marker and icon. The server draws the final frame, so the chart is complete
// without script and under reduced motion; replay.js steps it by moving a paper "curtain" and the end markers and
// labels with CSS transforms only. All positions are computed here and embedded for the script.
import type { Replay } from "../replay.ts";
import { TEAMS } from "../state.ts";
import { esc, score2 } from "./format.ts";

const W = 360, H = 240;
const PL = 40, PR = W - 104, PT = 12, PB = H - 40; // plot box; the right margin holds the direct labels
const LABEL_GAP = 14;

/** Font Awesome solid glyphs for the four team icons (same icons as the HTML, drawn as SVG text). */
const GLYPH: Record<string, string> = { vault: "\uf19c", trend: "\ue098", micro: "\uf51e", fade: "\ue097" };

function niceStep(span: number, target = 4) {
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

/** Spread label positions so no two are closer than LABEL_GAP, staying inside the plot height. */
function spread(ys: number[]): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let j = 1; j < order.length; j++) order[j].y = Math.max(order[j].y, order[j - 1].y + LABEL_GAP);
  const over = order[order.length - 1].y - (PB + 4);
  if (over > 0) for (const o of order) o.y -= over;
  for (let j = order.length - 2; j >= 0; j--) order[j].y = Math.min(order[j].y, order[j + 1].y - LABEL_GAP);
  const out: number[] = [];
  for (const o of order) out[o.i] = Math.round(o.y * 10) / 10;
  return out;
}

export type ChartGeo = {
  /** per frame: x of its checkpoint, y of each team's point, label y of each team */
  x: number[]; y: number[][]; ly: number[][];
  plotLeft: number; plotRight: number; width: number;
};

export function chartGeometry(r: Replay) {
  const n = r.checkpoints;
  const vals = r.frames.flatMap((f) => f.scores.map((s) => Number(s) / 1e6));
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const sx = (k: number) => Math.round((PL + ((k - 1) / (n - 1)) * (PR - PL)) * 10) / 10;
  const sy = (v: number) => Math.round((PT + ((hi - v) / (hi - lo)) * (PB - PT)) * 10) / 10;
  const geo: ChartGeo = {
    x: r.frames.map((f) => sx(f.k)),
    y: r.frames.map((f) => f.scores.map((s) => sy(Number(s) / 1e6))),
    ly: [], plotLeft: PL, plotRight: PR, width: W,
  };
  geo.ly = geo.y.map(spread);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { geo, sx, sy, ticks, n };
}

const marker = (key: string) =>
  key === "vault" ? `<circle r="4.5"/>` :
  key === "trend" ? `<rect x="-4" y="-4" width="8" height="8"/>` :
  key === "micro" ? `<path d="M0,-5 L5,4 L-5,4 Z"/>` :
  `<path d="M0,-5.5 L5.5,0 L0,5.5 L-5.5,0 Z"/>`;

export function RaceChart(r: Replay) {
  const { geo, sx, sy, ticks, n } = chartGeometry(r);
  const last = r.frames.length - 1;
  const teams = r.teams.map((name, i) => ({ ...TEAMS[i], name, i }));
  const lines = teams.map((t) => `<path class="ln" data-team="${t.key}" d="${r.frames.map((f, j) => `${j ? "L" : "M"}${geo.x[j]},${geo.y[j][t.i]}`).join(" ")}"/>`).join("");
  const grid = ticks.map((v) => `<line class="${v === 0 ? "zero" : "grid"}" x1="${PL}" x2="${PR}" y1="${sy(v)}" y2="${sy(v)}"/><text class="tick" x="${PL - 6}" y="${sy(v) + 4}" text-anchor="end">${v.toFixed(Math.abs(step(ticks)) < 1 ? 1 : 0)}</text>`).join("");
  const xt = [1, 6, 12, 18, n].map((k) => `<text class="tick" x="${sx(k)}" y="${PB + 16}" text-anchor="middle">${k}</text>`).join("");
  const ends = teams.map((t) => `<g class="end" data-team="${t.key}" style="transform:translate(${geo.x[last]}px,${geo.y[last][t.i]}px)">${marker(t.key)}</g>`).join("");
  const labels = teams.map((t) => `<g class="lab" data-team="${t.key}" style="transform:translate(${geo.x[last] + 9}px,${geo.ly[last][t.i]}px)"><text class="glyph" y="4">${GLYPH[t.key]}</text><text class="name" x="16" y="4"><tspan>${esc(t.short)}</tspan> <tspan class="v" data-i="${t.i}">${score2(r.frames[last].scores[t.i])}</tspan></text></g>`).join("");
  const summary = teams.map((t) => `${t.name} ${score2(r.frames[last].scores[t.i])}`).join(", ");
  return `<figure class="race" id="race">
<figcaption><h3>Score if the race ended here <span class="unit">(risk-scaled return, %)</span></h3>
<p class="fine">Computed at each saved checkpoint from the published prices with the code that settled the round. Scores start at checkpoint 3: each score averages the last 3 checkpoints. Tap the chart for values.</p></figcaption>
<div class="chart-box">
<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Race chart, final scores: ${esc(summary)}">
<g class="lines">${lines}</g>
<rect class="curtain" x="${PL}" y="0" width="${W - PL}" height="${PB + 2}" style="transform:translateX(${W - PL}px)"/>
<g class="axes">${grid}<line class="axis" x1="${PL}" x2="${PL}" y1="${PT}" y2="${PB}"/>${xt}
<text class="title" transform="translate(11,${(PT + PB) / 2}) rotate(-90)" text-anchor="middle">Score</text>
<text class="title" x="${(PL + PR) / 2}" y="${H - 4}" text-anchor="middle">Checkpoint (5 minutes apart)</text></g>
<g class="ends">${ends}</g>
<g class="labs">${labels}</g>
<rect class="hit" x="${PL}" y="${PT}" width="${PR - PL}" height="${PB - PT}"/>
</svg>
<div class="tip num" role="status" aria-live="polite" hidden></div>
</div>
<script type="application/json" id="race-geo">${JSON.stringify(geo).replace(/</g, "\\u003c")}</script>
</figure>`;
}

function step(t: number[]) { return t.length > 1 ? t[1] - t[0] : 1; }
