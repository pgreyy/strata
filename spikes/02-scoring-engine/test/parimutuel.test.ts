import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boostBps, claimPayout, claimRefund, createRound, newPosition, pivotStake, placeStake, settleRound,
  U64_MAX, type Position, type Round,
} from "../src/parimutuel.ts";
import { mulberry32 } from "../fairness.ts";

const H = 3600n;
const USDC = 1_000_000n;
const T0 = 1_800_000_000n;
const at = (hours: number) => T0 + BigInt(Math.round(hours * 3600));
const mk = (factions = 4) => createRound(T0, at(6), at(18), at(24), factions);
const code = (fn: () => unknown, c: string) => assert.throws(fn, (e: any) => e.code === c, c);

test("early boost: 1.25x at start, 1.125x at 3h, 1.00x from 6h, monotone non-increasing every second", () => {
  const r = mk();
  assert.equal(boostBps(r, at(0)), 12_500n);
  assert.equal(boostBps(r, at(3)), 11_250n);
  assert.equal(boostBps(r, at(6)), 10_000n);
  assert.equal(boostBps(r, at(17)), 10_000n);
  let prev = 12_500n;
  for (let t = T0; t <= at(6); t += 1n) {
    const b = boostBps(r, t);
    assert.ok(b <= prev && b >= 10_000n);
    prev = b;
  }
  code(() => boostBps(r, T0 - 1n), "InvalidRoundWindow");
});

test("stake windows: open in phases 1-2, closed in phase 3 and before start", () => {
  const r = mk(), p = newPosition();
  assert.equal(placeStake(r, p, 0, 10n * USDC, at(0)), 12_500_000n);
  assert.equal(placeStake(r, p, 1, 10n * USDC, at(12)), 10_000_000n);
  code(() => placeStake(r, p, 0, USDC, at(18)), "StakingClosed");
  code(() => placeStake(r, p, 0, USDC, T0 - 1n), "StakingClosed");
  code(() => placeStake(r, p, 4, USDC, at(1)), "InvalidFactionIndex");
  code(() => placeStake(r, p, 0, 0n, at(1)), "ZeroAmount");
  code(() => createRound(T0, T0, at(18), at(24), 4), "InvalidRoundWindow");
});

test("pivot: window, one per round, <=50%, 4% fee, same faction, shares keep boost", () => {
  const r = mk(), p = newPosition();
  placeStake(r, p, 0, 100n * USDC, at(0)); // 125 shares-units
  code(() => pivotStake(r, p, 0, 1, 10n * USDC, at(5)), "PivotWindowClosed");
  code(() => pivotStake(r, p, 0, 1, 10n * USDC, at(18)), "PivotWindowClosed");
  code(() => pivotStake(r, p, 0, 0, 10n * USDC, at(7)), "SameFactionPivot");
  code(() => pivotStake(r, p, 0, 1, 50n * USDC + 1n, at(7)), "PivotExceedsMaxPercent");
  const x = pivotStake(r, p, 0, 1, 50n * USDC, at(7));
  assert.equal(x.fee, 2n * USDC);
  assert.equal(x.net, 48n * USDC);
  assert.equal(x.sharesOut, 62_500_000n);
  assert.equal(x.sharesIn, 60_000_000n, "62.5 * 48/50");
  assert.deepEqual(p.stakes.slice(0, 2), [50n * USDC, 48n * USDC]);
  assert.equal(r.pivotFees, 2n * USDC);
  assert.equal(r.vault, 100n * USDC, "fee stays in the vault");
  code(() => pivotStake(r, p, 1, 2, USDC, at(8)), "PivotLimitExceeded");
});

function settleAndClaimAll(r: Round, ps: Position[], scores: bigint[]) {
  const out = settleRound(r, scores, at(24));
  const paid = ps.map((p) => {
    if (out.kind === "refund") return p.deposited > 0n ? claimRefund(r, p) : 0n;
    const mine = out.factions.reduce((a, f) => a + p.shares[f], 0n);
    return mine > 0n ? claimPayout(r, p) : 0n;
  });
  return { out, paid };
}

test("happy path: stake, pivot, settle, claim; exact conservation and fee", () => {
  const r = mk(), a = newPosition(), b = newPosition(), c = newPosition();
  placeStake(r, a, 0, 100n * USDC, at(0)); // 125 shares on VAULT
  placeStake(r, b, 0, 100n * USDC, at(12)); // 100 shares on VAULT
  placeStake(r, c, 1, 300n * USDC, at(1));
  pivotStake(r, c, 1, 0, 100n * USDC, at(10)); // c moves 100 to VAULT, fee 4
  const total = 500n * USDC;
  const { out, paid } = settleAndClaimAll(r, [a, b, c], [50n, 10n, 0n, -3n]);
  assert.equal(out.kind, "winners");
  assert.equal(r.treasury, 10n * USDC, "2% of 500");
  const net = total - 10n * USDC;
  const sumPaid = paid.reduce((x, y) => x + y, 0n);
  assert.ok(sumPaid <= net);
  assert.equal(sumPaid + r.vault + r.treasury, total, "deposits = payouts + dust + fee");
  assert.ok(r.vault < 3n, "dust below one unit per winner");
  assert.ok(paid[0] > paid[1], "early stake earns more per USDC");
  code(() => claimPayout(r, a), "AlreadyClaimed");
});

