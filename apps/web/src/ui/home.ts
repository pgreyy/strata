// Home page: the live round, then the latest settled replay (chart, transport, lanes, breakdown, check), the racing
// round's provisional standings, any newer result, and the entry panel. All content is in the first HTML.
import type { PageState, RoundView } from "../state.ts";
import { TEAMS } from "../state.ts";
import { esc, icon, num, pct1, score2, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { RoundHeader } from "./round-header.ts";
import { RaceChart } from "./race-chart.ts";
import { ReplayTransport } from "./replay-transport.ts";
import { Lanes, TeamLane } from "./team-lane.ts";
import { FinalBreakdown } from "./final-breakdown.ts";
import { SettlementCheck } from "./settlement-check.ts";
import { EntryPanel } from "./entry-panel.ts";
import { EdgeState } from "./edge-state.ts";

const STALE_SEC = 300;

function liveEdges(s: PageState) {
  const out: string[] = [];
  if (!s.racing && !s.open) out.push(EdgeState("no-round", "No round is running or open right now. A new one is created within a minute.", { label: "Watch last race", href: "#replay", icon: "fa-play" }));
  if (s.racing) {
    const age = s.provisionalAt ? Math.floor((Date.now() - s.provisionalAt) / 1000) : null;
    if (age === null) out.push(EdgeState("stale", "Live prices are not available right now, so the provisional standings are empty. The final result does not depend on them.", { label: "Reload the page", href: "/", icon: "fa-rotate-right" }));
    else if (age > STALE_SEC) out.push(EdgeState("stale", `Live prices are ${Math.round(age / 60)} minutes old.`, { label: "Reload the page", href: "/", icon: "fa-rotate-right" }));
    const gone = s.racing.teams.flatMap((t) => t.assets.filter((a) => a.change === null && !a.excluded).map((a) => a.symbol));
    if (age !== null && gone.length) out.push(EdgeState("missing", `No live price for ${gone.join(", ")} right now. At settlement a missing checkpoint price is carried forward and counts as no change.`, { label: "Read the missing price rule", href: "/method#missing", icon: "fa-book" }));
  }
  return out.join("");
}

function result(names: string[], winnerPlayers: number, house: boolean, prize: number, perPoint: number) {
  const who = winnerPlayers === 0 ? "the house only" : `${winnerPlayers === 1 ? "1 player" : `${winnerPlayers} players`}${house ? " and the house" : ""}`;
  return `<p class="result">${icon("fa-trophy")} <b>${esc(names.join(" and "))} won.</b> Its backers (${who}) split ${num(prize)} points: ${num(perPoint)} points back for each point entered.</p>`;
}

function replaySection(s: PageState) {
  const r = s.replay;
  if (!r) return `<section id="replay" aria-labelledby="replay-h"><h2 id="replay-h">Last race replay</h2>
${EdgeState("no-replay", "No race with a winner has settled yet. The replay appears here once one does.", { label: "Read how scoring works", href: "/method", icon: "fa-book" })}</section>`;
  const last = r.frames[r.frames.length - 1];
  const lanes = Lanes(r.teams.map((name, i) => {
    const l = r.lanes[i], t = TEAMS[i];
    return TeamLane({
      key: t.key, icon: t.icon, name, idx: i, assetsLabel: `${name} price change over the race`,
      assets: l.assets.map((a) => ({ symbol: a.symbol, name: a.name, value: a.frozen ? "frozen" : pct1(a.change) })),
      entries: l.entries, pool: l.pool, house: l.house, winner: r.winners.includes(i),
      score: { label: "Score", value: score2(last.scores[i]), live: true },
    });
  }), "Teams in the replayed race");
  const edges: string[] = [];
  if (r.winners.length > 1) edges.push(EdgeState("tie", `Tie: ${r.winners.map((i) => r.teams[i]).join(" and ")} had exactly the same top score and share the points pro rata.`, { label: "Read the tie rule", href: "/method#ties", icon: "fa-book" }));
  const missing = r.lanes.reduce((a, l) => a + l.missing, 0);
  if (missing) edges.push(EdgeState("missing", `${missing} saved checkpoint ${missing === 1 ? "price was" : "prices were"} missing in this race. Each was carried forward and the steps touching it count as no change.`, { label: "Open settled.json", href: `/rounds/${r.roundId}/settled.json`, icon: "fa-file-lines" }));
  return `<section id="replay" aria-labelledby="replay-h">
<h2 id="replay-h">Last race replay</h2>
${RoundHeader({ id: r.roundId, state: "settled", startTs: r.startTs, endTs: r.endTs, now: s.now, checkpoints: r.checkpoints, level: 3 })}
${RaceChart(r)}
${ReplayTransport(r)}
${result(r.winners.map((i) => r.teams[i]), r.winnerPlayers, r.houseOnWinners, r.prize, r.perPoint)}
${edges.join("")}
${lanes}
<p class="fine">Asset values are the raw price change from the first to the last saved checkpoint. "Frozen" means the asset's pool lost too much depth and counted as no change.</p>
${FinalBreakdown(r)}
${SettlementCheck({ cluster: s.cluster, roundId: r.roundId, settlementHash: r.settlementHash, settleSig: r.settleSig, replay: r })}
<script type="application/json" id="replay-data">${JSON.stringify({ frames: r.frames.map((f) => ({ k: f.k, t: f.t, s: f.scores.map(score2) })), teams: r.teams, n: r.checkpoints }).replace(/</g, "\\u003c")}</script>
</section>`;
}

function racingSection(s: PageState) {
  const r = s.racing;
  if (!r) return "";
  const rows = [...r.teams].sort((a, b) => (b.provisionalPct ?? -1e9) - (a.provisionalPct ?? -1e9));
  return `<section id="racing" aria-labelledby="racing-h">
<h2 id="racing-h">Racing now</h2>
${RoundHeader({ id: r.id, state: "running", startTs: r.startTs, endTs: r.endTs, now: s.now, level: 3 })}
${Lanes(rows.map((t) => TeamLane({
    key: t.key, icon: t.icon, name: t.name, idx: t.idx, assetsLabel: `${t.name} live price change`,
    assets: t.assets.map((a) => ({ symbol: a.symbol, name: a.name, value: a.excluded ? "excluded: drained pool" : a.change == null ? "no price" : pct1(a.change), cls: a.excluded ? "muted" : "" })),
    entries: t.entries, pool: t.pool, house: t.house,
    score: { label: "Provisional", value: t.provisionalPct == null ? "n/a" : pct1(t.provisionalPct / 100) },
    note: t.assets.some((a) => a.excluded) ? "Drained pool: its reserve is missing or down more than 35% since the draft. Settlement counts it as no change, so it adds nothing here." : undefined,
  })), "Teams racing now")}
<p class="fine">Provisional, from live CoinGecko prices since the first reading after the start, scaled for each team's risk. The final score also subtracts drawdown and uses every 5-minute checkpoint.</p>
</section>`;
}

function latestSection(s: PageState) {
  const r: RoundView | null = s.last;
  if (!r || r.id === s.replay?.roundId || !r.settlementHash) return "";
  const line = r.refund
    ? `<p class="result">${icon("fa-arrow-rotate-left")} <b>No winner: entries are refunded</b> (fewer than two teams had entries, or nobody backed the top team).</p>`
    : `<p class="result">${icon("fa-trophy")} <b>${esc(r.winners!.map((i) => r.teams[i]?.name).join(" and "))} won ${num(r.prize ?? 0)} points.</b></p>`;
  const tie = !r.refund && (r.winners?.length ?? 0) > 1
    ? EdgeState("tie", "Tie: the top teams had exactly the same score and share the points pro rata.", { label: "Read the tie rule", href: "/method#ties", icon: "fa-book" }) : "";
  return `<section id="latest" aria-labelledby="latest-h">
<h2 id="latest-h">Latest result</h2>
${RoundHeader({ id: r.id, state: "settled", startTs: r.startTs, endTs: r.endTs, now: s.now, level: 3 })}
${line}${tie}
${SettlementCheck({ cluster: s.cluster, roundId: r.id, settlementHash: r.settlementHash, settleSig: r.settleSig })}
</section>`;
}

export function HomePage(s: PageState, site: Site) {
  const live = s.racing ?? s.open;
  const body = `<h1 class="page-title">Four teams. Two hours. Winners take the points.</h1>
<p class="lede">Watch the last race below. You need a wallet only to join.</p>
${live ? RoundHeader({ id: live.id, state: s.racing ? "running" : "open", startTs: live.startTs, endTs: live.endTs, now: s.now, heading: "Live now" }) : ""}
${liveEdges(s)}
${replaySection(s)}
${racingSection(s)}
${latestSection(s)}
${EntryPanel(s)}`;
  const scripts = `<script>window.STRATA=${JSON.stringify({ cluster: s.cluster, open: s.open?.id ?? null, teams: s.open?.teams.map((t) => t.name) ?? [] }).replace(/</g, "\\u003c")}</script>
<script src="/vendor/web3.js" defer></script>
<script src="/app.js?v=${site.v["app.js"]}" defer></script>
<script type="module" src="/check.js?v=${site.v["check.js"]}"></script>${s.replay ? `
<script src="/replay.js?v=${site.v["replay.js"]}" defer></script>` : ""}`;
  return Layout(site, { path: "/", title: site.title, description: site.description, active: "race" }, { cluster: s.cluster, programId: s.programId, body, scripts });
}
