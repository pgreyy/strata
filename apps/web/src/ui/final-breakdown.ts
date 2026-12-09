// Final breakdown: the settled return, max drawdown, risk scale and final score of each team, winner marked with the
// word "Winner". Values are copied from the settlement payload, not recomputed for display.
import type { Replay } from "../replay.ts";
import { TEAMS } from "../state.ts";
import { esc, icon, pct1, score2 } from "./format.ts";

export function FinalBreakdown(r: Replay) {
  const rows = r.teams.map((name, i) => {
    const x = r.results[i], t = TEAMS[i], win = r.winners.includes(i);
    return `<tr data-team="${t.key}"${win ? ` class="win"` : ""}>
<td data-label="Team"><span class="tm">${icon(t.icon)} ${esc(name)}</span></td>
<td class="num" data-label="Return">${pct1(x.twapReturn)}</td>
<td class="num" data-label="Max drawdown">${(Number(x.mdd) * 100).toFixed(1)}%</td>
<td class="num" data-label="Risk scale">${Number(x.kappa).toFixed(2)}</td>
<td class="num" data-label="Final score">${score2(x.scoreScaled)}</td>
<td data-label="Result">${win ? `<b class="win-tag">${icon("fa-trophy")} Winner</b>` : `<span class="muted">Not placed</span>`}</td>
</tr>`;
  }).join("");
  const bonus = r.results.some((x) => Number(x.bonus) !== 0)
    ? ` Wall Street Vault's score includes its low-drawdown bonus of ${(Number(r.results[0].bonus) * 100).toFixed(2)}.` : "";
  return `<section class="breakdown" aria-labelledby="bd-h">
<h3 id="bd-h">Final breakdown</h3>
<table class="tbl"><thead><tr><th scope="col">Team</th><th scope="col" class="num">Return</th><th scope="col" class="num">Max drawdown</th><th scope="col" class="num">Risk scale</th><th scope="col" class="num">Final score</th><th scope="col">Result</th></tr></thead>
<tbody>${rows}</tbody></table>
<p class="fine">Final score = risk scale x (return minus ${esc(r.lambdaDd)} x max drawdown)${bonus ? " + bonus" : ""}, in percent, from unrounded values. Return is the average of the last 3 checkpoints against the start; max drawdown is the biggest fall from a high during the race.${bonus}</p>
</section>`;
}
