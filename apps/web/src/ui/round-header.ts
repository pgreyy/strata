// Round strip under the header: one slim line that swipes sideways (scroll snap), one small card per round with
// "Round #N", its status from chain data and one time, then the "Free points only" label at the end.
import type { Phase } from "../state.ts";
import { COPY, STATE_WORD, STRIP } from "./copy.ts";
import { clock, esc, icon, utc } from "./format.ts";

const STATE_ICON: Record<Phase, string> = { open: "fa-door-open", racing: "fa-stopwatch", settling: "fa-hourglass-half", settled: "fa-flag-checkered", refunded: "fa-rotate-left" };

export type StripRound = { no: number; phase: Phase; startTs: number; endTs: number };

function when(r: StripRound, now: number) {
  if (r.phase === "open") return `${STRIP.closesIn} <span class="num" data-until="${r.startTs}">${clock(r.startTs, now)}</span>`;
  if (r.phase === "racing") return esc(STRIP.ends(utc(r.endTs)));
  return esc(STRIP.ended(utc(r.endTs)));
}

export function RoundHeader(rounds: StripRound[], now: number) {
  const cards = rounds.length
    ? rounds.map((r) => `<li class="strip-card" data-phase="${r.phase}"><b>${esc(COPY.roundNo(r.no))}</b><span class="strip-state">${icon(STATE_ICON[r.phase])} ${STATE_WORD[r.phase]}</span><span class="strip-time">${when(r, now)}</span></li>`).join("")
    : `<li class="strip-card"><span class="strip-state">${icon("fa-hourglass-half")} ${STRIP.none}</span></li>`;
  return `<nav class="round-strip" aria-label="${STRIP.label}"><ul class="strip-track">${cards}<li class="strip-free">${icon("fa-coins")} ${COPY.freeOnly}</li></ul></nav>`;
}
