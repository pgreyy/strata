// Race Replay: chart card (8 of 12 columns) with a compact round picker, the chart, the transport below it, legend,
// final breakdown and the settlement check at checkpoint 24; the checkpoint inspector beside it (4 of 12). Defaults to
// the latest round; the picker lists only rounds whose last checkpoint equals the settled score.
import type { Replay } from "../replay.ts";
import { COPY, PAGES, SEARCH, TERM } from "./copy.ts";
import { dayTime, esc, icon, json, score2, scoreLine, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { Legend, RaceChart } from "./race-chart.ts";
import { ReplayTransport } from "./replay-transport.ts";
import { FairnessInspector } from "./fairness-inspector.ts";
import { FinalBreakdown } from "./final-breakdown.ts";
import { SettlementCheck } from "./settlement-check.ts";
import { EdgeState } from "./edge-state.ts";

type PickRound = { id: string; no: number; endTs: number; winners: string };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Search words for one race's end date (UTC): "2026-12-10", "dec 10", "10 dec", "december 10", "10 december". */
function dateKeys(t: number) {
  const d = new Date(t * 1000), m = MONTHS[d.getUTCMonth()], day = d.getUTCDate();
  return [d.toISOString().slice(0, 10), `${m.slice(0, 3)} ${day}`, `${day} ${m.slice(0, 3)}`, `${m} ${day}`, `${day} ${m}`];
}

/** Race search: a combobox over the settled races with saved prices (newest first). Without script, a plain list of
 *  links. Selecting a race loads /replay?round=<id>. */
function Picker(rounds: PickRound[], current: string) {
  if (!rounds.length) return "";
  const cur = rounds.find((x) => x.id === current);
  const data = rounds.map((x) => ({ id: x.id, no: x.no, label: `#${x.no}`, date: dayTime(x.endTs), won: SEARCH.won(x.winners), keys: dateKeys(x.endTs) }));
  return `<div class="race-search" role="search">
<label class="sr-only" for="race-q">${SEARCH.label}</label>
<input id="race-q" class="race-q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="race-results" autocomplete="off" spellcheck="false" placeholder="${esc(SEARCH.placeholder)}" value="${cur ? `#${cur.no}` : ""}">
<ul id="race-results" class="race-results" role="listbox" aria-label="${SEARCH.label}" hidden></ul>
<p class="sr-only" id="race-count" aria-live="polite"></p>
<noscript><ul class="race-links">${rounds.slice(0, 12).map((x) => `<li><a href="/replay?round=${esc(x.id)}">#${x.no} · ${esc(dayTime(x.endTs))}</a></li>`).join("")}</ul></noscript>
<script type="application/json" id="race-index">${json({ races: data, text: { recent: SEARCH.recent, none: SEARCH.none, count1: SEARCH.count(1), countN: SEARCH.count(2).replace("2", "{n}") } })}</script>
</div>`;
}

export function ReplayPage(site: Site, o: { cluster: string; programId: string; rounds: PickRound[]; replay: Replay | null; latest: boolean; assets: string[][]; mddMode: string; autoplay: boolean }) {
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
<div class="grid-12 replay-grid">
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
