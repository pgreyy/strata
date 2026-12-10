// Race chart: one line per team over checkpoints 1 to 24, from the replay's saved frames only (no interpolated values).
// Teams differ by colour, dash pattern, end marker, icon and name. The chart is drawn at four widths so its text never
// renders below 11px; a container query shows the one that fits, shrinking the plot rather than the text. The server
// draws the final frame, so the chart is complete without script; replay.js moves a curtain, the cursor, the end markers
// and the labels with CSS transforms only. Colours come from CSS variables, so a theme switch needs no re-render.
import type { Replay } from "../replay.ts";
import { COPY, TEAMS } from "./copy.ts";
import { esc, json, score2 } from "./format.ts";

/** Font Awesome solid glyphs for the four team icons (same icons as the HTML, drawn as SVG text). */
const GLYPH: Record<string, string> = { vault: "", trend: "", micro: "", fade: "" };
const LABEL_W = 124, LABEL_GAP = 17;

export const VARIANTS = [
  { w: 300, h: 270 }, { w: 420, h: 300 }, { w: 600, h: 330 }, { w: 840, h: 370 }, { w: 1200, h: 400 }, { w: 1600, h: 440 },
];

function niceStep(span: number, target = 5) {
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

function spread(ys: number[], top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let j = 1; j < order.length; j++) order[j].y = Math.max(order[j].y, order[j - 1].y + LABEL_GAP);
  const over = order[order.length - 1].y - bottom;
  if (over > 0) for (const o of order) o.y -= over;
  for (let j = order.length - 2; j >= 0; j--) order[j].y = Math.min(order[j].y, order[j + 1].y - LABEL_GAP);
  const under = top - order[0].y;
  if (under > 0) for (const o of order) o.y += under;
  const out: number[] = [];
  for (const o of order) out[o.i] = Math.round(o.y * 10) / 10;
  return out;
}

/** Score range of the whole round, shared by every variant and by the inspector gauge. */
export function scoreRange(r: Replay) {
  const vals = r.frames.flatMap((f) => f.scores.map((s) => Number(s) / 1e6));
  return { min: Math.min(...vals), max: Math.max(...vals) };
}

export type ChartGeo = { w: number; pl: number; pr: number; cx: number[]; y: number[][]; ly: number[][] };

