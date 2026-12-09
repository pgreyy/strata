// Replay transport: play and pause, restart, a scrubber with its label, jump to end. One row, 44px targets.
// The scrubber starts on the last frame (the settled state), which is also what reduced motion and no script show.
import type { Replay } from "../replay.ts";
import { icon, utc } from "./format.ts";

export function ReplayTransport(r: Replay) {
  const last = r.frames.length - 1, f = r.frames[last];
  return `<div class="transport" role="group" aria-label="Replay controls">
<button class="btn btn-primary" data-act="play" aria-label="Play replay">${icon("fa-play")}</button>
<button class="btn" data-act="restart" aria-label="Restart replay">${icon("fa-rotate-left")}</button>
<input type="range" min="0" max="${last}" value="${last}" step="1" aria-label="Replay checkpoint" aria-describedby="scrub-label">
<button class="btn" data-act="end" aria-label="Jump to end">${icon("fa-forward-step")}</button>
</div>
<p class="scrub-label num" id="scrub-label" aria-live="polite">Checkpoint ${f.k} of ${r.checkpoints}, ${utc(f.t)}: final</p>`;
}
