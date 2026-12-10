// Join pop-up: the team, its 3 assets, "Join with 100 free points", "Points have no cash value", the devnet chip, the
// devnet note with its "How" disclosure, and one primary button. Native <dialog>, bottom sheet on phones.
import type { RoundView } from "../state.ts";
import { COPY } from "./copy.ts";
import { esc, icon } from "./format.ts";

export function JoinDialog(r: RoundView) {
  const teams = r.teams.map((t) => ({ idx: t.idx, short: t.short, icon: t.icon, assets: t.assets.map((a) => a.symbol) }));
  return `<dialog class="sheet" id="join-dialog" aria-labelledby="join-h">
<div class="sheet-head">
<div><span class="badge" data-phase="open">${icon("fa-flask")} ${COPY.devnet}</span><h2 id="join-h">Join <span id="join-team"></span></h2><p class="note num" id="join-assets"></p></div>
<button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button>
</div>
<div class="readout">
<p class="readout-row"><span>Round</span><b class="num">${esc(r.id)}</b></p>
<p class="readout-row"><span>Entry</span><b>100 free points, minted in the same transaction</b></p>
<p class="readout-row"><span>Rule</span><span>${esc(COPY.oneEntry)}</span></p>
</div>
<p class="no-cash">${icon("fa-circle-info")} <b>${COPY.noCash}.</b> ${COPY.sponsorNote}</p>
<div class="net-note"><p>${icon("fa-circle-nodes")} ${COPY.walletNetwork}.</p>
<details><summary>${COPY.networkHow}</summary><ul class="steps">${COPY.networkSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details></div>
<p class="msg" id="join-msg" role="status" hidden></p>
<div class="sheet-actions"><button type="button" class="btn btn-primary" id="join-go">${icon("fa-check")} ${COPY.joinWith}</button></div>
<script type="application/json" id="join-data">${JSON.stringify({ round: r.id, teams }).replace(/</g, "\\u003c")}</script>
</dialog>`;
}
