// Settlement check: the last replay score against the settled score for every team, the on-chain fingerprint and
// transaction, the verify command, the settled.json link, and the in-browser "Check this result" button.
import type { Replay } from "../replay.ts";
import { TEAMS } from "../state.ts";
import { esc, explorer, icon, score2, short } from "./format.ts";

export type CheckProps = { cluster: string; roundId: string; settlementHash: string; settleSig?: string; replay?: Replay | null };

export function SettlementCheck(p: CheckProps) {
  const tx = p.settleSig ? explorer(p.cluster, "tx", p.settleSig) : "";
  let equal = "";
  if (p.replay) {
    const last = p.replay.frames[p.replay.frames.length - 1];
    const same = last.scores.every((s, i) => s === p.replay!.finalScores[i]);
    equal = `<p class="check-line">${same ? icon("fa-circle-check") : icon("fa-circle-xmark")} ${same ? "<b>Replay matches the settlement</b>: the last replay score equals the settled score for every team." : "<b>Replay differs from the settlement.</b> Do not trust this replay; use the verify command below."}</p>
<ul class="eq">${p.replay.teams.map((_, i) => `<li><span>${icon(TEAMS[i].icon)} ${esc(TEAMS[i].short)}</span><span class="num">${score2(last.scores[i])} = ${score2(p.replay!.finalScores[i])}</span></li>`).join("")}</ul>`;
  }
  return `<section class="check settle" aria-label="Check the result">
${equal}
<p>Settlement fingerprint stored on-chain: <code>${esc(short(p.settlementHash))}</code>${tx ? `, <a href="${tx}">settlement transaction</a>` : ""}. Every price used: <a href="/rounds/${esc(p.roundId)}/settled.json">settled.json</a></p>
<p>Verify from a terminal, no API key needed:</p>
<code class="cmd">npm run round:verify -- settled.json ${esc(p.settlementHash)}</code>
<p class="check-run"><button class="btn check-result" data-round="${esc(p.roundId)}" data-hash="${esc(p.settlementHash)}"${tx ? ` data-tx="${esc(tx)}"` : ""}>${icon("fa-calculator")} Check this result</button> <span class="check-out" role="status"></span></p>
</section>`;
}
