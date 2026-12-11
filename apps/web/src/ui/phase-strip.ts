// Phase strip for a version 2 round: Early boost, Entries close, Race, Move window, Locked, Settled, each with its UTC
// time; the current phase is marked and a countdown names the next one (app.js ticks it). Version 1 rounds have no
// boost or moves, so they get no strip.
import type { RoundView } from "../state.ts";
import { PHASES } from "./copy.ts";
import { esc, utc } from "./format.ts";

/** Start time of each phase; "Entries close" is the instant the race starts. */
export function phaseTimes(r: Pick<RoundView, "openTs" | "startTs" | "endTs" | "cadenceSec">) {
  const c = r.cadenceSec;
  return [r.openTs, r.startTs, r.startTs, r.startTs + 6 * c, r.startTs + 18 * c, r.endTs];
}

/** Index of the current phase: Early boost before the start, then Race, Move window, Locked, and Settled from the end. */
export function currentPhase(times: number[], now: number, settled: boolean) {
  if (settled || now >= times[5]) return 5;
  if (now >= times[4]) return 4;
  if (now >= times[3]) return 3;
  if (now >= times[2]) return 2;
  return 0;
}

export function PhaseStrip(r: RoundView, now: number) {
  if (r.version !== 2) return "";
  const times = phaseTimes(r);
  const cur = currentPhase(times, now, r.status !== "open");
  const items = PHASES.labels.map((label, i) => {
    const state = i === cur ? "now" : i < cur || (i === 1 && cur >= 2) ? "done" : "next";
    return `<li class="phase" data-state="${state}"${i === cur ? ` aria-current="step"` : ""}><span class="phase-name">${esc(label)}</span><span class="phase-time num">${esc(utc(times[i]).replace(" UTC", ""))}</span></li>`;
  }).join("");
  return `<div class="phase-box" data-phase-strip='${JSON.stringify({ times, settled: r.status !== "open" })}'>
<p class="phase-next num" aria-live="off"></p>
<ol class="phase-strip" aria-label="${esc(PHASES.aria)}, times in UTC">${items}</ol>
</div>`;
}
