import { test } from "node:test";
import assert from "node:assert/strict";
import { D } from "../src/decimal.ts";
import { applyBasisGuard, basisReference, guardedReturns, isMarketOpen, liquidityCheck } from "../src/guards.ts";
import { fromPoolOhlcv } from "../src/series.ts";
import { engineConfig, HOURLY } from "../src/config.ts";
import { load, loadSeries, PICKS, RUN_NOW_SEC } from "./helpers.ts";

const at = (iso: string) => Date.parse(iso) / 1000;
const C = engineConfig();

test("market hours: weekends closed, EST and EDT, close snapshot open, gold daily break", () => {
  assert.equal(isMarketOpen("us_equity", at("2026-12-05T18:00:00Z")), false, "Saturday");
  assert.equal(isMarketOpen("us_equity", at("2026-12-07T15:00:00Z")), true, "Mon 10:00 EST");
  assert.equal(isMarketOpen("us_equity", at("2026-12-07T14:00:00Z")), false, "Mon 09:00 EST");
  assert.equal(isMarketOpen("us_equity", at("2026-12-07T14:30:00Z")), true, "Mon 09:30 EST open");
  assert.equal(isMarketOpen("us_equity", at("2026-12-04T21:00:00Z")), true, "Fri 16:00 EST close snapshot");
  assert.equal(isMarketOpen("us_equity", at("2026-12-04T21:05:00Z")), false, "Fri 16:05 EST (5-minute cadence)");
  assert.equal(isMarketOpen("us_equity", at("2026-07-06T14:00:00Z")), true, "Mon 10:00 EDT");
  assert.equal(isMarketOpen("commodity", at("2026-12-06T22:00:00Z")), false, "Sun 17:00 EST");
  assert.equal(isMarketOpen("commodity", at("2026-12-06T23:00:00Z")), true, "Sun 18:00 EST");
  assert.equal(isMarketOpen("commodity", at("2026-12-08T22:30:00Z")), false, "Tue 17:30 EST daily break");
  assert.equal(isMarketOpen("crypto", at("2026-12-05T18:00:00Z")), true);
});

test("real Sunday data: basis guard holds NVDA within 2% of Friday's close, leaves SPY and gold untouched", () => {
  const fri = at("2026-12-04T21:00:00Z");
  for (const p of PICKS.VAULT) {
    const s = loadSeries(p);
    const g = applyBasisGuard(s.t, s.price, p.kind, C.basisBandBps);
    const ref = s.price[s.t.indexOf(p.kind === "us_equity" ? fri : at("2026-12-04T22:00:00Z"))];
    let rawMax = D(0), effMax = D(0);
    s.t.forEach((t, i) => {
      if (t <= fri + HOURLY) return;
      rawMax = Decimal_max(rawMax, s.price[i].div(ref).sub(1).abs());
      effMax = Decimal_max(effMax, g.price[i].div(ref).sub(1).abs());
    });
    assert.ok(effMax.lte("0.02"), `${p.id} effective weekend drift ${effMax}`);
    if (p.symbol === "NVDAx") assert.ok(rawMax.gt("0.05") && g.clamped.some(Boolean), "NVDA raw drift > 5% and clamped");
    else assert.ok(!g.clamped.some(Boolean), `${p.id} never clamped`);
  }
});
const Decimal_max = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => (a.gt(b) ? a : b);

test("basis reference carries Friday's close into a weekend round", () => {
  const p = PICKS.VAULT[0];
  const s = loadSeries(p);
  const startSat = at("2026-12-05T12:00:00Z");
  const ref = basisReference(s.t, s.price, p.kind, startSat)!;
  assert.equal(ref.t, at("2026-12-04T21:00:00Z"));
  const i = s.t.indexOf(startSat);
  const round = applyBasisGuard(s.t.slice(i), s.price.slice(i), p.kind, C.basisBandBps, ref);
  const band = D(ref.price).mul("0.02");
  assert.ok(round.price.every((x) => x.sub(ref.price).abs().lte(band)));
  assert.equal(basisReference(s.t, s.price, "crypto", startSat), null);
});

test("real CLAUDIA +110% candle clamps to +35%", () => {
  const s = fromPoolOhlcv(load("sol_ohlcv_Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr"), RUN_NOW_SEC, HOURLY);
  const g = guardedReturns(s.price, null, C.rMaxBps);
  assert.ok(g.clamped.some(Boolean));
  assert.ok(g.r.every((x) => x.abs().lte("0.35")));
  assert.ok(g.r.some((x) => x.eq("0.35")));
});

test("synthetic crash, near-zero print and wick all clamp", () => {
  const g = guardedReturns([D(1), D("0.000001"), D(1), D(5)], null, 3500);
  assert.deepEqual(g.r.map(String), ["-0.35", "0.35", "0.35"]);
});

test("gap freeze: a gap-filled checkpoint freezes both intervals touching it", () => {
  const px = [1, 1.1, 1.5, 1.2, 1.3].map((x) => D(x));
  const g = guardedReturns(px, [true, true, false, true, true], 3500);
  assert.deepEqual(g.frozen, [false, true, true, false]);
  assert.ok(g.r[0].eq("0.1") && g.r[1].isZero() && g.r[2].isZero());
  const all = guardedReturns(px, null, 3500, true);
  assert.ok(all.frozen.every(Boolean) && all.r.every((x) => x.isZero()));
});

test("liquidity check: start vs settlement reserve only", () => {
  assert.deepEqual(liquidityCheck("1000000", "700000", true, 3500), { ok: true, reason: "ok", dropBps: 3000 });
  assert.deepEqual(liquidityCheck("1000000", "650000", true, 3500), { ok: true, reason: "ok", dropBps: 3500 }, "exactly 35% passes");
  assert.deepEqual(liquidityCheck("1000000", "640000", true, 3500), { ok: false, reason: "reserve_drop", dropBps: 3600 });
  assert.deepEqual(liquidityCheck("1000000", "3000000", true, 3500), { ok: true, reason: "ok", dropBps: 0 }, "growth is fine");
  assert.equal(liquidityCheck("1000000", null, true, 3500).reason, "missing_reserve");
  assert.equal(liquidityCheck("0", "5", true, 3500).reason, "missing_reserve");
  assert.equal(liquidityCheck(null, null, false, 3500).reason, "not_dex");
});
