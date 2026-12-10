// Race Replay: chart card (8 of 12 columns) with a compact round picker, the chart, the transport below it, legend,
// final breakdown and the settlement check at checkpoint 24; the checkpoint inspector beside it (4 of 12). Defaults to
// the latest round; the picker lists only rounds whose last checkpoint equals the settled score.
import type { Replay } from "../replay.ts";
import { COPY, PAGES, TERM } from "./copy.ts";
import { dayTime, esc, icon, json, score2, scoreLine, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { Legend, RaceChart } from "./race-chart.ts";
import { ReplayTransport } from "./replay-transport.ts";
import { FairnessInspector } from "./fairness-inspector.ts";
import { FinalBreakdown } from "./final-breakdown.ts";
import { SettlementCheck } from "./settlement-check.ts";
import { EdgeState } from "./edge-state.ts";

function Picker(rounds: { id: string; no: number; endTs: number }[], current: string) {
  if (!rounds.length) return "";
  return `<form class="picker" action="/replay" method="get">
<label class="sr-only" for="round-pick">${COPY.replay.pick}</label>
<select id="round-pick" name="round" class="num">${rounds.map((x) => `<option value="${esc(x.id)}"${x.id === current ? " selected" : ""}>#${x.no} · ${esc(dayTime(x.endTs))}</option>`).join("")}</select>
<button type="submit" class="mini-btn picker-go">${COPY.replay.pickGo}</button>
</form>`;
}

export function ReplayPage(site: Site, o: { cluster: string; programId: string; rounds: { id: string; no: number; endTs: number }[]; replay: Replay | null; latest: boolean; assets: string[][]; mddMode: string; autoplay: boolean }) {
  const r = o.replay;
  const meta = { path: o.latest || !r ? "/replay" : `/replay?round=${r.roundId}`, ...PAGES.replay, active: "replay" };
  if (!r) {
    return Layout(site, meta, { cluster: o.cluster, programId: o.programId, body: `<h1 class="sr-only">Race replay</h1><section class="card">
${EdgeState("no-replay", "No race with a winner has settled yet. The replay appears here once one does.", { label: "Read how scoring works", href: "/rules", icon: "fa-book-open" })}</section>` });
  }
  const inspected = r.winners[0] ?? 0;
  const last = r.frames[r.frames.length - 1];
  const edges: string[] = [];
  if (r.winners.length > 1) edges.push(EdgeState("tie", `Tie: ${r.winners.map((i) => r.teams[i]).join(" and ")} had exactly the same top score and share the points pro rata.`, { label: "Read the tie rule", href: "/rules#ties", icon: "fa-book-open" }));
  const data = { n: r.checkpoints, first: r.firstScored, teams: r.teams, frames: r.frames.map((f) => ({ k: f.k, t: f.t, s: f.scores.map(score2), tw: f.twap.map(Number), dd: f.mdd.map(Number), sc: f.scores.map((x) => Number(x) / 1e6), fx: f.scores.map((x, i) => scoreLine(f.kappa[i], f.core[i], f.bonus[i], x)) })), autoplay: o.autoplay };
  const no = r.no ?? 0;
  const body = `<h1 class="sr-only">Race replay, ${esc(COPY.roundNo(no))}</h1>
<div class="grid-12">
<section class="card col-8" aria-labelledby="race-h">
<div class="replay-head">
<div><h2 id="race-h" class="section-title">${icon("fa-chart-line")} ${esc(COPY.replay.title(no))}</h2>
<p class="section-note num">${esc(COPY.replay.span(utc(r.startTs), utc(r.endTs)))} · <span id="cp-badge" aria-live="polite">${esc(COPY.replay.checkpoint(r.checkpoints, r.checkpoints))}</span></p></div>
${Picker(o.rounds, r.roundId)}
</div>
${edges.join("")}
${RaceChart(r, inspected)}
${ReplayTransport(r)}
${Legend(r, inspected)}
<div id="at-final">
${FinalBreakdown(r)}
${SettlementCheck({ cluster: o.cluster, roundId: r.roundId, settlementHash: r.settlementHash, settleSig: r.settleSig, replay: r, site: site.url })}
</div>
<p class="fine" id="not-final" hidden>The final breakdown and the result check appear at checkpoint ${r.checkpoints}.</p>
</section>
<div class="col-4">${FairnessInspector(r, { inspected, assets: o.assets, mddMode: o.mddMode })}</div>
</div>
<script type="application/json" id="replay-data">${json({ ...data, inspected, final: last.scores.map(score2) })}</script>`;
  return Layout(site, meta, {
    cluster: o.cluster, programId: o.programId, body,
    scripts: `<script type="module" src="/check.js?v=${site.v["check.js"]}"></script>\n<script src="/replay.js?v=${site.v["replay.js"]}" defer></script>`,
  });
}
export { TERM };
