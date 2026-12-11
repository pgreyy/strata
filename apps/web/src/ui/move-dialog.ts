// Move sheet (version 2 rounds): from team, to team, an amount slider capped at half the points on the source team, the
// 4% fee, shares before and after on both teams, and the estimated payout if either team wins, from the round's pools
// and shares right now. Native <dialog>, bottom sheet on phones. Filled by app.js from /api/positions.
import { COPY, MOVE } from "./copy.ts";
import { esc, icon } from "./format.ts";

export function MoveDialog() {
  return `<dialog class="sheet" id="move-dialog" aria-labelledby="move-h">
<div class="sheet-head">
<div><span class="badge" data-phase="open">${icon("fa-flask")} ${COPY.devnet}</span><h2 id="move-h">${esc(MOVE.title)} <span id="move-round" class="num"></span></h2></div>
<button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button>
</div>
<div class="move-pick">
<label class="field-label" for="move-from">${esc(MOVE.from)}</label><select id="move-from" class="select"></select>
<label class="field-label" for="move-to">${esc(MOVE.to)}</label><select id="move-to" class="select"></select>
</div>
<label class="field-label" for="move-amt">${esc(MOVE.amount)}: <b class="num" id="move-amt-v">0</b></label>
<input type="range" id="move-amt" class="range" min="1" step="1" value="1" aria-describedby="move-help">
<p class="fine" id="move-help"></p>
<div class="readout">
<p class="readout-row"><span>${esc(MOVE.fee)}</span><b class="num" id="move-fee"></b></p>
<p class="readout-row"><span>${esc(MOVE.arrive)}</span><b class="num" id="move-net"></b></p>
<p class="readout-row"><span id="move-sf-k"></span><b class="num" id="move-sf"></b></p>
<p class="readout-row"><span id="move-st-k"></span><b class="num" id="move-st"></b></p>
<p class="readout-row"><span id="move-wf-k"></span><b class="num" id="move-wf"></b></p>
<p class="readout-row"><span id="move-wt-k"></span><b class="num" id="move-wt"></b></p>
</div>
<p class="fine">${esc(MOVE.estimate)}</p>
<p class="no-cash">${icon("fa-circle-info")} ${esc(MOVE.rule)}</p>
<p class="msg" id="move-msg" role="status" hidden></p>
<div class="sheet-actions"><button type="button" class="btn btn-primary" id="move-go">${icon("fa-right-left")} <span id="move-go-label">${esc(MOVE.confirmEmpty)}</span></button></div>
</dialog>`;
}
