// Live Arena: round bar, four KPI cards, the four team cards of the round open for entries (join is the only action),
// then the round racing now with live provisional figures. Toast to the latest replay. All content is in the first HTML.
import type { PageState, RoundView } from "../state.ts";
import { COPY, PAGES, TERM } from "./copy.ts";
import { esc, icon, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { RoundHeader } from "./round-header.ts";
import { Kpis } from "./kpis.ts";
import { TeamCard, TeamGrid } from "./team-card.ts";
import { JoinDialog } from "./join-dialog.ts";
import { EdgeState } from "./edge-state.ts";

const STALE_SEC = 300;

function racingEdges(s: PageState, r: RoundView) {
  const out: string[] = [];
  const age = s.provisionalAt ? Math.floor((Date.now() - s.provisionalAt) / 1000) : null;
  if (age === null) out.push(EdgeState("stale", "Live prices are not available right now, so the provisional figures are empty. The final result does not depend on them.", { label: "Reload the page", href: "/", icon: "fa-rotate-right" }));
  else if (age > STALE_SEC) out.push(EdgeState("stale", `Live prices are ${Math.round(age / 60)} minutes old.`, { label: "Reload the page", href: "/", icon: "fa-rotate-right" }));
  const gone = r.teams.flatMap((t) => t.assets.filter((a) => a.change === null && !a.excluded).map((a) => a.symbol));
  if (age !== null && gone.length) out.push(EdgeState("missing", `No live price for ${gone.join(", ")} right now. At settlement a missing checkpoint price is carried forward and counts as no change.`, { label: "Read the missing price rule", href: "/rules#missing", icon: "fa-book-open" }));
  const drained = r.teams.flatMap((t) => t.assets.filter((a) => a.excluded).map((a) => a.symbol));
  if (drained.length) out.push(EdgeState("drained", `${drained.join(", ")}: excluded, drained pool. Settlement counts ${drained.length === 1 ? "it" : "them"} as no change for the whole race.`, { label: "Read the drained pool rule", href: "/rules#missing", icon: "fa-book-open" }));
  return out.join("");
}

function openSection(s: PageState) {
  const r = s.open;
  if (!r) return `<section class="section" aria-labelledby="open-h"><div class="section-head"><div><h2 id="open-h" class="section-title">Pick a ${TERM.one}</h2></div></div>
${EdgeState("no-round", "No round is open for entries right now. The next one opens when the current race starts.", { label: "Watch the last race", href: "/replay", icon: "fa-play" })}</section>`;
  const total = r.teams.reduce((a, t) => a + t.pool, 0);
  return `<section class="section" aria-labelledby="open-h">
<div class="section-head"><div><h2 id="open-h" class="section-title">Pick a ${TERM.one} for Round <span class="num">${esc(r.id)}</span></h2>
<p class="section-note">Entries lock when the race starts at ${utc(r.startTs)}. ${esc(COPY.oneEntry)} Assets and their weights were fixed at the draft.</p></div>
<p class="net-note-inline">${icon("fa-circle-nodes")} ${COPY.walletNetwork}. <button type="button" class="link-btn" data-open="network-dialog">${COPY.networkHow}</button></p></div>
${TeamGrid(r.teams.map((t) => TeamCard(t, { mode: "open", roundId: r.id, total })), `${TERM.Many} in Round ${r.id}`)}
<p class="msg" id="arena-msg" role="status" hidden></p>
</section>`;
}

function racingSection(s: PageState) {
  const r = s.racing;
  if (!r) return "";
  const total = r.teams.reduce((a, t) => a + t.pool, 0);
  return `<section class="section" aria-labelledby="racing-h">
<div class="section-head"><div><h2 id="racing-h" class="section-title">${icon("fa-stopwatch")} Racing now: Round <span class="num">${esc(r.id)}</span></h2>
<p class="section-note">Provisional, from live CoinGecko prices since the first reading after the start (${utc(r.startTs)}), scaled by each ${TERM.one}'s risk scale. The settled score also subtracts drawdown and uses all 24 checkpoints. Ends ${utc(r.endTs)}.</p></div></div>
${racingEdges(s, r)}
${TeamGrid(r.teams.map((t) => TeamCard(t, { mode: "racing", roundId: r.id, total })), `${TERM.Many} racing in Round ${r.id}`)}
</section>`;
}

function Toast(s: PageState) {
  if (!s.replay) return "";
  return `<aside class="toast" id="replay-toast" aria-label="Last race" hidden>
<div class="toast-head"><p class="toast-title">${icon("fa-bolt")} ${COPY.toast.title}</p><button type="button" class="toast-close" data-dismiss aria-label="Dismiss">${icon("fa-xmark")}</button></div>
<p class="toast-body">${COPY.toast.body}</p>
<div class="toast-actions"><button type="button" class="pill-btn on-dark" data-dismiss>${COPY.toast.dismiss}</button><a class="btn btn-primary btn-sm" href="/replay?play=1" data-dismiss-go>${icon("fa-play")} ${COPY.toast.watch}</a></div>
</aside>`;
}

export function ArenaPage(s: PageState, site: Site) {
  const rounds = [s.open, s.racing, s.settling].filter((r): r is RoundView => !!r).map((r) => ({ id: r.id, phase: r.phase }));
  if (!rounds.length && s.last) rounds.push({ id: s.last.id, phase: s.last.phase });
  const body = `<h1 class="sr-only">Strata live arena</h1>
${RoundHeader(rounds)}
${Kpis(s)}
${openSection(s)}
${racingSection(s)}
${Toast(s)}`;
  const boot = { cluster: s.cluster, open: s.open?.id ?? null, teams: s.open?.teams.map((t) => t.short) ?? [] };
  return Layout(site, { path: "/", ...PAGES.arena, active: "arena" }, {
    cluster: s.cluster, programId: s.programId, body, dialogs: s.open ? JoinDialog(s.open) : "",
    scripts: `<script>window.STRATA=${JSON.stringify(boot).replace(/</g, "\\u003c")}</script>`,
  });
}
