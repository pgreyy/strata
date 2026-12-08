import { test } from "node:test";
import assert from "node:assert/strict";
import { D, type Dec } from "../src/decimal.ts";
import { DEFAULTS } from "../src/engine.ts";
import { WEIGHT_SCALE } from "../src/risk.ts";
import { maxDrawdown, pickOutcome, scoreSquad, SCORE_SCALE, type Archetype } from "../src/score.ts";
import { replay } from "../replay.ts";
import { winShares } from "../fairness.ts";

const one = (r: (number | string)[], archetype: Archetype = "TREND", kappa = D(1), c = DEFAULTS) =>
  scoreSquad({ archetype, weights: [WEIGHT_SCALE], kappa, assetReturns: [r.map((x) => D(x))] }, c);
const flat = (n = 24) => Array(n).fill(0);

test("flat path: score 0, MDD 0", () => {
  const s = one(flat());
  assert.ok(s.twapReturn.isZero() && s.mdd.isZero());
  assert.equal(s.scoreScaled, 0n);
});

test("TWAP: a single final-hour spike counts one third, after the 35% clamp", () => {
  const spike = one([...flat(23), "0.35"]);
  assert.ok(spike.twapReturn.sub(D("0.35").div(3)).abs().lt("1e-35"), String(spike.twapReturn));
  const steady = one([...flat(21), "0.1", 0, 0]);
  assert.ok(steady.twapReturn.eq("0.1"), "a move held through the last 3 hours counts fully");
});

test("MDD exact on a known path, including the start level as a peak", () => {
  const p = [1, 1.2, 0.9, 1.1, 0.6, 1.3, 1.0].map((x) => D(x));
  assert.ok(maxDrawdown(p).eq("0.5"), "1.2 -> 0.6");
  assert.ok(maxDrawdown([D(1), D("0.8"), D(2)]).eq("0.2"), "drop from the starting level");
});

test("score = kappa * (TWAP - lambda * MDD) + bonus by default; spec-literal raw mode drops kappa on MDD", () => {
  const r = [...flat(10), "-0.1", ...flat(10), "0.2", 0, 0];
  const twap = D("0.9").mul("1.2").sub(1);
  const s = one(r, "TREND", D(2));
  assert.ok(s.mdd.eq("0.1"));
  assert.ok(s.score.eq(D(2).mul(twap.sub(D("0.5").mul("0.1")))));
  const raw = one(r, "TREND", D(2), { ...DEFAULTS, mddMode: "raw" });
  assert.ok(raw.score.eq(D(2).mul(twap).sub(D("0.5").mul("0.1"))));
});

test("FADE scores inversely; VAULT bonus applies only under the MDD threshold", () => {
  const up = [...flat(21), "0.05", 0, 0];
  assert.ok(one(up, "FADE").score.lt(0) && one(up, "TREND").score.gt(0));
  assert.ok(one(up.map((x) => -Number(x)), "FADE").score.gt(0));
  assert.ok(one(flat(), "VAULT").bonus.eq(DEFAULTS.vaultBonus));
  assert.ok(one([...flat(5), "-0.02", ...flat(18)], "VAULT").bonus.isZero());
});

test("adversarial paths stay finite and bounded: crash, pump, sawtooth, max clamp every hour", () => {
  const cases: (number | string)[][] = [
    Array(24).fill("-0.35"), Array(24).fill("0.35"), flat().map((_, i) => (i % 2 ? "0.35" : "-0.35")), [...Array(23).fill("-0.35"), "0.35"],
  ];
  for (const r of cases) for (const a of ["VAULT", "TREND", "PACK", "FADE"] as Archetype[]) {
    const s = one(r, a, DEFAULTS.kappaMax);
    assert.ok(s.score.isFinite() && !s.score.isNaN());
    assert.ok(s.path.every((v: Dec) => v.gt(0)), "index stays positive");
    assert.ok(s.mdd.gte(0) && s.mdd.lt(1));
  }
  const worst = one(Array(24).fill("-0.35"), "TREND", DEFAULTS.kappaMax);
  assert.ok(worst.scoreScaled > -10n * SCORE_SCALE, "bounded far inside i64");
});

test("deterministic: identical inputs give identical scaled scores", () => {
  const a = replay().results.map((s) => s.scoreScaled);
  const b = replay().results.map((s) => s.scoreScaled);
  assert.deepEqual(a, b);
});

test("outcomes: ties share, all-negative picks least negative, refunds", () => {
  assert.deepEqual(pickOutcome([-5n, -2n, -9n, -3n], [1n, 1n, 1n, 1n]), { kind: "winners", factions: [1], mask: 2 });
  assert.deepEqual(pickOutcome([7n, 7n, 1n, 7n], [1n, 1n, 1n, 0n]), { kind: "winners", factions: [0, 1], mask: 3 });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 4n], [0n, 0n, 0n, 0n]), { kind: "refund", reason: "no_stakes" });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 4n], [0n, 5n, 0n, 0n]), { kind: "refund", reason: "single_faction" });
  assert.deepEqual(pickOutcome([1n, 2n, 3n, 9n], [5n, 5n, 0n, 0n]), { kind: "refund", reason: "winner_unbacked" });
});

test("real replay: every squad scored, finite, PACK wins the Sat 02:00 to Sun 02:00 UTC window", () => {
  const r = replay();
  assert.equal(r.results.length, 4);
  for (const s of r.results) assert.ok(s.score.isFinite());
  const vault = r.results.find((s) => s.archetype === "VAULT")!;
  assert.ok(vault.flags.basisClampedHours > 0, "weekend round: basis guard active on VAULT");
  const o = pickOutcome(r.results.map((s) => s.scoreScaled), [1n, 1n, 1n, 1n]);
  assert.deepEqual(o, { kind: "winners", factions: [2], mask: 4 });
});

test("fairness: zero-drift Monte Carlo gives each squad 20-30% of wins with the default (scaled MDD)", () => {
  const w = winShares(DEFAULTS, 1000, 1);
  for (const x of w) assert.ok(x > 0.2 && x < 0.3, w.map((v) => v.toFixed(3)).join(" "));
  const raw = winShares({ ...DEFAULTS, mddMode: "raw" }, 1000, 1);
  assert.ok(raw[0] - raw[2] > 0.1, "spec-literal raw MDD favors the low-vol VAULT over PACK");
});