function variant(r: Replay, w: number, h: number, inspected: number) {
  const n = r.checkpoints, pl = 40, pr = w - LABEL_W, pt = 14, pb = h - 44;
  const { min, max } = scoreRange(r);
  let lo = Math.min(0, min), hi = Math.max(0, max);
  if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
  const step = niceStep(hi - lo, w < 400 ? 4 : 5);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const sx = (k: number) => Math.round((pl + ((k - 1) / (n - 1)) * (pr - pl)) * 10) / 10;
  const sy = (v: number) => Math.round((pt + ((hi - v) / (hi - lo)) * (pb - pt)) * 10) / 10;
  const cx = Array.from({ length: n }, (_, i) => sx(i + 1));
  const y = r.frames.map((f) => f.scores.map((s) => sy(Number(s) / 1e6)));
  const geo: ChartGeo = { w, pl, pr, cx, y, ly: y.map((ys) => spread(ys, pt + 4, pb + 4)) };
  const last = r.frames.length - 1, kx = (j: number) => sx(r.frames[j].k);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  const dec = step < 1 ? (step < 0.1 ? 2 : 1) : 0;
  const grid = ticks.map((v) => `<line class="${Math.abs(v) < 1e-9 ? "zero" : "grid"}" x1="${pl}" x2="${pr}" y1="${sy(v)}" y2="${sy(v)}"/><text class="tick" x="${pl - 6}" y="${sy(v) + 4}" text-anchor="end">${v.toFixed(dec)}</text>`).join("");
  const xs = w < 400 ? [1, 8, 16, n] : [1, 6, 12, 18, n];
  const xt = xs.map((k) => `<text class="tick" x="${sx(k)}" y="${pb + 17}" text-anchor="middle">${k}</text>`).join("");
  const teams = r.teams.map((name, i) => ({ ...TEAMS[i], name, i }));
  const lines = teams.map((t) => `<path class="ln${t.i === inspected ? " sel" : ""}" data-team="${t.key}" d="${r.frames.map((_, j) => `${j ? "L" : "M"}${kx(j)},${y[j][t.i]}`).join(" ")}"/>`).join("");
  const marker = (key: string) =>
    key === "vault" ? `<circle r="5"/>` : key === "trend" ? `<rect x="-4.5" y="-4.5" width="9" height="9" rx="1.5"/>` :
    key === "micro" ? `<path d="M0,-6 L5.5,4.5 L-5.5,4.5 Z"/>` : `<path d="M0,-6 L6,0 L0,6 L-6,0 Z"/>`;
  const ends = teams.map((t) => `<g class="end" data-team="${t.key}" style="transform:translate(${kx(last)}px,${y[last][t.i]}px)">${marker(t.key)}</g>`).join("");
  const labs = teams.map((t) => `<g class="lab" data-team="${t.key}" data-i="${t.i}" style="transform:translate(${kx(last) + 11}px,${geo.ly[last][t.i]}px)"><text class="glyph" y="4.5">${GLYPH[t.key]}</text><text class="name" x="17" y="4.5">${esc(t.short)} <tspan class="v">${score2(r.frames[last].scores[t.i])}</tspan></text></g>`).join("");
  return { geo, svg: `<svg class="chart" data-w="${w}" viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">
<g class="axes">${grid}${xt}
<text class="title" transform="translate(12,${(pt + pb) / 2}) rotate(-90)" text-anchor="middle">${COPY.chart.axisY}</text>
<text class="title" x="${(pl + pr) / 2}" y="${h - 6}" text-anchor="middle">${COPY.chart.axisX}${w < 400 ? "" : ", 5 minutes apart"}</text></g>
<g class="lines">${lines}</g>
<rect class="curtain" x="${pl}" y="0" width="${w - pl}" height="${pb + 1}" style="transform:translateX(${w - pl}px)"/>
<line class="cursor" x1="0" x2="0" y1="${pt}" y2="${pb}" style="transform:translateX(${cx[n - 1]}px)"/>
<g class="ends">${ends}</g>
<g class="labs">${labs}</g>
<rect class="hit" x="${pl - 6}" y="${pt}" width="${pr - pl + 12}" height="${pb - pt}"/>
</svg>` };
}

export function RaceChart(r: Replay, inspected: number) {
  const last = r.frames[r.frames.length - 1];
  const vs = VARIANTS.map((v) => variant(r, v.w, v.h, inspected));
  const summary = r.teams.map((n, i) => `${n} ${score2(last.scores[i])}`).join(", ");
  return `<figure class="race" id="race">
<div class="chart-stage"><div class="chart-box" role="img" aria-label="Race chart, score at each checkpoint. Final scores: ${esc(summary)}">
${vs.map((v) => v.svg).join("\n")}
<div class="tip num" role="status" aria-live="polite" hidden></div>
</div></div>
<script type="application/json" id="race-geo">${json(vs.map((v) => v.geo))}</script>
</figure>`;
}

/** Legend pills: marker swatch and name; selecting one inspects that team. */
export function Legend(r: Replay, inspected: number) {
  return `<div class="legend-bar"><div class="legend-items" role="group" aria-label="Inspect a team">${r.teams.map((n, i) => `<button type="button" class="legend-pill" data-team="${TEAMS[i].key}" data-i="${i}" aria-pressed="${i === inspected}"><span class="swatch" aria-hidden="true"></span>${esc(n)}</button>`).join("")}</div>
<span class="section-note">${COPY.chart.legendNote}</span></div>`;
}
