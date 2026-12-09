// Edge states: no round, stale price, missing price, tie. Each states what is true and offers one next action.
import { esc, icon } from "./format.ts";

export type EdgeKind = "no-round" | "stale" | "missing" | "tie" | "no-replay";
const ICON: Record<EdgeKind, string> = { "no-round": "fa-hourglass-half", stale: "fa-clock-rotate-left", missing: "fa-circle-question", tie: "fa-equals", "no-replay": "fa-film" };

export function EdgeState(kind: EdgeKind, text: string, action: { label: string; href: string; icon: string }) {
  return `<div class="edge" data-edge="${kind}" role="note">
<p>${icon(ICON[kind])} ${esc(text)}</p>
<a class="btn" href="${esc(action.href)}">${icon(action.icon)} ${esc(action.label)}</a>
</div>`;
}
