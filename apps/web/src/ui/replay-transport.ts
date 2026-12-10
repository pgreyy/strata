// Replay transport: play and pause, restart, 1x 2x 4x, and a scrubber over checkpoints 1 to 24. 44px targets; wraps on
// phones. Opens on the last checkpoint (the settled state), which is also what reduced motion and no script show.
import type { Replay } from "../replay.ts";
import { icon } from "./format.ts";

export function ReplayTransport(r: Replay) {
  const n = r.checkpoints;
  return `<div class="race-controls" role="group" aria-label="Replay controls">
<div class="playback-group">
<button type="button" class="play-btn" data-act="play" aria-label="Play replay from checkpoint 1">${icon("fa-play")}</button>
<button type="button" class="pill-btn" data-act="restart">${icon("fa-rotate-left")} Restart</button>
<span class="speeds" role="group" aria-label="Speed">${[1, 2, 4].map((x) => `<button type="button" class="pill-btn speed" data-speed="${x}" aria-pressed="${x === 1}">${x}x</button>`).join("")}</span>
</div>
<div class="scrubber"><span class="num muted" aria-hidden="true">CP 1</span><input type="range" min="1" max="${n}" value="${n}" step="1" aria-label="Checkpoint" aria-valuetext="Checkpoint ${n} of ${n}"><span class="num muted" aria-hidden="true">CP ${n}</span></div>
</div>`;
}
