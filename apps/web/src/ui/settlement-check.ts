// Settlement check: the last replay score against the settled score for every team, the verify command, the
// settled.json link, the settlement transaction, and the in-browser "Check this result" button (check.js).
import type { Replay } from "../replay.ts";
import { TEAMS } from "./copy.ts";
import { esc, explorer, icon, score2, short } from "./format.ts";

export type CheckProps = { cluster: string; roundId: string; settlementHash: string; settleSig?: string; replay?: Replay | null };

/** The check button and its output, also used in the proofs table. */
export const CheckButton = (p: { roundId: string; settlementHash: string; tx?: string; label?: string }) =>
  `<button type="button" class="pill-btn check-result" data-round="${esc(p.roundId)}" data-hash="${esc(p.settlementHash)}"${p.tx ? ` data-tx="${esc(p.tx)}"` : ""}>${icon("fa-calculator")} ${esc(p.label ?? "Check this result")}</button><span class="check-out" role="status"></span>`;

export function SettlementCheck(p: CheckProps) {
  const tx = p.settleSig ? explorer(p.cluster, "tx", p.settleSig) : "";
  let equal = "";
  if (p.replay) {
    const last = p.replay.frames[p.replay.frames.length - 1];
    const same = last.scores.every((s, i) => s === p.replay!.finalScores[i]);
    equal = `<p class="check-line">${same ? icon("fa-circle-check") : icon("fa-circle-xmark")} ${same ? "<b>Replay matches the settlement</b>: the last replay score equals the settled score for every team." : "<b>Replay differs from the settlement.</b> Do not trust this replay; use the verify command below."}</p>
<ul class="eq">${p.replay.teams.map((_, i) => `<li><span class="team-name" data-team="${TEAMS[i].key}">${icon(TEAMS[i].icon)} ${esc(TEAMS[i].short)}</span><span class="num">${score2(last.scores[i])} = ${score2(p.replay!.finalScores[i])}</span></li>`).join("")}</ul>`;
  }
  return `<section class="settle" aria-labelledby="settle-h">
<h3 id="settle-h" class="sub-title">Check the result</h3>
${equal}
<p>Settlement fingerprint on-chain: <code class="num">${esc(short(p.settlementHash, 10, 6))}</code>${tx ? `, <a href="${tx}">settlement transaction</a>` : ""}. Every price used: <a href="/rounds/${esc(p.roundId)}/settled.json">settled.json</a>.</p>
<p class="fine">Verify from a terminal in a copy of the source, no API key needed:</p>
<code class="cmd">npm run round:verify -- settled.json ${esc(p.settlementHash)}</code>
<p class="check-run">${CheckButton({ roundId: p.roundId, settlementHash: p.settlementHash, tx })}</p>
</section>`;
}
