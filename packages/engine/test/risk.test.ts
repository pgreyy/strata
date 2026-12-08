import { test } from "node:test";
import assert from "node:assert/strict";
import { D } from "../src/decimal.ts";
import { ercWeights, kappas, logReturnSigma, WEIGHT_SCALE } from "../src/risk.ts";
import { engineConfig, DEMO_5M } from "../src/config.ts";
import { buildSnapshot } from "../src/round.ts";
import { mulberry32, replayRound } from "./helpers.ts";

const C = engineConfig();
const sum = (w: bigint[]) => w.reduce((a, b) => a + b, 0n);

test("real fixtures: ERC weights sum to exactly 1, positive, lower sigma gets higher weight", () => {
  const { c, startTs, draft } = replayRound();
  const snap = buildSnapshot("1", startTs, draft, c);
  for (const sq of snap.squads) {
    const w = sq.assets.map((a) => BigInt(a.weight));
    assert.equal(sum(w), WEIGHT_SCALE, sq.archetype);
    assert.ok(w.every((x) => x > 0n));
    for (const a of sq.assets) for (const b of sq.assets) if (D(a.sigma).lt(b.sigma)) assert.ok(BigInt(a.weight) >= BigInt(b.weight), `${sq.archetype} ${a.symbol} vs ${b.symbol}`);
  }
});

test("1000 random sigma triples: exact sum, all positive", () => {
  const rand = mulberry32(7);
  for (let k = 0; k < 1000; k++) {
    const w = ercWeights([0, 1, 2].map(() => D((rand() ** 4 * 0.2).toFixed(12))), C.sigmaMin);
    assert.equal(sum(w), WEIGHT_SCALE);
    assert.ok(w.every((x) => x > 0n));
  }
});

test("zero and near-zero volatility hit sigma_min: no divide-by-zero, weight bounded", () => {
  const w = ercWeights([D(0), D("1e-30"), D("0.05")], C.sigmaMin);
  assert.equal(sum(w), WEIGHT_SCALE);
  assert.equal(w[0], w[1]);
  assert.ok(w[0] < (WEIGHT_SCALE * 50n) / 100n);
  assert.ok(logReturnSigma([D(1), D(1), D(1), D(1)], C.sigmaMin).eq(C.sigmaMin));
});

test("kappa: higher-vol squads scale down, lower-vol scale up, both clamped", () => {
  const { target, kappa } = kappas([D("0.002"), D("0.015"), D("0.03"), D("0.5")], C);
  assert.ok(target.eq("0.0225"));
  assert.ok(kappa[0].eq(C.kappaMax) && kappa[1].gt(1) && kappa[2].lt(1) && kappa[3].eq(C.kappaMin));
  assert.ok(kappas([D("0.2"), D("0.3")], C).target.eq(C.sigmaHigh));
  assert.ok(kappas([D("0.0001"), D("0.0002")], C).target.eq(C.sigmaLow));
});

test("demo cadence: sigma bounds scale by sqrt(5/60), other constants unchanged", () => {
  const d = engineConfig(DEMO_5M);
  const f = D(DEMO_5M).div(3600).sqrt();
  for (const k of ["sigmaMin", "sigmaLow", "sigmaHigh", "vaultBonus", "vaultBonusMaxMdd"] as const) assert.ok(d[k].sub(C[k].mul(f)).abs().lt("1e-12"), k);
  assert.ok(d.kappaMin.eq(C.kappaMin) && d.kappaMax.eq(C.kappaMax) && d.lambdaDd.eq(C.lambdaDd));
  assert.equal(d.roundCheckpoints, 24);
  assert.equal(d.maxFilledLookback, 17, "demo tolerates 10% missing 5-minute bars");
  assert.equal(C.maxFilledLookback, 6);
  assert.equal(d.rMaxBps, C.rMaxBps);
  assert.throws(() => engineConfig(7), /unsupported cadence/);
  assert.throws(() => engineConfig(7 * 60), /unsupported cadence/, "must divide a day");
});
