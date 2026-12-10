// Normalize CoinGecko price histories into one shape: prices observed at hour boundaries, oldest first,
// only completed hours. See docs/SPIKE_NOTES.md Spike 01 items 1 to 3 and 14.
import { type Dec, parseNum } from "./decimal.ts";

const HOUR = 3600;

/** price[i] is the price observed at unix second hours[i] (always a multiple of 3600), oldest first. */
export type HourSeries = { hours: number[]; price: Dec[] };

/**
 * Onchain pool OHLCV: data.attributes.ohlcv_list = [[open_ts_s, o, h, l, c, vol_usd], ...], newest first.
 * A bar's close is the price at open_ts + 1h. The newest bar is the unfinished current hour: dropped when
 * open_ts + 1h > nowSec. The oldest bar's open adds one extra observation at its open time.
 */
export function fromPoolOhlcv(json: any, nowSec: number): HourSeries {
  const list = json?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) throw new Error("ohlcv: data.attributes.ohlcv_list missing");
  const at = new Map<number, Dec>();
  const opens = new Map<number, Dec>();
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) throw new Error("ohlcv: malformed row");
    const openTs = Number(row[0]);
    if (!Number.isInteger(openTs) || openTs % HOUR !== 0) throw new Error(`ohlcv: timestamp not hour aligned (${row[0]})`);
    const close = parseNum(row[4], "ohlcv close");
    const open = parseNum(row[1], "ohlcv open");
    if (close.lte(0) || open.lte(0)) throw new Error("ohlcv: non-positive price");
    const closeTs = openTs + HOUR;
    if (closeTs > nowSec) continue; // unfinished hour
    at.set(closeTs, close);
    opens.set(openTs, open);
  }
  for (const [t, p] of opens) if (!at.has(t)) at.set(t, p);
  return sortMap(at);
}

/**
 * Coin market_chart: prices = [[ts_ms, price], ...], oldest first. Hourly points sit on the hour; the last
 * point is a live partial-hour price. Keep only points within toleranceSec of an hour boundary and not
 * later than now; if two land on the same hour keep the one closest to the boundary.
 */
export function fromMarketChart(json: any, nowMs: number, toleranceSec = 300): HourSeries {
  const prices = json?.prices;
  if (!Array.isArray(prices)) throw new Error("market_chart: prices missing");
  const best = new Map<number, { dist: number; p: Dec }>();
  for (const row of prices) {
    if (!Array.isArray(row) || row.length < 2 || row[1] == null) continue; // null price: skip, gap filled later
    const ms = Number(row[0]);
    if (!Number.isFinite(ms) || ms > nowMs) continue;
    const hour = Math.round(ms / 1000 / HOUR) * HOUR;
    const dist = Math.abs(ms / 1000 - hour);
    if (dist > toleranceSec) continue;
    const p = parseNum(row[1], "market_chart price");
    if (p.lte(0)) throw new Error("market_chart: non-positive price");
    const prev = best.get(hour);
    if (!prev || dist < prev.dist) best.set(hour, { dist, p });
  }
  const at = new Map<number, Dec>();
  for (const [h, v] of best) at.set(h, v.p);
  return sortMap(at);
}

function sortMap(m: Map<number, Dec>): HourSeries {
  const hours = [...m.keys()].sort((a, b) => a - b);
  return { hours, price: hours.map((h) => m.get(h)!) };
}

export function lastHour(s: HourSeries): number {
  if (!s.hours.length) throw new Error("empty series");
  return s.hours[s.hours.length - 1];
}

/**
 * Put a series on a fixed hourly grid of `count` points ending at endHour. Missing hours take the last
 * earlier price (zero return) and are flagged. Throws if more than maxFilled hours are missing or the
 * series does not reach back to the first grid hour.
 */
export function toGrid(s: HourSeries, endHour: number, count: number, maxFilled: number): { hours: number[]; price: Dec[]; filled: boolean[] } {
  if (endHour % HOUR !== 0) throw new Error("grid end not hour aligned");
  const first = endHour - (count - 1) * HOUR;
  const hours: number[] = [];
  const price: Dec[] = [];
  const filled: boolean[] = [];
  let j = 0;
  let last: Dec | null = null;
  while (j < s.hours.length && s.hours[j] <= first) last = s.price[j++];
  if (!last) throw new Error("InsufficientHistory: series starts after the grid");
  let nFilled = 0;
  for (let h = first; h <= endHour; h += HOUR) {
    let exact = false;
    while (j < s.hours.length && s.hours[j] <= h) { exact = s.hours[j] === h; last = s.price[j++]; }
    if (h === first) exact = s.hours.includes(first);
    hours.push(h);
    price.push(last!);
    filled.push(!exact);
    if (!exact) nFilled++;
  }
  if (nFilled > maxFilled) throw new Error(`InsufficientHistory: ${nFilled} missing hours > ${maxFilled}`);
  return { hours, price, filled };
}
