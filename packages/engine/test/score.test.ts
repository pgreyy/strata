import { test } from "node:test";
import assert from "node:assert/strict";
import { D, type Dec } from "../src/decimal.ts";
import { engineConfig, DEMO_5M, HOURLY, type EngineConfig } from "../src/config.ts";
import { kappas, WEIGHT_SCALE } from "../src/risk.ts";
import { maxDrawdown, pickOutcome, scoreSquad, SCORE_SCALE, type Archetype } from "../src/score.ts";
import { ARCHETYPES } from "../src/round.ts";
import { gaussian, mulberry32 } from "./helpers.ts";

const C = engineConfig();
const one = (r: (number | string)[], archetype: Archetype = "TREND", kappa = D(1), c: EngineConfig = C) =>
  scoreSquad({ archetype, weights: [WEIGHT_SCALE], kappa, assetReturns: [r.map((x) => D(x))] }, c);
const flat = (n = 24) => Array(n).fill(0);

test("flat path: score 0, MDD 0", () => {
  const s = one(flat());
  assert.ok(s.twapReturn.isZero() && s.mdd.isZero());
  assert.equal(s.scoreScaled, 0n);
});

test("TWAP: a single final-checkpoint spike counts one third", () => {
  assert.ok(one([...flat(23), "0.35"]).twapReturn.sub(D("0.35").div(3)).abs().lt("1e-35"));
  assert.ok(one([...flat(21), "0.1", 0, 0]).twapReturn.eq("0.1"), "held through the last 3 checkpoints counts fully");
});

test("MDD exact on a known path, including the start level as a peak", () => {
  assert.ok(maxDrawdown([1, 1.2, 0.9, 1.1, 0.6, 1.3, 1.0].map((x) => D(x))).eq("0.5"));
  assert.ok(maxDrawdown([D(1), D("0.8"), D(2)]).eq("0.2"));
});

test("score = kappa * (TWAP - lambda * MDD) + bonus; raw mode drops kappa on MDD", () => {
  const r = [...flat(10), "-0.1", ...flat(10), "0.2", 0, 0];
  const twap = D("0.9").mul("1.2").sub(1);
  const s = one(r, "TREND", D(2));
  assert.ok(s.mdd.eq("0.1"));
  assert.ok(s.score.eq(D(2).mul(twap.sub(D("0.5").mul("0.1")))));
  assert.ok(one(r, "TREND", D(2), { ...C, mddMode: "raw" }).score.eq(D(2).mul(twap).sub(D("0.05"))));
});

test("FADE scores inversely; VAULT bonus only under the MDD threshold", () => {
  const up = [...flat(21), "0.05", 0, 0];
  assert.ok(one(up, "FADE").score.lt(0) && one(up, "TREND").score.gt(0));
  assert.ok(one(up.map((x) => -Number(x)), "FADE").score.gt(0));
  assert.ok(one(flat(), "VAULT").bonus.eq(C.vaultBonus));
  assert.ok(one([...flat(5), "-0.02", ...flat(18)], "VAULT").bonus.isZero());
});

test("adversarial paths stay finite and bounded at kappa max", () => {
  const cases: (number | string)[][] = [Array(24).fill("-0.35"), Array(24).fill("0.35"), flat().map((_, i) => (i % 2 ? "0.35" : "-0.35")), [...Array(23).fill("-0.35"), "0.35"]];
  for (const r of cases) for (const a of ARCHETYPES) {
    const s = one(r, a, C.kappaMax);
    assert.ok(s.score.isFinite() && s.path.every((v: Dec) => v.gt(0)) && s.mdd.gte(0) && s.mdd.lt(1));
  }
  assert.ok(one(Array(24).fill("-0.35"), "TREND", C.kappaMax).scoreScaled > -10n * SCORE_SCALE);
});

test("outcomes: ties share, all-negative picks least negative, refunds", () => {
  assert.deepEqual(pickOutcome([-5n, -2n, -9n, -3n], [1n, 1n, 1n, 1n]), { kind: "winners", factions: [1], mask: 2 });
  assert.deepEqual(pickOutcome([7n, 7n, 1n, 7n], [1n, 1n, 1n, 0n]), { kind: "winners", factions: [0, 1], mask: 3 });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 4n], [0n, 0n, 0n, 0n]), { kind: "refund", reason: "no_stakes" });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 4n], [0n, 5n, 0n, 0n]), { kind: "refund", reason: "single_faction" });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 9n], [5n, 5n, 0n, 0n]), { kind: "refund", reason: "winner_unbacked" });
});

/** Zero-drift Monte Carlo with the real replay's hourly squad sigmas, scaled to the cadence. */
function winShares(c: EngineConfig, rounds: number, seed: number): number[] {
  const f = Math.sqrt(c.cadenceSec / HOURLY);
  const sig = [0.00233, 0.01654, 0.03206, 0.01427].map((x) => x * f);
  const { kappa } = kappas(sig.map((x) => D(x.toFixed(12))), c);
  const rand = mulberry32(seed);
  const wins = [0, 0, 0, 0];
  for (let k = 0; k < rounds; k++) {
    const scores = ARCHETYPES.map((a, i) => {
      const r = Array.from({ length: c.roundCheckpoints }, () => D((gaussian(rand) * sig[i]).toFixed(12)));
      return scoreSquad({ archetype: a, weights: [WEIGHT_SCALE], kappa: kappa[i], assetReturns: [r] }, c).scoreScaled;
    });
    const o = pickOutcome(scores, [1n, 1n, 1n, 1n]);
    if (o.kind === "winners") for (const x of o.factions) wins[x] += 1 / o.factions.length;
  }
  return wins.map((w) => w / rounds);
}

test("fairness: each squad wins 20-30% of zero-drift rounds, hourly and 5-minute demo", () => {
  for (const c of [C, engineConfig(DEMO_5M)]) {
    const w = winShares(c, 1000, 1);
    for (const x of w) assert.ok(x > 0.2 && x < 0.3, `${c.cadenceSec}s: ${w.map((v) => v.toFixed(3)).join(" ")}`);
  }
});

test("fairness guard: the hourly VAULT bonus left unscaled in demo mode tilts wins toward VAULT", () => {
  const d = engineConfig(DEMO_5M);
  const scaled = winShares(d, 1000, 1);
  const unscaled = winShares({ ...d, vaultBonus: C.vaultBonus, vaultBonusMaxMdd: C.vaultBonusMaxMdd }, 1000, 1);
  assert.ok(unscaled[0] - scaled[0] > 0.015, `VAULT scaled ${scaled[0].toFixed(3)} vs unscaled ${unscaled[0].toFixed(3)}`);
});
