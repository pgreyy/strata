// Anti-manipulation guards: off-hours RWA basis clamp, stale / liquidity-drop freeze, per-candle return clamp.
import { type Dec, D, ZERO, clampDec } from "./decimal.ts";

export type MarketKind = "us_equity" | "commodity" | "crypto";

const nyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" });

function nyParts(unixSec: number): { wd: string; min: number } {
  const parts = nyFmt.formatToParts(new Date(unixSec * 1000));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const hour = Number(get("hour")) % 24;
  return { wd: get("weekday"), min: hour * 60 + Number(get("minute")) };
}

/**
 * Whether the underlying market is open for a price observed at unixSec. Inclusive of the closing snapshot
 * (16:00 ET for equities) so the close becomes the reference price. US holidays are not modelled.
 * us_equity: Mon-Fri 09:30-16:00 ET. commodity (CME gold): Sun 18:00 ET to Fri 17:00 ET.
 */
export function isMarketOpen(kind: MarketKind, unixSec: number): boolean {
  if (kind === "crypto") return true;
  const { wd, min } = nyParts(unixSec);
  if (kind === "us_equity") return !["Sat", "Sun"].includes(wd) && min >= 9 * 60 + 30 && min <= 16 * 60;
  if (wd === "Sat") return false;
  if (wd === "Sun") return min >= 18 * 60;
  if (wd === "Fri") return min <= 17 * 60;
  return true; // the daily 17:00-18:00 break has no hourly snapshot strictly inside it
}

/**
 * Off-hours basis guardrail. While the underlying market is closed, the effective price is held inside
 * [ref * (1 - band), ref * (1 + band)] where ref is the last price observed while the market was open.
 * Before any open-market observation exists there is no reference and prices pass through (flagged).
 */
export function applyBasisGuard(hours: number[], price: Dec[], kind: MarketKind, bandBps: number) {
  const band = D(bandBps).div(10_000);
  let ref: Dec | null = null;
  const out: Dec[] = [];
  const clamped: boolean[] = [];
  const noRef: boolean[] = [];
  for (let i = 0; i < price.length; i++) {
    const open = isMarketOpen(kind, hours[i]);
    if (open || kind === "crypto") {
      ref = price[i];
      out.push(price[i]); clamped.push(false); noRef.push(false);
    } else if (!ref) {
      out.push(price[i]); clamped.push(false); noRef.push(true);
    } else {
      const v = clampDec(price[i], ref.mul(D(1).sub(band)), ref.mul(D(1).add(band)));
      out.push(v); clamped.push(!v.eq(price[i])); noRef.push(false);
    }
  }
  return { price: out, clamped, noRef };
}

export type Observation = { ageSec: number; reserveUsd: Dec | null };

/**
 * A checkpoint is healthy unless its feed is older than maxStaleSec or (for DEX assets, reserve0 given)
 * its pool reserve fell more than dropBps below the reserve at round start. A missing reserve on a DEX
 * asset counts as unhealthy.
 */
export function healthFlags(obs: Observation[], reserve0: Dec | null, dropBps: number, maxStaleSec: number): boolean[] {
  const floor = reserve0 ? reserve0.mul(D(10_000 - dropBps).div(10_000)) : null;
  return obs.map((o) => {
    if (o.ageSec > maxStaleSec) return false;
    if (floor) return o.reserveUsd != null && o.reserveUsd.gte(floor);
    return true;
  });
}

/**
 * Hourly simple returns with guards. r[h-1] is the move from checkpoint h-1 to h. An hour whose start or end
 * checkpoint is unhealthy is frozen at 0 (the move inside an unhealthy window is discarded). Every other
 * return is clamped to [-rMax, +rMax].
 */
export function guardedReturns(price: Dec[], healthy: boolean[] | null, rMaxBps: number) {
  const rMax = D(rMaxBps).div(10_000);
  const r: Dec[] = [];
  const frozen: boolean[] = [];
  const clamped: boolean[] = [];
  for (let h = 1; h < price.length; h++) {
    if (healthy && (!healthy[h - 1] || !healthy[h])) { r.push(ZERO); frozen.push(true); clamped.push(false); continue; }
    const raw = price[h].div(price[h - 1]).sub(1);
    const v = clampDec(raw, rMax.neg(), rMax);
    r.push(v); frozen.push(false); clamped.push(!v.eq(raw));
  }
  return { r, frozen, clamped };
}
