// Last Race Replay: chart card (8 of 12 columns) with transport, legend, final breakdown and the settlement check at
// checkpoint 24; the checkpoint inspector beside it (4 of 12). Any settled round with a winner can be replayed.
import type { Replay } from "../replay.ts";
import { COPY, PAGES, TERM } from "./copy.ts";
import { esc, icon, json, score2, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { Legend, RaceChart } from "./race-chart.ts";
import { ReplayTransport } from "./replay-transport.ts";
import { FairnessInspector } from "./fairness-inspector.ts";
import { FinalBreakdown } from "./final-breakdown.ts";
import { SettlementCheck } from "./settlement-check.ts";
import { EdgeState } from "./edge-state.ts";

export function ReplayPage(site: Site, o: { cluster: string; programId: string; replay: Replay | null; latest: boolean; assets: string[][]; mddMode: string; autoplay: boolean }) {
  const r = o.replay;
  const meta = { path: o.latest || !r ? "/replay" : `/replay?round=${r.roundId}`, ...PAGES.replay, active: "replay" };
  if (!r) {
    return Layout(site, meta, { cluster: o.cluster, programId: o.programId, body: `<h1 class="sr-only">Last race replay</h1><section class="card">
${EdgeState("no-replay", "No race with a winner has settled yet. The replay appears here once one does.", { label: "Read how scoring works", href: "/rules", icon: "fa-book-open" })}</section>` });
  }
  const inspected = r.winners[0] ?? 0;
  const last = r.frames[r.frames.length - 1];
  const edges: string[] = [];
  if (r.winners.length > 1) edges.push(EdgeState("tie", `Tie: ${r.winners.map((i) => r.teams[i]).join(" and ")} had exactly the same top score and share the points pro rata.`, { label: "Read the tie rule", href: "/rules#ties", icon: "fa-book-open" }));
  const missing = r.lanes.reduce((a, l) => a + l.missing, 0);
  if (missing) edges.push(EdgeState("missing", `${missing} saved checkpoint ${missing === 1 ? "price was" : "prices were"} missing in this race. Each was carried forward and the steps touching it count as no change.`, { label: "Open settled.json", href: `/rounds/${r.roundId}/settled.json`, icon: "fa-file-lines" }));
  const frozen = r.lanes.flatMap((l) => l.assets.filter((a) => a.frozen).map((a) => a.symbol));
  if (frozen.length) edges.push(EdgeState("drained", `${frozen.join(", ")}: excluded, drained pool. Counted as no change for the whole race.`, { label: "Read the drained pool rule", href: "/rules#missing", icon: "fa-book-open" }));
  const data = { n: r.checkpoints, first: r.firstScored, teams: r.teams, frames: r.frames.map((f) => ({ k: f.k, t: f.t, s: f.scores.map(score2), tw: f.twap.map(Number), dd: f.mdd.map(Number), sc: f.scores.map((x) => Number(x) / 1e6) })), autoplay: o.autoplay };
  const body = `<h1 class="sr-only">Race replay, Round ${esc(r.roundId)}</h1>
<div class="grid-12">
<section class="card col-8" aria-labelledby="race-h">
<div class="section-head"><div>
<h2 id="race-h" class="section-title">${icon("fa-chart-line")} ${o.latest ? "Last race" : "Race"}: Round <span class="num">${esc(r.roundId)}</span></h2>
<p class="section-note">${COPY.chart.caption}, ${utc(r.startTs)} to ${utc(r.endTs)}. Score if the race ended at each checkpoint, recomputed from the saved CoinGecko prices with the code that settled the round. ${COPY.chart.startsAt3}</p>
</div><p class="cp-badge num" id="cp-badge" aria-live="polite">Checkpoint ${r.checkpoints} / ${r.checkpoints}</p></div>
${ReplayTransport(r)}
${edges.join("")}
${RaceChart(r, inspected)}
${Legend(r, inspected)}
<div id="at-final">
${FinalBreakdown(r)}
${SettlementCheck({ cluster: o.cluster, roundId: r.roundId, settlementHash: r.settlementHash, settleSig: r.settleSig, replay: r })}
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
