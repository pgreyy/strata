// Team lane: team colour edge plus icon (colour is never the only signal), name, its assets with a value each,
// players and points, house entry labelled "house", and an optional score and join button.
import { esc, icon, num, plural } from "./format.ts";

export type LaneAsset = { symbol: string; name: string; value: string; cls?: string };
export type LaneProps = {
  key: string; icon: string; name: string; idx: number;
  assets: LaneAsset[]; assetsLabel: string;
  entries: number; pool: number; house: number;
  score?: { label: string; value: string; live?: boolean; cls?: string };
  join?: boolean; winner?: boolean; note?: string;
};

export function TeamLane(p: LaneProps) {
  const players = `${plural(p.entries, "player", "players")}${p.house ? " + house" : ""}`;
  return `<li class="lane" data-team="${p.key}" data-idx="${p.idx}">
<h3>${icon(p.icon)} ${esc(p.name)}${p.winner ? ` <span class="win-tag">${icon("fa-trophy")} Winner</span>` : ""}</h3>
${p.score ? `<p class="lane-score"><span class="muted">${esc(p.score.label)}</span> <b class="num ${p.score.cls ?? ""}"${p.score.live ? ` data-live="${p.idx}"` : ""}>${esc(p.score.value)}</b></p>` : ""}
<ul class="assets" aria-label="${esc(p.assetsLabel)}">${p.assets.map((a) => `<li><span title="${esc(a.name)}">${esc(a.symbol)}</span><span class="num ${a.cls ?? ""}">${esc(a.value)}</span></li>`).join("")}</ul>
<p class="lane-meta">${icon("fa-users")} ${players} · <span class="num">${num(p.pool)}</span> ${p.pool === 1 ? "point" : "points"}</p>
${p.note ? `<p class="fine">${esc(p.note)}</p>` : ""}
${p.join ? `<button class="btn btn-primary join" data-team="${p.idx}">${icon("fa-right-to-bracket")} Join ${esc(p.name)}</button>` : ""}
</li>`;
}

export const Lanes = (items: string[], label: string) => `<ul class="lanes" aria-label="${esc(label)}">${items.join("")}</ul>`;
