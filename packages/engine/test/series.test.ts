import { test } from "node:test";
import assert from "node:assert/strict";
import { fromMarketChart, fromPoolOhlcv, toGrid } from "../src/series.ts";
import { HOURLY, DEMO_5M } from "../src/config.ts";
import { load, loadSeries, PICKS, RUN_NOW_SEC } from "./helpers.ts";

const H = HOURLY, M5 = DEMO_5M;
const T0 = 1_800_000_000 - (1_800_000_000 % H);

test("real pool OHLCV: newest-first becomes oldest-first, unfinished hour dropped, hour aligned, no gaps", () => {
  const raw = load("sol_ohlcv_Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw");
  const list = raw.data.attributes.ohlcv_list;
  assert.ok(list[0][0] > list[1][0], "fixture is newest first");
  assert.ok(list[0][0] + H > RUN_NOW_SEC, "newest bar was unfinished at run time");
  const s = fromPoolOhlcv(raw, RUN_NOW_SEC, H);
  assert.equal(s.t.length, 168);
  assert.equal(s.t.at(-1), list[0][0], "last observation = close of the last completed bar");
  for (let i = 1; i < s.t.length; i++) assert.equal(s.t[i] - s.t[i - 1], H);
});

test("real market_chart: live partial point dropped, 168 hour-aligned points", () => {
  for (const p of PICKS.VAULT) {
    const raw = load(p.file);
    assert.notEqual(raw.prices.at(-1)[0] % (H * 1000), 0, "fixture ends with a live point");
    const s = loadSeries(p);
    assert.equal(s.t.length, 168, p.id);
    assert.ok(s.t.every((t) => t % H === 0));
  }
});

test("minute cadence: 5-minute pool bars normalize the same way, unfinished bar dropped", () => {
  const rows = [];
  for (let k = 0; k < 30; k++) rows.unshift([T0 + k * M5, String(1 + k / 100), "0", "0", String(1 + (k + 1) / 100), "1"]);
  const now = T0 + 29 * M5 + 100; // bar 29 still open
  const s = fromPoolOhlcv({ data: { attributes: { ohlcv_list: rows } } }, now, M5);
  assert.equal(s.t.length, 30, "29 closes + oldest open");
  assert.equal(s.t[0], T0);
  assert.equal(s.t.at(-1), T0 + 29 * M5);
  assert.equal(s.price.at(-1)!.toString(), "1.29");
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[T0 + 60, 1, 1, 1, 1, 1]] } } }, now, M5), /not aligned to 300s/);
});

test("minute cadence: market_chart 5-minute points snap within 60s, others skipped", () => {
  const ms = (s: number) => s * 1000;
  const s = fromMarketChart({ prices: [[ms(T0 + 20), 1], [ms(T0 + M5 - 50), 2], [ms(T0 + 2 * M5 + 150), 3], [ms(T0 + 3 * M5 + 5), 4]] }, ms(T0 + 3 * M5 + 30), M5);
  assert.deepEqual(s.t, [T0, T0 + M5, T0 + 3 * M5]);
  assert.deepEqual(s.price.map(String), ["1", "2", "4"]);
});

test("synthetic OHLCV: string numbers, unsorted, duplicates, unfinished bar", () => {
  const json = { data: { attributes: { ohlcv_list: [
    [T0 + 2 * H, "1.3", "1.3", "1.3", "1.35", "10"],
    [T0, "1.0", "1.1", "0.9", "1.1", "5"],
    [T0 + H, "1.1", "1.3", "1.1", "1.25", "7"],
    [T0, "1.0", "1.1", "0.9", "1.1", "5"],
  ] } } };
  const s = fromPoolOhlcv(json, T0 + 2.5 * H, H);
  assert.deepEqual(s.t, [T0, T0 + H, T0 + 2 * H]);
  assert.deepEqual(s.price.map(String), ["1", "1.1", "1.25"]);
});

test("synthetic OHLCV rejects bad rows", () => {
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[T0 + 5, 1, 1, 1, 1, 1]] } } }, T0 + 9 * H, H), /not aligned/);
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[T0, 1, 1, 1, 0, 1]] } } }, T0 + 9 * H, H), /non-positive/);
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[T0, 1, 1, 1, "NaN", 1]] } } }, T0 + 9 * H, H), /finite/);
  assert.throws(() => fromPoolOhlcv({ data: {} }, T0, H), /missing/);
});

test("toGrid forward-fills and flags gaps, throws only with no data before the grid", () => {
  const s = fromMarketChart({ prices: [[T0 * 1000, 1], [(T0 + 3 * H) * 1000, 2]] }, (T0 + 9 * H) * 1000, H);
  const g = toGrid(s, T0 + 4 * H, 5, H);
  assert.deepEqual(g.price.map(String), ["1", "1", "1", "2", "2"]);
  assert.deepEqual(g.filled, [false, true, true, false, true]);
  assert.equal(g.nFilled, 3);
  assert.throws(() => toGrid(s, T0 + 4 * H, 6, H), /InsufficientHistory/);
  assert.throws(() => toGrid(s, T0 + 4 * H + 1, 5, H), /not aligned/);
});
