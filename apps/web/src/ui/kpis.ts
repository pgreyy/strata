// Four KPI cards, the first one dark: countdown (to entry close, or to settlement), the points pool of the round open for
// entries, the pace leader (live provisional scores, or the last settled winner, labelled), and the wallet's points.
import type { PageState } from "../state.ts";
import { COPY, TEAMS, TERM } from "./copy.ts";
import { clock, esc, icon, num, plural, signed2 } from "./format.ts";

function card(label: string, ic: string, value: string, sub: string, dark = false, valueCls = "num", id = "") {
  return `<div class="kpi${dark ? " kpi-dark" : ""}"${id ? ` id="${id}"` : ""}>
<p class="kpi-label"><span>${esc(label)}</span>${icon(ic)}</p>
<p class="kpi-value ${valueCls}">${value}</p>
<p class="kpi-sub">${sub}</p>
</div>`;
}

export function Kpis(s: PageState) {
  const o = s.open, r = s.racing;
  const timer = o
    ? card(COPY.kpi.entriesClose, "fa-hourglass-half", `<span data-until="${o.startTs}">${clock(o.startTs, s.now)}</span>`, `Pick 1 of 4 ${TERM.many} before Round <span class="num">${esc(o.id)}</span> starts`, true)
    : r
      ? card(COPY.kpi.settlesIn, "fa-hourglass-half", `<span data-until="${r.endTs}">${clock(r.endTs, s.now)}</span>`, `Round <span class="num">${esc(r.id)}</span> is racing. Results a few minutes after the end.`, true)
      : s.settling
        ? card(COPY.kpi.settling, "fa-hourglass-half", "00:00:00", `Round <span class="num">${esc(s.settling.id)}</span> ended. The result is being settled on-chain.`, true)
        : card(COPY.kpi.noRound, "fa-hourglass-half", "--:--:--", "A new round is created within a minute.", true);
  const pr = o ?? r;
  const total = pr ? pr.teams.reduce((a, t) => a + t.pool, 0) : 0;
  const players = pr ? pr.teams.reduce((a, t) => a + t.entries, 0) : 0;
  const house = pr ? pr.teams.filter((t) => t.house > 0).length : 0;
  const pool = card(COPY.kpi.pool, "fa-layer-group", pr ? `${num(total)} pts` : "0 pts",
    pr ? `${plural(players, "player", "players")}${house ? ` + ${house} house` : ""} across 4 ${TERM.many}, Round <span class="num">${esc(pr.id)}</span>` : "No round open for entries.");
  let leader: string;
  const live = r?.teams.filter((t) => t.provisionalPct != null).sort((a, b) => b.provisionalPct! - a.provisionalPct!)[0];
  if (r && live) {
    leader = card(COPY.kpi.leader, "fa-crown", `${icon(live.icon)} ${esc(live.short)}`, `Provisional <span class="num">${signed2(live.provisionalPct!)}</span>, Round <span class="num">${esc(r.id)}</span> racing`, false, "kpi-name");
  } else if (s.last && !s.last.refund && s.last.winners?.length) {
    const w = s.last.winners.map((i) => TEAMS[i]);
    leader = card(COPY.kpi.lastWinner, "fa-crown", w.map((t) => `${icon(t.icon)} ${esc(t.short)}`).join(" "), `Winner of Round <span class="num">${esc(s.last.id)}</span> (settled)`, false, "kpi-name");
  } else {
    leader = card(COPY.kpi.leader, "fa-crown", "None yet", "No live scores right now.", false, "kpi-name");
  }
  const you = card(COPY.kpi.you, "fa-wallet", `<span id="my-points">0 pts</span>`, `<span id="my-points-sub">${COPY.watchNoWallet}</span>`);
  return `<section class="kpis" aria-label="Round figures">${timer}${pool}${leader}${you}</section>`;
}
