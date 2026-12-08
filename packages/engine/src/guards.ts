// Anti-manipulation guards: off-hours RWA basis clamp, per-candle return clamp, gap freeze, start/settlement
// liquidity check. No hourly worker: liquidity is compared at draft time and at settlement only.
import { type Dec, D, ZERO, clampDec } from "./decimal.ts";

export type MarketKind = "us_equity" | "commodity" | "crypto";

const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" });

function nyParts(unixSec: number): { wd: string; min: number } {
  const parts = nyFmt.formatToParts(new Date(unixSec * 1000));
  const get = (k: string) => parts.find((p) => p.type === k)!.value;
  return { wd: get("weekday"), min: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/**
 * Whether the underlying market is open for a price observed at unixSec (inclusive of the closing snapshot).
 * us_equity: Mon-Fri 09:30-16:00 ET. commodity (CME gold): Sun 18:00 ET to Fri 17:00 ET, daily 17:00-18:00 break.
 * US market holidays are not modelled in v1.
 */
export function isMarketOpen(kind: MarketKind, unixSec: number): boolean {
  if (kind === "crypto") return true;
  const { wd, min } = nyParts(unixSec);
  if (kind === "us_equity") return !["Sat", "Sun"].includes(wd) && min >= 9 * 60 + 30 && min <= 16 * 60;
  if (wd === "Sat") return false;
  if (wd === "Sun") return min >= 18 * 60;
  if (wd === "Fri") return min <= 17 * 60;
  return !(min > 17 * 60 && min < 18 * 60);
}

export type BasisRef = { t: number; price: string } | null;

/** Last open-market observation at or before `uptoT` (the reference carried into the round). */
export function basisReference(t: number[], price: Dec[], kind: MarketKind, uptoT: number): BasisRef {
  if (kind === "crypto") return null;
  for (let i = t.length - 1; i >= 0; i--) if (t[i] <= uptoT && isMarketOpen(kind, t[i])) return { t: t[i], price: price[i].toString() };
  return null;
}

/**
 * While the underlying market is closed, hold the effective price within ref * (1 +/- band); ref is the last
 * open-market price (seeded from `initialRef`). With no reference yet, prices pass through.
 */
export function applyBasisGuard(t: number[], price: Dec[], kind: MarketKind, bandBps: number, initialRef: BasisRef = null) {
  const band = D(bandBps).div(10_000);
  let ref: Dec | null = initialRef ? D(initialRef.price) : null;
  const out: Dec[] = [];
  const clamped: boolean[] = [];
  for (let i = 0; i < price.length; i++) {
    if (kind === "crypto" || isMarketOpen(kind, t[i])) { ref = price[i]; out.push(price[i]); clamped.push(false); continue; }
    if (!ref) { out.push(price[i]); clamped.push(false); continue; }
    const v = clampDec(price[i], ref.mul(D(1).sub(band)), ref.mul(D(1).add(band)));
    out.push(v); clamped.push(!v.eq(price[i]));
  }
  return { price: out, clamped };
}

/**
 * Interval returns r[k] = price[k+1] / price[k] - 1, clamped to +/- rMax. An interval is frozen to 0 when either end
 * is unhealthy (a gap-filled checkpoint), or when the whole asset is frozen.
 */
export function guardedReturns(price: Dec[], healthy: boolean[] | null, rMaxBps: number, frozenAll = false) {
  const rMax = D(rMaxBps).div(10_000);
  const r: Dec[] = [], frozen: boolean[] = [], clamped: boolean[] = [];
  for (let k = 1; k < price.length; k++) {
    if (frozenAll || (healthy && (!healthy[k - 1] || !healthy[k]))) { r.push(ZERO); frozen.push(true); clamped.push(false); continue; }
    const raw = price[k].div(price[k - 1]).sub(1);
    const v = clampDec(raw, rMax.neg(), rMax);
    r.push(v); frozen.push(false); clamped.push(!v.eq(raw));
  }
  return { r, frozen, clamped };
}

export type LiquidityVerdict = { ok: boolean; reason: "ok" | "not_dex" | "missing_reserve" | "reserve_drop"; dropBps: number | null };

/**
 * Start/settlement liquidity check for DEX assets: frozen for the whole round if either reserve is missing or the
 * settlement reserve is more than dropBps below the draft reserve. Non-DEX assets (reserve not tracked) pass.
 */
export function liquidityCheck(reserveAtDraft: string | null, reserveAtSettle: string | null, isDex: boolean, dropBps: number): LiquidityVerdict {
  if (!isDex) return { ok: true, reason: "not_dex", dropBps: null };
  if (reserveAtDraft == null || reserveAtSettle == null) return { ok: false, reason: "missing_reserve", dropBps: null };
  const a = D(reserveAtDraft), b = D(reserveAtSettle);
  if (a.lte(0)) return { ok: false, reason: "missing_reserve", dropBps: null };
  const drop = Math.max(0, Math.round(a.sub(b).div(a).mul(10_000).toNumber()));
  return drop > dropBps ? { ok: false, reason: "reserve_drop", dropBps: drop } : { ok: true, reason: "ok", dropBps: drop };
}
