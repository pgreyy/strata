// Round header: round number, state word (open, running, settled), checkpoint counter, countdown.
import { esc, icon, left, utc } from "./format.ts";

export type RoundHeaderProps = { id: string; state: "open" | "running" | "settled"; startTs: number; endTs: number; now: number; checkpoints?: number; heading?: string; level?: 2 | 3 };

const STATE = { open: ["fa-door-open", "open"], running: ["fa-stopwatch", "running"], settled: ["fa-flag-checkered", "settled"] } as const;

export function RoundHeader(p: RoundHeaderProps) {
  const n = p.checkpoints ?? 24;
  const step = (p.endTs - p.startTs) / n;
  const [ic, word] = STATE[p.state];
  const k = p.state === "running" ? Math.min(n, Math.max(0, Math.floor((p.now - p.startTs) / step))) : p.state === "settled" ? n : 0;
  const count = p.state === "open"
    ? `<span>Entries close in <b class="num" data-until="${p.startTs}">${left(p.startTs, p.now)}</b></span>`
    : p.state === "running"
      ? `<span>Ends in <b class="num" data-until="${p.endTs}">${left(p.endTs, p.now)}</b></span>`
      : `<span class="muted">${utc(p.startTs)} to ${utc(p.endTs)}</span>`;
  const h = p.level ?? 2;
  return `<div class="round-head">
<h${h} class="rh-title">${p.heading ? `${esc(p.heading)} <span class="muted rh-id">Round <span class="num">${esc(p.id)}</span></span>` : `Round <span class="num">${esc(p.id)}</span>`}</h${h}>
<span class="state" data-state="${p.state}">${icon(ic)} ${word}</span>
<span>Checkpoint <b class="num">${k}</b> of ${n}</span>
${count}
</div>`;
}
