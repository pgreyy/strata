// Four KPI cards, the first one dark (four across on desktop; a swipeable row with dots on phones): countdown (to entry close, or to settlement), the points pool of the round open for
// entries, the pace leader (live provisional scores, or the last settled winner, labelled), and the wallet's points.
import type { PageState } from "../state.ts";
import { COPY, TEAMS, TERM } from "./copy.ts";
import { clock, esc, icon, num, plural, signed2 } from "./format.ts";


function card(label: string, ic: string, value: string, sub: string, dark = false, valueCls = "num", id = "", short = "") {
  return `<div class="kpi${dark ? " kpi-dark" : ""}"${id ? ` id="${id}"` : ""}>
<p class="kpi-label"><span>${esc(label)}</span>${icon(ic)}</p>
<p class="kpi-value ${valueCls}">${value}</p>
<div class="kpi-sub">${short ? `<span class="sub-long">${sub}</span><span class="sub-short">${short}</span>` : sub}</div>
</div>`;
}

const K = COPY.kpi.short;

export function Kpis(s: PageState) {
  const o = s.open, r = s.racing;
  const timer = o
    ? card(COPY.kpi.entriesClose, "fa-hourglass-half", `<span data-until="${o.startTs}">${clock(o.startTs, s.now)}</span>`, `Pick 1 of 4 ${TERM.many} before Round #${o.no} starts`, true, "num", "", esc(K.beforeStart(o.no)))
    : r
      ? card(COPY.kpi.settlesIn, "fa-hourglass-half", `<span data-until="${r.endTs}">${clock(r.endTs, s.now)}</span>`, `Round #${r.no} is racing. Results a few minutes after the end.`, true, "num", "", esc(K.racing(r.no)))
      : s.settling
        ? card(COPY.kpi.settling, "fa-hourglass-half", "00:00:00", `Round #${s.settling.no} ended. The result is being settled on-chain.`, true, "num", "", esc(K.settling(s.settling.no)))
        : card(COPY.kpi.noRound, "fa-hourglass-half", "--:--:--", "A new round is created within a minute.", true, "num", "", esc(K.none));
  const pr = o ?? r;
  const total = pr ? pr.teams.reduce((a, t) => a + t.pool, 0) : 0;
  const players = pr ? pr.teams.reduce((a, t) => a + t.entries, 0) : 0;
  const house = pr ? pr.teams.filter((t) => t.house > 0).length : 0;
  const pool = card(COPY.kpi.pool, "fa-layer-group", pr ? `${num(total)} pts` : "0 pts",
    pr ? `${plural(players, "player", "players")}${house ? ` + ${house} house` : ""} across 4 ${TERM.many}, Round #${pr.no}` : "No round open for entries.", false, "num", "",
    esc(pr ? K.players(plural(players, "player", "players"), house) : K.noPool));
  let leader: string;
  const live = r?.teams.filter((t) => t.provisionalPct != null).sort((a, b) => b.provisionalPct! - a.provisionalPct!)[0];
  if (r && live) {
    leader = card(COPY.kpi.leader, "fa-crown", `${icon(live.icon)} ${esc(live.short)}`, `Provisional <span class="num">${signed2(live.provisionalPct!)}</span>, Round #${r.no} racing`, false, "kpi-name", "",
      K.provisional(`<span class="num">${signed2(live.provisionalPct!)}</span>`));
  } else if (s.last && !s.last.refund && s.last.winners?.length) {
    const w = s.last.winners.map((i) => TEAMS[i]);
    leader = card(COPY.kpi.lastWinner, "fa-crown", w.map((t) => `${icon(t.icon)} ${esc(t.short)}`).join(" "), `Winner of Round #${s.last.no} (settled)`, false, "kpi-name", "", esc(K.won(s.last.no)));
  } else {
    leader = card(COPY.kpi.leader, "fa-crown", "None yet", "No live scores right now.", false, "kpi-name", "", esc(K.noScores));
  }
  const you = card(COPY.kpi.you, "fa-wallet", `<span id="my-points">0 pts</span>`, `<span id="my-points-sub">${COPY.watchNoWallet}</span>
<span class="collects"></span>`);
  // phones: one swipeable row (countdown first) with four dots under it that follow the scroll (app.js)
  return `<div class="kpi-wrap"><section class="kpis" aria-label="Round figures">${timer}${pool}${leader}${you}</section>
<div class="kpi-dots" aria-hidden="true"><i class="on"></i><i></i><i></i><i></i></div></div>`;
}
