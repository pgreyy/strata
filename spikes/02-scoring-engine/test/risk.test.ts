import { test } from "node:test";
import assert from "node:assert/strict";
import { D } from "../src/decimal.ts";
import { ercWeights, kappas, logReturnSigma, WEIGHT_SCALE } from "../src/risk.ts";
import { DEFAULTS } from "../src/engine.ts";
import { replay } from "../replay.ts";
import { mulberry32 } from "../fairness.ts";

const sum = (w: bigint[]) => w.reduce((a, b) => a + b, 0n);

test("real fixtures: ERC weights sum to exactly 1, positive, lower sigma gets higher weight", () => {
  const r = replay();
  for (const s of r.results) {
    assert.equal(sum(s.weights), WEIGHT_SCALE, s.archetype);
    assert.ok(s.weights.every((w) => w > 0n));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      if (s.assetSigmas[i].lt(s.assetSigmas[j])) assert.ok(s.weights[i] >= s.weights[j], `${s.archetype} ${i} vs ${j}`);
  }
});

test("1000 random sigma triples: exact sum, all positive, no NaN", () => {
  const rand = mulberry32(7);
  for (let k = 0; k < 1000; k++) {
    const sig = [0, 1, 2].map(() => D((rand() ** 4 * 0.2).toFixed(12)));
    const w = ercWeights(sig, DEFAULTS.sigmaMin);
    assert.equal(sum(w), WEIGHT_SCALE);
    assert.ok(w.every((x) => x > 0n));
  }
});

test("zero and near-zero volatility hit sigma_min: no divide-by-zero, weight bounded", () => {
  const w = ercWeights([D(0), D("1e-30"), D("0.05")], DEFAULTS.sigmaMin);
  assert.equal(sum(w), WEIGHT_SCALE);
  assert.equal(w[0], w[1], "both floored to the same sigma");
  // with the 0.1%/h floor, a flat asset can hold at most 50/(50+50+1) of a squad against a 5%/h asset
  assert.ok(w[0] < (WEIGHT_SCALE * 50n) / 100n);
  const flat = logReturnSigma([D(1), D(1), D(1), D(1)], DEFAULTS.sigmaMin);
  assert.ok(flat.eq(DEFAULTS.sigmaMin));
});

test("kappa: higher-vol squads scale down, lower-vol scale up, both clamped", () => {
  const { target, kappa } = kappas([D("0.002"), D("0.015"), D("0.03"), D("0.5")], DEFAULTS);
  assert.ok(target.eq(D("0.0225")), "median of 0.015 and 0.03");
  assert.ok(kappa[0].eq(DEFAULTS.kappaMax), "low vol capped at kappa_max");
  assert.ok(kappa[1].gt(1) && kappa[2].lt(1));
  assert.ok(kappa[3].eq(DEFAULTS.kappaMin), "extreme vol floored at kappa_min");
  const hi = kappas([D("0.2"), D("0.3")], DEFAULTS);
  assert.ok(hi.target.eq(DEFAULTS.sigmaHigh), "target clamped to sigma_high");
  const lo = kappas([D("0.0001"), D("0.0002")], DEFAULTS);
  assert.ok(lo.target.eq(DEFAULTS.sigmaLow), "target clamped to sigma_low");
});
