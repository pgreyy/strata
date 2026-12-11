// Join pop-up for a round with custom stakes. A wallet that has not claimed sees one primary action, "Claim 500 free
// points". After the claim: the real balance, 25/50/75/100% buttons, a whole-point amount box (1 to the balance), the
// team's current pool, and "Stake N free points". "Points have no cash value" and the devnet chip stay on both steps.
// Opened from "Top up" on a backed card, the same sheet tops up the stake: it shows the current stake and the new
// total, and the button reads "Top up N points". No payout estimate: the page shows real pool numbers only. Native <dialog>, bottom sheet on phones.
import type { RoundView } from "../state.ts";
import { COPY, PHASES } from "./copy.ts";
import { esc, icon, num } from "./format.ts";

export function JoinDialog(r: RoundView) {
  const teams = r.teams.map((t) => ({ idx: t.idx, short: t.short, icon: t.icon, assets: t.assets.map((a) => a.symbol), pool: t.pool }));
  const P = COPY.points;
  return `<dialog class="sheet" id="join-dialog" aria-labelledby="join-h">
<div class="sheet-head">
<div><span class="badge" data-phase="open">${icon("fa-flask")} ${COPY.devnet}</span><h2 id="join-h"></h2><p class="note num" id="join-assets"></p></div>
<button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button>
</div>
<div class="readout">
<p class="readout-row"><span>Round</span><b>${esc(COPY.roundNo(r.no))}</b></p>
<p class="readout-row"><span id="join-pool-k">${esc(P.teamPool(""))}</span><b class="num" id="join-pool">0 pts</b></p>
${r.version === 2 ? `<p class="readout-row"><span>${esc(PHASES.boost)} now</span><b class="num" id="join-boost"></b></p>` : ""}
<p class="readout-row" id="join-cur-row" hidden><span>${P.yourStake}</span><b class="num" id="join-cur"></b></p>
<p class="readout-row" id="join-total-row" hidden><span>${P.newTotal}</span><b class="num" id="join-total"></b></p>
<p class="readout-row"><span>${P.balance}</span><b class="num" id="join-bal">n/a</b></p>
<p class="readout-row"><span>Rule</span><span>${esc(COPY.oneEntry)}</span></p>
</div>
<div id="claim-step" hidden>
<p class="note">${esc(P.claimFirstNote)}</p>
<button type="button" class="btn btn-primary claim-action" id="sheet-claim">${icon("fa-gift")} ${P.claim}</button>
<p class="claim-line" id="sheet-claim-msg" aria-live="polite"></p>
</div>
<div id="stake-step" hidden>
<label class="field-label" for="stake-amt">${P.amount}</label>
<div class="stake-row">
<input class="amount num" id="stake-amt" type="number" inputmode="numeric" min="1" step="1" value="" autocomplete="off" aria-describedby="stake-help">
<span class="pct-btns" role="group" aria-label="Share of your balance">${[25, 50, 75, 100].map((p) => `<button type="button" class="mini-btn pct" data-pct="${p}">${p}%</button>`).join("")}</span>
</div>
<p class="fine" id="stake-help"></p>
</div>
<p class="no-cash">${icon("fa-circle-info")} <b>${COPY.noCash}.</b> ${COPY.feeNote}</p>
<p class="msg" id="join-msg" role="status" hidden></p>
<div class="sheet-actions" id="join-actions"><button type="button" class="btn btn-primary" id="join-go">${icon("fa-check")} <span id="join-go-label">${P.stakeEmpty}</span></button></div>
<script type="application/json" id="join-data">${JSON.stringify({ round: r.id, no: r.no, version: r.version, openTs: r.openTs, startTs: r.startTs, teams, poolFmt: teams.map((t) => `${num(t.pool)} pts`) }).replace(/</g, "\\u003c")}</script>
</dialog>`;
}
