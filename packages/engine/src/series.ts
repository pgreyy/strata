// Normalize CoinGecko price histories to one shape: prices observed at checkpoint boundaries (a multiple of the
// cadence), oldest first, completed intervals only. Hourly (3600 s) and demo (300 s) cadences share this code.
import { type Dec, parseNum } from "./decimal.ts";

/** price[i] is the price observed at unix second t[i]; t is a multiple of the cadence, ascending. */
export type Series = { t: number[]; price: Dec[] };

/**
 * Onchain pool OHLCV: data.attributes.ohlcv_list = [[open_ts_s, o, h, l, c, vol], ...], newest first.
 * A bar's close is the price at open + cadence. Unfinished bars (open + cadence > now) are dropped. A bar's open is
 * used as the price at its open time only where no close exists there (the oldest bar, or after a missing bar), so a
 * single missing bar is bridged by real observations. Values may be numbers or numeric strings.
 */
export function fromPoolOhlcv(json: any, nowSec: number, cadenceSec: number): Series {
  const list = json?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) throw new Error("ohlcv: data.attributes.ohlcv_list missing");
  const at = new Map<number, Dec>();
  const opens = new Map<number, Dec>();
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) throw new Error("ohlcv: malformed row");
    const openTs = Number(row[0]);
    if (!Number.isInteger(openTs) || openTs % cadenceSec !== 0) throw new Error(`ohlcv: timestamp ${row[0]} not aligned to ${cadenceSec}s`);
    const open = parseNum(row[1], "ohlcv open");
    const close = parseNum(row[4], "ohlcv close");
    if (close.lte(0) || open.lte(0)) throw new Error("ohlcv: non-positive price");
    if (openTs + cadenceSec > nowSec) continue;
    at.set(openTs + cadenceSec, close);
    opens.set(openTs, open);
  }
  for (const [t, p] of opens) if (!at.has(t)) at.set(t, p);
  return sorted(at);
}

/**
 * Coin market_chart (or market_chart/range): prices = [[ts_ms, price], ...]. Keeps points within toleranceSec of a
 * cadence boundary and not after now, snapping them to the boundary (closest wins). This drops the live partial point.
 */
export function fromMarketChart(json: any, nowMs: number, cadenceSec: number, toleranceSec = Math.min(300, cadenceSec / 5)): Series {
  const prices = json?.prices;
  if (!Array.isArray(prices)) throw new Error("market_chart: prices missing");
  const best = new Map<number, { dist: number; p: Dec }>();
  for (const row of prices) {
    if (!Array.isArray(row) || row.length < 2 || row[1] == null) continue;
    const ms = Number(row[0]);
    if (!Number.isFinite(ms) || ms > nowMs) continue;
    const t = Math.round(ms / 1000 / cadenceSec) * cadenceSec;
    const dist = Math.abs(ms / 1000 - t);
    if (dist > toleranceSec) continue;
    const p = parseNum(row[1], "market_chart price");
    if (p.lte(0)) throw new Error("market_chart: non-positive price");
    const prev = best.get(t);
    if (!prev || dist < prev.dist) best.set(t, { dist, p });
  }
  const at = new Map<number, Dec>();
  for (const [t, v] of best) at.set(t, v.p);
  return sorted(at);
}

function sorted(m: Map<number, Dec>): Series {
  const t = [...m.keys()].sort((a, b) => a - b);
  return { t, price: t.map((x) => m.get(x)!) };
}

export function lastT(s: Series): number {
  if (!s.t.length) throw new Error("empty series");
  return s.t[s.t.length - 1];
}

export type Grid = { t: number[]; price: Dec[]; filled: boolean[]; nFilled: number };

/**
 * Put a series on a fixed grid of `count` checkpoints ending at `end`. Missing checkpoints take the last earlier price
 * and are flagged `filled`. Throws only if nothing exists at or before the first checkpoint.
 */
export function toGrid(s: Series, end: number, count: number, cadenceSec: number): Grid {
  if (end % cadenceSec !== 0) throw new Error("grid end not aligned to cadence");
  const first = end - (count - 1) * cadenceSec;
  const t: number[] = [], price: Dec[] = [], filled: boolean[] = [];
  let j = 0;
  let last: Dec | null = null;
  while (j < s.t.length && s.t[j] < first) last = s.price[j++];
  let nFilled = 0;
  for (let x = first; x <= end; x += cadenceSec) {
    let exact = false;
    while (j < s.t.length && s.t[j] <= x) { exact = s.t[j] === x; last = s.price[j++]; }
    if (!last) throw new Error("InsufficientHistory: series starts after the grid");
    t.push(x); price.push(last); filled.push(!exact);
    if (!exact) nFilled++;
  }
  return { t, price, filled, nFilled };
}
