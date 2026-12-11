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
import { PhaseStrip } from "./phase-strip.ts";
import { MoveDialog } from "./move-dialog.ts";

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
  if (!r) return `<section class="section spaced" aria-labelledby="open-h"><div class="section-head"><h2 id="open-h" class="section-title">Pick a ${TERM.one}</h2></div>
${EdgeState("no-round", COPY.open.none, { label: "Watch the last race", href: "/replay", icon: "fa-play" })}</section>`;
  const total = r.teams.reduce((a, t) => a + t.pool, 0);
  return `<section class="section spaced" aria-labelledby="open-h">
<div class="section-head"><h2 id="open-h" class="section-title">${esc(COPY.open.title(r.no))}</h2>
<p class="section-note">${esc(COPY.open.note(utc(r.startTs)))}</p></div>
${r.custom ? "" : `<p class="msg">${esc(COPY.open.legacy(utc(r.startTs)))}</p>`}
${PhaseStrip(r, s.now)}
${TeamGrid(r.teams.map((t) => TeamCard(t, { mode: "open", roundId: r.id, total, joinable: r.custom, boost: r.version === 2 ? { open: r.openTs, start: r.startTs, now: s.now } : undefined })), `${TERM.Many} in ${COPY.roundNo(r.no)}`)}
<p class="msg" id="arena-msg" role="status" hidden></p>
</section>`;
}

function racingSection(s: PageState) {
  const r = s.racing;
  if (!r) return "";
  const total = r.teams.reduce((a, t) => a + t.pool, 0);
  return `<section class="section spaced" aria-labelledby="racing-h">
<div class="section-head"><h2 id="racing-h" class="section-title">${icon("fa-stopwatch")} ${esc(COPY.racing.title(r.no))}</h2>
<p class="section-note">${esc(COPY.racing.ends(utc(r.endTs)))}</p></div>
${racingEdges(s, r)}
${PhaseStrip(r, s.now)}
${TeamGrid(r.teams.map((t) => TeamCard(t, { mode: "racing", roundId: r.id, total, movable: r.version === 2 })), `${TERM.Many} racing in ${COPY.roundNo(r.no)}`)}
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
  const rounds = [s.open, s.racing, s.settling].filter((r): r is RoundView => !!r).map((r) => ({ no: r.no, phase: r.phase, startTs: r.startTs, endTs: r.endTs }));
  if (!rounds.length && s.last) rounds.push({ no: s.last.no, phase: s.last.phase, startTs: s.last.startTs, endTs: s.last.endTs });
  const body = `<h1 class="sr-only">Strata live arena</h1>
${Kpis(s)}
<p class="collect-notice" id="collect-notice" hidden><a href="/positions">${icon("fa-hand-holding-dollar")} <span id="collect-notice-text"></span></a></p>
${openSection(s)}
${racingSection(s)}
${Toast(s)}`;
  const boot = { cluster: s.cluster, open: s.open?.id ?? null, openNo: s.open?.no ?? null, custom: !!s.open?.custom, teams: s.open?.teams.map((t) => t.short) ?? [] };
  return Layout(site, { path: "/", ...PAGES.arena, active: "arena" }, {
    cluster: s.cluster, programId: s.programId, body, rail: RoundHeader(rounds, s.now), dialogs: (s.open?.custom ? JoinDialog(s.open) : "") + (s.racing?.version === 2 ? MoveDialog() : ""),
    scripts: `<script>window.STRATA=${JSON.stringify(boot).replace(/</g, "\\u003c")}</script>`,
  });
}
