import { test } from "node:test";
import assert from "node:assert/strict";
import { D } from "../src/decimal.ts";
import { applyBasisGuard, guardedReturns, healthFlags, isMarketOpen } from "../src/guards.ts";
import { DEFAULTS } from "../src/engine.ts";
import { replaySquads, loadSeries, SQUAD_PICKS, RUN_NOW_SEC } from "../src/fixtures.ts";
import { fromPoolOhlcv } from "../src/series.ts";
import { load } from "../src/fixtures.ts";

const at = (iso: string) => Date.parse(iso) / 1000;

test("market hours: weekends closed, EST and EDT handled, close snapshot counts as open", () => {
  assert.equal(isMarketOpen("us_equity", at("2026-12-05T18:00:00Z")), false, "Saturday");
  assert.equal(isMarketOpen("us_equity", at("2026-12-07T15:00:00Z")), true, "Mon 10:00 EST");
  assert.equal(isMarketOpen("us_equity", at("2026-12-07T14:00:00Z")), false, "Mon 09:00 EST");
  assert.equal(isMarketOpen("us_equity", at("2026-12-04T21:00:00Z")), true, "Fri 16:00 EST close snapshot");
  assert.equal(isMarketOpen("us_equity", at("2026-12-04T22:00:00Z")), false, "Fri 17:00 EST");
  assert.equal(isMarketOpen("us_equity", at("2026-07-06T14:00:00Z")), true, "Mon 10:00 EDT");
  assert.equal(isMarketOpen("commodity", at("2026-12-06T22:00:00Z")), false, "Sun 17:00 EST");
  assert.equal(isMarketOpen("commodity", at("2026-12-06T23:00:00Z")), true, "Sun 18:00 EST");
  assert.equal(isMarketOpen("crypto", at("2026-12-05T18:00:00Z")), true);
});

test("real Sunday data: basis guard holds NVDA within 2% of Friday's close, leaves SPY and gold untouched", () => {
  const fri = at("2026-12-04T21:00:00Z");
  for (const p of SQUAD_PICKS.VAULT) {
    const s = loadSeries(p);
    const g = applyBasisGuard(s.hours, s.price, p.kind, DEFAULTS.basisBandBps);
    const ref = s.price[s.hours.indexOf(p.kind === "us_equity" ? fri : at("2026-12-04T22:00:00Z"))];
    let rawMax = D(0), effMax = D(0);
    s.hours.forEach((h, i) => {
      if (h <= fri + 3600) return;
      rawMax = rawMax.gt(s.price[i].div(ref).sub(1).abs()) ? rawMax : s.price[i].div(ref).sub(1).abs();
      effMax = effMax.gt(g.price[i].div(ref).sub(1).abs()) ? effMax : g.price[i].div(ref).sub(1).abs();
    });
    assert.ok(effMax.lte("0.02"), `${p.id} effective weekend drift ${effMax}`);
    if (p.id.startsWith("NVDA")) assert.ok(rawMax.gt("0.05") && g.clamped.some(Boolean), "NVDA raw drift > 5% and clamped");
    else assert.ok(!g.clamped.some(Boolean), `${p.id} never clamped`);
  }
});

test("real CLAUDIA +110% candle clamps to +35%", () => {
  const s = fromPoolOhlcv(load("sol_ohlcv_Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr"), RUN_NOW_SEC);
  const g = guardedReturns(s.price, null, DEFAULTS.rMaxBps);
  const i = g.clamped.indexOf(true);
  assert.ok(i >= 0);
  assert.ok(g.r.every((x) => x.abs().lte("0.35")));
  assert.ok(g.r.some((x) => x.eq("0.35")));
});

test("synthetic crash: -100% print, zero price guard, and bad wick both clamp", () => {
  const px = [D(1), D("0.000001"), D(1), D(5)];
  const g = guardedReturns(px, null, 3500);
  assert.deepEqual(g.r.map(String), ["-0.35", "0.35", "0.35"]);
});

test("liquidity drop >35% and stale feed freeze the affected hours", () => {
  const r0 = D(1_000_000);
  const obs = [
    { ageSec: 60, reserveUsd: D(1_000_000) },
    { ageSec: 60, reserveUsd: D(900_000) },
    { ageSec: 60, reserveUsd: D(600_000) }, // -40%: unhealthy
    { ageSec: 60, reserveUsd: D(800_000) },
    { ageSec: 9_999, reserveUsd: D(800_000) }, // stale
    { ageSec: 60, reserveUsd: null }, // missing reserve
    { ageSec: 60, reserveUsd: D(800_000) },
  ];
  const health = healthFlags(obs, r0, 3500, 5400);
  assert.deepEqual(health, [true, true, false, true, false, false, true]);
  const px = [1, 1.1, 3, 1.2, 9, 9, 1.3].map((x) => D(x));
  const g = guardedReturns(px, health, 3500);
  assert.deepEqual(g.frozen, [false, true, true, true, true, true]);
  assert.ok(g.r[0].eq("0.1"));
  assert.ok(g.r.slice(1).every((x) => x.isZero()));
  assert.deepEqual(healthFlags([{ ageSec: 10, reserveUsd: null }], null, 3500, 5400), [true], "RWA without reserve check");
});

test("replay grid aligns all 12 assets on 168 hours", () => {
  const { squads } = replaySquads();
  for (const sq of squads) for (const a of sq.assets) assert.equal(a.price.length, 168, a.id);
});