test("losers cannot claim; settle only once, only after end", () => {
  const r = mk(), a = newPosition(), b = newPosition();
  placeStake(r, a, 0, USDC, at(1)); placeStake(r, b, 1, USDC, at(1));
  code(() => settleRound(r, [1n, 0n, 0n, 0n], at(24) - 1n), "RoundNotEnded");
  code(() => claimPayout(r, a), "NotSettled");
  settleRound(r, [1n, 0n, 0n, 0n], at(24));
  code(() => settleRound(r, [1n, 0n, 0n, 0n], at(25)), "AlreadySettled");
  code(() => claimPayout(r, b), "ZeroWinningShares");
  code(() => placeStake(r, a, 0, USDC, at(25)), "AlreadySettled");
  code(() => claimRefund(r, a), "NotRefundable");
});

test("edge: zero stakers -> refundable round with nothing to pay", () => {
  const r = mk();
  const { out } = settleAndClaimAll(r, [], [1n, 2n, 3n, 4n]);
  assert.deepEqual(out, { kind: "refund", reason: "no_stakes" });
  assert.equal(r.vault, 0n);
});

test("edge: single faction -> full refund including pivot fee, no protocol fee", () => {
  const r = mk(2), a = newPosition(), b = newPosition();
  placeStake(r, a, 0, 70n * USDC, at(0));
  placeStake(r, b, 0, 30n * USDC, at(2));
  const { out, paid } = settleAndClaimAll(r, [a, b], [5n, 9n]);
  assert.deepEqual(out, { kind: "refund", reason: "single_faction" });
  assert.deepEqual(paid, [70n * USDC, 30n * USDC]);
  assert.equal(r.vault, 0n); assert.equal(r.treasury, 0n);
  code(() => claimRefund(r, a), "AlreadyClaimed");
});

test("edge: winner unbacked -> refund; pivot fee refunded too", () => {
  const r = mk(), a = newPosition(), b = newPosition();
  placeStake(r, a, 0, 40n * USDC, at(0));
  placeStake(r, b, 1, 60n * USDC, at(0));
  pivotStake(r, b, 1, 0, 20n * USDC, at(9));
  const { out, paid } = settleAndClaimAll(r, [a, b], [1n, 2n, 99n, 0n]);
  assert.deepEqual(out, { kind: "refund", reason: "winner_unbacked" });
  assert.deepEqual(paid, [40n * USDC, 60n * USDC]);
  assert.equal(r.vault, 0n);
});

test("edge: exact tie splits the pool across tied factions by shares; all-negative picks least negative", () => {
  const r = mk(), a = newPosition(), b = newPosition(), c = newPosition();
  placeStake(r, a, 0, 100n * USDC, at(6)); placeStake(r, b, 1, 300n * USDC, at(6)); placeStake(r, c, 2, 100n * USDC, at(6));
  const { paid } = settleAndClaimAll(r, [a, b, c], [-7n, -7n, -9n, -8n]);
  assert.equal(paid[0] * 3n, paid[1], "pro rata across both tied factions");
  assert.equal(paid[2], 0n);
  assert.equal(paid[0] + paid[1], 490n * USDC);
});

test("edge: rounding dust stays in the vault and never goes negative", () => {
  const r = mk(), ps = [newPosition(), newPosition(), newPosition(), newPosition()];
  placeStake(r, ps[0], 0, 1n, at(0.37)); placeStake(r, ps[1], 0, 3n, at(1.91)); placeStake(r, ps[2], 0, 7n, at(4.2));
  placeStake(r, ps[3], 1, 10n, at(2));
  const { paid } = settleAndClaimAll(r, ps, [3n, 1n, 0n, 0n]);
  const sum = paid.reduce((a, b) => a + b, 0n);
  assert.equal(sum + r.vault + r.treasury, 21n);
  assert.ok(r.vault >= 0n && r.vault <= 3n, `dust ${r.vault}`);
});

test("overflow: u64 pool overflow raises MathOverflow", () => {
  const r = mk(), a = newPosition(), b = newPosition();
  placeStake(r, a, 0, U64_MAX - 5n, at(6));
  code(() => placeStake(r, b, 0, 10n, at(7)), "MathOverflow");
});

test("property: 300 random rounds conserve funds exactly, no negative balances, payouts <= net prize", () => {
  const rand = mulberry32(2026);
  const ri = (n: number) => Math.floor(rand() * n);
  for (let k = 0; k < 300; k++) {
    const fc = 2 + ri(3);
    const r = mk(fc);
    const ps = Array.from({ length: 1 + ri(12) }, () => newPosition());
    for (const p of ps) for (let s = 0; s < 1 + ri(3); s++) placeStake(r, p, ri(fc), BigInt(1 + ri(5_000)) * USDC + BigInt(ri(1_000_000)), at(rand() * 17.99));
    for (const p of ps) {
      const from = p.stakes.findIndex((x) => x > 0n);
      if (from >= 0 && rand() < 0.5) {
        const to = (from + 1 + ri(fc - 1)) % fc;
        const max = (p.stakes[from] * 5000n) / 10_000n;
        if (max > 0n) pivotStake(r, p, from, to, 1n + (BigInt(ri(1e9)) % max), at(6 + rand() * 11.99));
      }
    }
    const deposits = ps.reduce((a, p) => a + p.deposited, 0n);
    assert.equal(r.vault, deposits);
    const scores = Array.from({ length: fc }, () => BigInt(ri(5) - 2)); // frequent ties and negatives
    const { out, paid } = settleAndClaimAll(r, ps, scores);
    const sum = paid.reduce((a, b) => a + b, 0n);
    assert.equal(sum + r.vault + r.treasury, deposits, `round ${k}`);
    assert.ok(r.vault >= 0n && paid.every((x) => x >= 0n));
    if (out.kind === "winners") {
      assert.ok(sum <= r.netPrize);
      assert.ok(r.vault < BigInt(ps.length), "dust below one base unit per claimant");
    } else assert.equal(r.vault, 0n);
  }
});
