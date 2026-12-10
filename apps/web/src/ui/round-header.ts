// Round rail: a slim, flat, full-width line attached under the header. One item per round ("Round #N", its status
// from chain data and one time), then "Free points only", separated by thin dividers. On wide screens the items sit
// left-aligned to the page container; when they do not fit, app.js turns the rail into a slow ticker (paused on
// hover or touch; a static swipeable row when the user prefers reduced motion). It scrolls away with the page.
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
    ? rounds.map((r) => `<li class="rail-item" data-phase="${r.phase}"><b>${esc(COPY.roundNo(r.no))}</b><span class="strip-state">${icon(STATE_ICON[r.phase])} ${STATE_WORD[r.phase]}</span><span class="strip-time">${when(r, now)}</span></li>`).join("")
    : `<li class="rail-item"><span class="strip-state">${icon("fa-hourglass-half")} ${STRIP.none}</span></li>`;
  return `<nav class="round-rail" aria-label="${STRIP.label}"><div class="rail-in"><ul class="rail-track">${cards}<li class="rail-item rail-free">${icon("fa-coins")} ${COPY.freeOnly}</li></ul></div></nav>`;
}
