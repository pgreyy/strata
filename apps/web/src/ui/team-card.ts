// Team card: name with icon, tagline, asset chips, score, return and max drawdown, a pool bar (filled by scaleX) and the
// join button, which is the card's only action. The team's colour always comes with its icon and name.
import type { TeamView } from "../state.ts";
import { COPY, PHASES, TERM } from "./copy.ts";
import { esc, icon, num, pct, signed2, tone } from "./format.ts";

/** The boost multiplier at `now`, as the program computes it (bps rounded down), shown with two decimals. */
export function boostX(open: number, start: number, now: number) {
  const bps = now <= open || start <= open ? 12_500 : now >= start ? 10_000 : 12_500 - Math.ceil((2_500 * (now - open)) / (start - open));
  return `${(Math.floor(bps / 100) / 100).toFixed(2)}x`;
}

export type CardMode = "open" | "racing";

function chip(a: TeamView["assets"][number], mode: CardMode) {
  let val = "", cls = "";
  if (mode === "open") val = `${a.weightPct}%`;
  else if (a.excluded) { val = COPY.card.excluded; cls = "muted"; }
  else if (a.change == null) { val = COPY.card.noPrice; cls = "muted"; }
  else { val = pct(a.change); cls = tone(a.change); }
  return `<li class="token-chip" title="${esc(a.name)} (${esc(a.symbol)})"><span class="sym">${esc(a.symbol)}</span><span class="num ${cls}">${esc(val)}</span></li>`;
}

/** `boost`: the round's entry window, for the live boost readout (version 2 rounds only). */
export function TeamCard(t: TeamView, o: { mode: CardMode; roundId: string; total: number; joinable?: boolean; boost?: { open: number; start: number; now: number }; movable?: boolean }) {
  const share = o.total > 0 ? t.pool / o.total : 0;
  const players = `${num(t.entries)} ${t.entries === 1 ? "player" : "players"}${t.house ? ` + house ${num(t.house)} pt` : ""}`;
  const head = o.mode === "racing"
    ? t.provisionalPct == null
      ? `<span class="card-score num muted" title="No live price">n/a</span>`
      : `<span class="card-score num ${tone(t.provisionalPct)}" title="${COPY.card.provisional}: live risk-scaled move, no drawdown yet">${signed2(t.provisionalPct)}</span>`
    : o.boost
      ? `<span class="card-boost num" title="${esc(PHASES.boostTip)}" data-boost-open="${o.boost.open}" data-boost-start="${o.boost.start}"><span class="boost-k">${PHASES.boost}</span> ${boostX(o.boost.open, o.boost.start, o.boost.now)}</span>`
      : `<span class="card-score muted">${COPY.card.notStarted}</span>`;
  const stats = o.mode === "racing"
    ? `<div><p class="stat-k">${COPY.card.return} (live)</p><p class="stat-v num ${tone(t.provisionalReturnPct ?? 0)}">${t.provisionalReturnPct == null ? "n/a" : `${signed2(t.provisionalReturnPct)}%`}</p></div>
<div><p class="stat-k">${COPY.card.mdd}</p><p class="stat-v muted">${COPY.card.atSettlement}</p></div>`
    : `<div><p class="stat-k">${COPY.card.riskScale}</p><p class="stat-v num">x${t.kappa.toFixed(2)}</p></div>
<div><p class="stat-k">${COPY.card.mdd}</p><p class="stat-v muted">${COPY.card.notStarted}</p></div>`;
  const drained = o.mode === "racing" && t.assets.some((a) => a.excluded)
    ? `<p class="fine">${esc(COPY.card.drainedNote)}</p>` : "";
  // the button sits in a row: once this wallet has a position and entries are open, the page adds "+ Top up" beside it
  const join = o.mode === "open"
    ? `<div class="join-row"><button type="button" class="pill-btn join-btn" data-team="${t.idx}" data-round="${esc(o.roundId)}"${o.joinable === false ? " disabled" : ""}>${icon("fa-ticket")} <span class="join-label">${COPY.card.join} ${esc(t.short)}</span></button></div>`
    : o.movable ? `<div class="join-row move-row" data-move-round="${esc(o.roundId)}" data-team="${t.idx}" hidden></div>` : "";
  return `<article class="team-card" data-team="${t.key}" data-idx="${t.idx}" aria-labelledby="tc-${o.mode}-${t.key}">
<div class="tc-head">
<div><h3 id="tc-${o.mode}-${t.key}" class="team-name">${icon(t.icon)} ${esc(t.short)}</h3><p class="tagline">${esc(t.tagline)}</p></div>
${head}
</div>
<ul class="token-chips" aria-label="${esc(t.short)} assets${o.mode === "open" ? " and weights" : ", live price change"}">${t.assets.map((a) => chip(a, o.mode)).join("")}</ul>
${drained}
<div class="stat-pair">${stats}</div>
<div class="pool">
<p class="pool-meta"><span>${COPY.card.pool}: ${players}</span><span class="num">${num(t.pool)} pts (${(share * 100).toFixed(1)}%)</span></p>
<div class="pool-track"><div class="pool-fill" style="transform:scaleX(${share.toFixed(4)})"></div></div>
</div>
${join}
</article>`;
}

export const TeamGrid = (cards: string[], label: string) => `<div class="team-grid" role="list" aria-label="${esc(label)}">${cards.map((c) => `<div role="listitem">${c}</div>`).join("")}</div>`;
export { TERM };
