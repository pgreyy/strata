import { test } from "node:test";
import assert from "node:assert/strict";
import { fromMarketChart, fromPoolOhlcv, toGrid } from "../src/series.ts";
import { load, RUN_NOW_SEC, SQUAD_PICKS, loadSeries } from "../src/fixtures.ts";

const H = 3600;

test("real pool OHLCV: newest-first input becomes oldest-first, unfinished hour dropped, hour aligned, no gaps", () => {
  const raw = load("sol_ohlcv_Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw");
  const list = raw.data.attributes.ohlcv_list;
  assert.ok(list[0][0] > list[1][0], "fixture is newest first");
  const newestOpen = list[0][0];
  assert.ok(newestOpen + H > RUN_NOW_SEC, "fixture's newest bar was unfinished at run time");
  const s = fromPoolOhlcv(raw, RUN_NOW_SEC);
  assert.equal(s.hours.length, 168); // 167 completed closes + oldest open
  assert.equal(s.hours.at(-1), newestOpen, "last observation = close of the last completed bar");
  for (let i = 1; i < s.hours.length; i++) assert.equal(s.hours[i] - s.hours[i - 1], H);
  assert.ok(s.price.every((p) => p.gt(0)));
});

test("real market_chart: live partial-hour point dropped, 168 hour-aligned points", () => {
  for (const p of SQUAD_PICKS.VAULT) {
    const raw = load(p.file);
    const lastMs = raw.prices.at(-1)[0];
    assert.notEqual(lastMs % (H * 1000), 0, "fixture ends with a live point");
    const s = loadSeries(p);
    assert.equal(s.hours.length, 168, p.id);
    assert.ok(s.hours.every((h) => h % H === 0));
    assert.ok(s.hours.at(-1)! * 1000 < lastMs);
  }
});

test("synthetic OHLCV: string numbers, unsorted, duplicates, unfinished bar", () => {
  const t0 = 1_800_000_000 - (1_800_000_000 % H);
  const json = { data: { attributes: { ohlcv_list: [
    [t0 + 2 * H, "1.3", "1.3", "1.3", "1.35", "10"], // unfinished at now = t0 + 2.5h
    [t0, "1.0", "1.1", "0.9", "1.1", "5"],
    [t0 + H, "1.1", "1.3", "1.1", "1.25", "7"],
    [t0, "1.0", "1.1", "0.9", "1.1", "5"],
  ] } } };
  const s = fromPoolOhlcv(json, t0 + 2.5 * H);
  assert.deepEqual(s.hours, [t0, t0 + H, t0 + 2 * H]);
  assert.deepEqual(s.price.map(String), ["1", "1.1", "1.25"]);
});

test("synthetic OHLCV rejects bad rows", () => {
  const t0 = 1_800_000_000 - (1_800_000_000 % H);
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[t0 + 5, 1, 1, 1, 1, 1]] } } }, t0 + 9 * H), /hour aligned/);
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[t0, 1, 1, 1, 0, 1]] } } }, t0 + 9 * H), /non-positive/);
  assert.throws(() => fromPoolOhlcv({ data: { attributes: { ohlcv_list: [[t0, 1, 1, 1, "NaN", 1]] } } }, t0 + 9 * H), /finite/);
  assert.throws(() => fromPoolOhlcv({ data: {} }, t0), /missing/);
});

test("synthetic market_chart: off-hour points, nulls and future points skipped", () => {
  const t0 = 1_800_000_000 - (1_800_000_000 % H);
  const ms = (s: number) => s * 1000;
  const s = fromMarketChart({ prices: [[ms(t0), 10], [ms(t0 + 60), 10.5], [ms(t0 + H), null], [ms(t0 + 2 * H + 30), 12], [ms(t0 + 2 * H + 1700), 13], [ms(t0 + 9 * H), 99]] }, ms(t0 + 3 * H));
  assert.deepEqual(s.hours, [t0, t0 + 2 * H]);
  assert.deepEqual(s.price.map(String), ["10", "12"]);
});

test("toGrid forward-fills and flags gaps, and refuses too many", () => {
  const t0 = 1_800_000_000 - (1_800_000_000 % H);
  const s = fromMarketChart({ prices: [[t0 * 1000, 1], [(t0 + 3 * H) * 1000, 2]] }, (t0 + 9 * H) * 1000);
  const g = toGrid(s, t0 + 4 * H, 5, 3);
  assert.deepEqual(g.price.map(String), ["1", "1", "1", "2", "2"]);
  assert.deepEqual(g.filled, [false, true, true, false, true]);
  assert.throws(() => toGrid(s, t0 + 4 * H, 5, 2), /InsufficientHistory/);
  assert.throws(() => toGrid(s, t0 + 4 * H, 6, 9), /starts after/);
});
