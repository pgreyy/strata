// Final breakdown: the settled return, max drawdown, risk scale, bonus (only if the engine paid one) and final score of
// each team, the winner marked with the word "Winner". Values are copied from the settlement payload.
import type { Replay } from "../replay.ts";
import { TEAMS, TERM } from "./copy.ts";
import { esc, icon, num, pct, pctAbs, score2 } from "./format.ts";

export function FinalBreakdown(r: Replay) {
  const bonus = r.results.some((x) => Number(x.bonus) !== 0);
  const rows = r.teams.map((name, i) => {
    const x = r.results[i], t = TEAMS[i], win = r.winners.includes(i);
    return `<tr data-team="${t.key}"${win ? ` class="win"` : ""}>
<th scope="row" data-label="${TERM.One}"><span class="team-name">${icon(t.icon)} ${esc(name)}</span></th>
<td class="num" data-label="Return">${pct(x.twapReturn)}</td>
<td class="num" data-label="Max drawdown">${pctAbs(x.mdd)}</td>
<td class="num" data-label="Risk scale">x${Number(x.kappa).toFixed(2)}</td>
${bonus ? `<td class="num" data-label="Bonus">${Number(x.bonus) ? `+${(Number(x.bonus) * 100).toFixed(3)}` : "0"}</td>` : ""}
<td class="num" data-label="Score"><b>${score2(x.scoreScaled)}</b></td>
<td data-label="Result">${win ? `<b class="win-tag">${icon("fa-trophy")} Winner</b>` : `<span class="muted">Not placed</span>`}</td>
</tr>`;
  }).join("");
  const who = r.winnerPlayers === 0 ? "the house only" : `${r.winnerPlayers === 1 ? "1 player" : `${r.winnerPlayers} players`}${r.houseOnWinners ? " and the house" : ""}`;
  return `<section class="breakdown" id="breakdown" aria-labelledby="bd-h">
<h3 id="bd-h" class="sub-title">Final breakdown</h3>
<p class="result">${icon("fa-trophy")} <b>${esc(r.winners.map((i) => r.teams[i]).join(" and "))} won.</b> Its backers (${who}) split ${num(r.prize)} points: ${num(r.perPoint)} points back for each point entered.</p>
<div class="table-wrap"><table class="tbl stack"><thead><tr><th scope="col">${TERM.One}</th><th scope="col" class="num">Return</th><th scope="col" class="num">Max drawdown</th><th scope="col" class="num">Risk scale</th>${bonus ? `<th scope="col" class="num">Bonus</th>` : ""}<th scope="col" class="num">Score</th><th scope="col">Result</th></tr></thead>
<tbody>${rows}</tbody></table></div>
<p class="fine">Score = risk scale x (return minus ${esc(r.lambdaDd)} x max drawdown)${bonus ? " + bonus" : ""}, in percent, from unrounded values. Return is the average of the last 3 checkpoints against the start.</p>
</section>`;
}
