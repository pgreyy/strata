// Round header (arena row 1): the round chip with its state from chain data, and the "Free points only" pill.
import type { Phase } from "../state.ts";
import { COPY, STATE_WORD } from "./copy.ts";
import { esc, icon } from "./format.ts";

const STATE_ICON: Record<Phase, string> = { open: "fa-door-open", racing: "fa-stopwatch", settling: "fa-hourglass-half", settled: "fa-flag-checkered", refunded: "fa-rotate-left" };

export const RoundChip = (id: string, phase: Phase) =>
  `<span class="round-chip">${icon("fa-hashtag")} Round <span class="num">${esc(id)}</span></span><span class="badge" data-phase="${phase}">${icon(STATE_ICON[phase])} ${STATE_WORD[phase]}</span>`;

export function RoundHeader(rounds: { id: string; phase: Phase }[]) {
  return `<div class="card round-bar">
<div class="round-chips">${rounds.length ? rounds.map((r) => `<span class="round-pair">${RoundChip(r.id, r.phase)}</span>`).join("") : `<span class="badge">${icon("fa-hourglass-half")} No round right now</span>`}</div>
<span class="net-pill">${icon("fa-coins")} ${COPY.freeOnly}</span>
</div>`;
}
