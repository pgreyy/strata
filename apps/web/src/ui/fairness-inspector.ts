// Checkpoint inspector: the engine's own values for one team at the selected checkpoint (return, max drawdown so far,
// risk scale, score), a semicircle gauge normalised to this round's lowest and highest score, the live result of the
// in-browser check, and a full-width link to the settlement transaction. replay.js updates it per checkpoint.
import type { Replay } from "../replay.ts";
import { COPY, TEAMS, TERM } from "./copy.ts";
import { esc, explorer, icon, pct, pctAbs, score2, scoreLine } from "./format.ts";
import { scoreRange } from "./race-chart.ts";

const ARC = 267; // length of the r=85 semicircle

export function FairnessInspector(r: Replay, o: { inspected: number; assets: string[][]; mddMode: string }) {
  const i = o.inspected, last = r.frames[r.frames.length - 1], x = r.results[i];
  const { min, max } = scoreRange(r);
  const s = Number(last.scores[i]) / 1e6, norm = max > min ? (s - min) / (max - min) : 0.5;
  const leader = last.scores.map(Number).indexOf(Math.max(...last.scores.map(Number)));
  const line = scoreLine(last.kappa[i], last.core[i], last.bonus[i], last.scores[i]);
  const tx = r.settleSig ? explorer(r.cluster, "tx", r.settleSig) : "";
  return `<aside class="card inspector" aria-labelledby="insp-h">
<div>
<div class="section-head tight"><h2 id="insp-h" class="section-title">${icon("fa-gauge-high")} ${COPY.inspector.title}</h2><span class="badge" data-phase="settled" id="insp-leader">#1 ${esc(TEAMS[leader].short)}</span></div>
<p class="section-note" id="insp-note">Checkpoint <span class="num">${r.checkpoints}</span> of ${r.checkpoints}: final.</p>
<div class="gauge" title="${esc(COPY.inspector.gaugeTip)}">
<svg width="210" height="118" viewBox="0 0 210 118" aria-hidden="true"><path class="gauge-track" d="M 20 104 A 85 85 0 0 1 190 104"/><path class="gauge-arc" data-team="${TEAMS[i].key}" d="M 20 104 A 85 85 0 0 1 190 104" stroke-dasharray="${ARC}" stroke-dashoffset="${Math.round(ARC * (1 - norm))}"/></svg>
<p class="gauge-score num" id="insp-score">${score2(last.scores[i])}</p>
<p class="gauge-sub num" id="insp-sub">Return ${pct(x.twapReturn)} · Max drawdown ${pctAbs(x.mdd)}</p>
<p class="gauge-range num"><span>${min.toFixed(2)}</span><span class="sr-only"> to </span><span>${max.toFixed(2)}</span></p>
</div>
<div class="readout" data-team="${TEAMS[i].key}">
<p class="readout-row"><span>Inspected ${TERM.one}</span><b id="insp-team">${icon(TEAMS[i].icon)} ${esc(TEAMS[i].short)}</b></p>
<p class="readout-row"><span>Assets</span><span class="num" id="insp-assets">${esc(o.assets[i].join(" · "))}</span></p>
<p class="readout-row"><span>Risk scale</span><span class="num" id="insp-kappa">x${Number(x.kappa).toFixed(2)}</span></p>
<p class="readout-row score-row"><span>${COPY.inspector.score}</span><span class="score-line num"><span class="sl-long" id="insp-formula">${esc(line ?? score2(last.scores[i]))}</span><span class="sl-short" id="insp-score-short">${esc(score2(last.scores[i]))}</span></span><a class="how-link" id="insp-how" href="/rules#scoring"${line ? " hidden" : ""}>${COPY.inspector.howScores}</a></p>
<p class="readout-row"><span>On-chain parity</span><span class="badge" data-parity="${esc(r.roundId)}" data-state="idle">${COPY.inspector.parity.idle}</span></p>
</div>
</div>
${tx ? `<a class="btn btn-primary btn-block" href="${tx}">${icon("fa-link")} <span>Inspect Round #${r.no ?? ""} devnet settlement</span></a>` : ""}
<script type="application/json" id="insp-data">${JSON.stringify({ min, max, arc: ARC, assets: o.assets, kappa: r.results.map((x) => Number(x.kappa)), lambda: Number(r.lambdaDd), mddMode: o.mddMode }).replace(/</g, "\\u003c")}</script>
</aside>`;
}
