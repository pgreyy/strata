// strata_arena program tests on LiteSVM: real 24-hour (and 2-hour demo) windows by moving the clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import anchor from "@anchor-lang/core";
import { Keypair, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { sha256Hex, type RoundSnapshot, type SettlementPayload } from "@strata/engine";
import { pda, roundIdFor, type ArenaClient } from "../src/arena.ts";
import type { ChainError } from "../src/chain.ts";
import { setup, USDC } from "./svm.ts";

const { BN } = anchor as any;
const H = 3600;
const T = 1_800_000_000 - (1_800_000_000 % H); // an hour boundary

const snap = (start: number, cadence = H, factions = 4): RoundSnapshot =>
  ({ roundId: roundIdFor(start, cadence).toString(), cadenceSec: cadence, startTs: start, endTs: start + 24 * cadence, squads: Array(factions).fill({}) }) as any;
const payload = (roundId: bigint, scores: (number | bigint)[]): SettlementPayload =>
  ({ roundId: roundId.toString(), scoresScaled: [...scores, 0, 0, 0, 0].slice(0, 4).map(String) }) as any;
const HASH = sha256Hex("snapshot"), SHASH = sha256Hex("settlement");

async function fails(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (e: ChainError) => { assert.equal(e.code, code, `${e.message}\n${e.logs?.slice(-4).join("\n")}`); return true; });
}
/** Raw instruction with arbitrary arguments, for negative tests the typed client refuses to build. */
async function rawIx(arena: ArenaClient, name: string, args: any[], accounts: Record<string, any>, signers: Keypair[]) {
  return arena.chain.send([await (arena as any).ix(name, args, accounts)], signers);
}

test("create_round: admin or oracle only, fingerprint required, window must be 24 aligned checkpoints", async () => {
  const s = await setup({ startTime: T });
  const stranger = await s.user(1n);
  await fails(s.arena.createRound(stranger.kp, s.mint, snap(T), HASH), "Unauthorized");
  await fails(s.arena.createRound(s.oracle, s.mint, snap(T), "0".repeat(64)), "MissingHash");
  const base = (id: bigint, start: number, end: number, cadence: number) => rawIx(s.arena, "createRound",
    [new BN(id.toString()), new BN(start), new BN(start + 6 * cadence), new BN(start + 18 * cadence), new BN(end), 4, cadence, Array.from(Buffer.from(HASH, "hex"))],
    { creator: s.oracle.publicKey, config: pda.config(), round: pda.round(id), vault: pda.vault(id), usdcMint: s.mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }, [s.oracle]);
  await fails(base(77n, T + 1, T + 1 + 24 * H, H), "InvalidRoundWindow");
  await fails(base(78n, T, T + 23 * H, H), "InvalidRoundWindow");
  await fails(base(79n, T, T + 24 * 30, 30), "InvalidRoundWindow");
  const a = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  const b = await s.arena.createRound(s.admin, s.mint, snap(T + H), HASH);
  const r = (await s.arena.round(a.roundId))!;
  assert.equal(r.snapshotHash, HASH);
  assert.equal(r.cadenceSec, H);
  assert.deepEqual([r.earlyBoostEndTs - r.startTs, r.pivotEndTs - r.startTs, r.endTs - r.startTs], [6 * H, 18 * H, 24 * H]);
  assert.ok(r.creator.equals(s.oracle.publicKey));
  assert.ok((await s.arena.round(b.roundId))!.creator.equals(s.admin.publicKey));
  await assert.rejects(s.arena.createRound(s.oracle, s.mint, snap(T), HASH), "same round id twice");
});

test("full 24-hour round: boost, pivot rules, windows, oracle checks, exact payouts and fee", async () => {
  const s = await setup({ startTime: T });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  const [a, b, c, late] = [await s.user(), await s.user(), await s.user(), await s.user()];
  await s.arena.placeStake(a.kp, s.mint, id, 0, 100n * USDC);              // boost 1.25 at start
  s.chain.setTime(T + 3 * H);
  await s.arena.placeStake(b.kp, s.mint, id, 1, 100n * USDC);              // 1.125
  await fails(s.arena.pivotStake(a.kp, id, 0, 1, 10n * USDC), "PivotWindowClosed");
  s.chain.setTime(T + 7 * H);
  await s.arena.placeStake(c.kp, s.mint, id, 2, 100n * USDC);              // 1.00
  await fails(s.arena.pivotStake(a.kp, id, 0, 1, 51n * USDC), "PivotExceedsMaxPercent");
  await fails(s.arena.pivotStake(a.kp, id, 0, 0, 1n * USDC), "SameFactionPivot");
  await s.arena.pivotStake(a.kp, id, 0, 1, 50n * USDC);                    // 4% fee = 2 USDC to the pool
  await fails(s.arena.pivotStake(a.kp, id, 1, 0, 1n * USDC), "PivotLimitExceeded");
  s.chain.setTime(T + 18 * H);
  await fails(s.arena.placeStake(late.kp, s.mint, id, 0, USDC), "StakingClosed");
  s.chain.setTime(T + 24 * H - 1);
  await fails(s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 9, 2, 3]), SHASH), "RoundNotEnded");
  s.chain.setTime(T + 24 * H);
  await fails(s.arena.settleRound(late.kp, s.cfg, payload(id, [1, 9, 2, 3]), SHASH), "UnauthorizedOracle");
  await fails(s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 9, 2, 3]), "0".repeat(64)), "MissingHash");
  const settleRaw = (mask: number) => rawIx(s.arena, "settleRound", [new BN(id.toString()), [1, 9, 2, 3].map((x) => new BN(x)), mask, Array.from(Buffer.from(SHASH, "hex"))],
    { oracle: s.oracle.publicKey, config: pda.config(), round: pda.round(id), vault: pda.vault(id), treasuryAta: s.treasuryAta, usdcMint: s.mint, tokenProgram: TOKEN_PROGRAM_ID }, [s.oracle]);
  await fails(settleRaw(1), "InvalidWinningMask");
  const { mask } = await s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 9, 2, 3]), SHASH);
  assert.equal(mask, 0b0010, "TREND (faction 1) wins");
  await fails(s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 9, 2, 3]), SHASH), "AlreadySettled");

  const r = (await s.arena.round(id))!;
  assert.equal(r.settlementHash, SHASH);
  assert.equal(r.status, "settled");
  const total = 300n * USDC; // 300 deposited; the pivot moved 48 to faction 1 and 2 USDC into pivot_fees
  assert.equal(r.factionPools.reduce((x, y) => x + y, 0n) + r.pivotFees, total);
  const fee = (total * 200n) / 10_000n;
  assert.equal(s.chain.tokenBalance(s.treasuryAta), fee);
  assert.equal(r.netPrize, total - fee);
  const before = [a.balance(), b.balance()];
  await s.arena.claimPayout(a.kp, s.mint, id);
  await s.arena.claimPayout(b.kp, s.mint, id);
  const paid = [a.balance() - before[0], b.balance() - before[1]];
  // shares on faction 1: a = 50 * 1.25 * 0.96 = 60, b = 100 * 1.125 = 112.5
  assert.equal(paid[0], (r.netPrize * 60_000_000n) / 172_500_000n);
  assert.equal(paid[1], (r.netPrize * 112_500_000n) / 172_500_000n);
  assert.ok(r.netPrize - paid[0] - paid[1] <= 1n, "only rounding dust stays");
  await fails(s.arena.claimPayout(a.kp, s.mint, id), "AlreadyClaimed");
  await fails(s.arena.claimPayout(c.kp, s.mint, id), "ZeroWinningShares");
  await fails(s.arena.claimRefund(b.kp, s.mint, id), "NotRefundable");
});

test("refunds: single backed squad and unbacked winner refund everything, pivot fees included, no protocol fee", async () => {
  const s = await setup({ startTime: T });
  // single faction
  const r1 = (await s.arena.createRound(s.oracle, s.mint, snap(T), HASH)).roundId;
  const [a, b] = [await s.user(), await s.user()];
  await s.arena.placeStake(a.kp, s.mint, r1, 1, 40n * USDC);
  await s.arena.placeStake(b.kp, s.mint, r1, 1, 60n * USDC);
  // unbacked winner, with a pivot fee in the pot
  const r2 = (await s.arena.createRound(s.oracle, s.mint, snap(T + H), HASH)).roundId;
  s.chain.setTime(T + H);
  await s.arena.placeStake(a.kp, s.mint, r2, 0, 50n * USDC);
  await s.arena.placeStake(b.kp, s.mint, r2, 1, 50n * USDC);
  s.chain.setTime(T + 8 * H);
  await s.arena.pivotStake(a.kp, r2, 0, 1, 20n * USDC);
  s.chain.setTime(T + 25 * H);
  assert.equal((await s.arena.settleRound(s.oracle, s.cfg, payload(r1, [0, 5, 0, 0]), SHASH)).mask, 0);
  assert.equal((await s.arena.settleRound(s.oracle, s.cfg, payload(r2, [0, 1, 0, 7]), SHASH)).mask, 0, "FADE top-scored with no backers");
  const before = [a.balance(), b.balance()];
  for (const id of [r1, r2]) { assert.equal((await s.arena.round(id))!.status, "cancelledRefundable"); for (const u of [a, b]) await s.arena.claimRefund(u.kp, s.mint, id); }
  assert.deepEqual([a.balance() - before[0], b.balance() - before[1]], [90n * USDC, 110n * USDC], "every deposit back, including a's 0.8 USDC pivot fee");
  assert.equal(s.chain.tokenBalance(s.treasuryAta), 0n);
  await fails(s.arena.claimRefund(a.kp, s.mint, r1), "AlreadyClaimed");
  await fails(s.arena.claimPayout(a.kp, s.mint, r1), "NotSettled");
});

test("exact tie splits the prize across tied squads by shares", async () => {
  const s = await setup({ startTime: T, protocolFeeBps: 0 });
  const id = (await s.arena.createRound(s.oracle, s.mint, snap(T), HASH)).roundId;
  s.chain.setTime(T + 6 * H);
  const [a, b, c] = [await s.user(), await s.user(), await s.user()];
  await s.arena.placeStake(a.kp, s.mint, id, 0, 30n * USDC);
  await s.arena.placeStake(b.kp, s.mint, id, 2, 10n * USDC);
  await s.arena.placeStake(c.kp, s.mint, id, 3, 60n * USDC);
  s.chain.setTime(T + 24 * H);
  assert.equal((await s.arena.settleRound(s.oracle, s.cfg, payload(id, [-5, -9, -5, -8]), SHASH)).mask, 0b0101, "least negative, tied");
  const before = [a.balance(), b.balance()];
  await s.arena.claimPayout(a.kp, s.mint, id);
  await s.arena.claimPayout(b.kp, s.mint, id);
  assert.deepEqual([a.balance() - before[0], b.balance() - before[1]], [75n * USDC, 25n * USDC]);
});

test("anti-hedging: badge wins only through a winning primary squad holding a strict majority of the stake", async () => {
  const s = await setup({ startTime: T });
  const id = (await s.arena.createRound(s.oracle, s.mint, snap(T), HASH)).roundId;
  s.chain.setTime(T + 6 * H);
  const sprayer = await s.user(), majority = await s.user(), plurality = await s.user(), primaryLost = await s.user(), even = await s.user(), dust = await s.user();
  for (let f = 0; f < 4; f++) await s.arena.placeStake(sprayer.kp, s.mint, id, f, USDC);           // 1 USDC on every squad
  await s.arena.placeStake(majority.kp, s.mint, id, 2, 60n * USDC); await s.arena.placeStake(majority.kp, s.mint, id, 0, 40n * USDC);
  await s.arena.placeStake(plurality.kp, s.mint, id, 2, 40n * USDC); await s.arena.placeStake(plurality.kp, s.mint, id, 0, 30n * USDC); await s.arena.placeStake(plurality.kp, s.mint, id, 1, 30n * USDC);
  await s.arena.placeStake(primaryLost.kp, s.mint, id, 0, 60n * USDC); await s.arena.placeStake(primaryLost.kp, s.mint, id, 2, 40n * USDC);
  await s.arena.placeStake(even.kp, s.mint, id, 2, 50n * USDC); await s.arena.placeStake(even.kp, s.mint, id, 3, 50n * USDC);
  await s.arena.placeStake(dust.kp, s.mint, id, 2, USDC / 2n);
  s.chain.setTime(T + 24 * H);
  assert.equal((await s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 2, 9, 3]), SHASH)).mask, 0b0100, "PACK wins");
  const results: Record<string, number> = {};
  for (const [name, u] of Object.entries({ sprayer, majority, plurality, primaryLost, even, dust })) {
    const before = u.balance();
    await s.arena.claimPayout(u.kp, s.mint, id);
    assert.ok(u.balance() > before, `${name} still gets paid`);
    results[name] = (await s.arena.progression(u.kp.publicKey))!.totalWins;
  }
  assert.deepEqual(results, { sprayer: 0, majority: 1, plurality: 0, primaryLost: 0, even: 0, dust: 0 });
  const p = (await s.arena.progression(majority.kp.publicKey))!;
  assert.deepEqual([p.wins, p.tiers], [[0, 0, 1, 0], [0, 0, 1, 0]], "Pack Scout tier I");
});

test("badge tiers climb across rounds (1 win tier I, 3 wins tier II); progression account is per wallet", async () => {
  const s = await setup({ startTime: T });
  const u = await s.user(), rival = await s.user();
  for (let k = 0; k < 3; k++) {
    const start = T + k * 24 * H;
    s.chain.setTime(start);
    const id = (await s.arena.createRound(s.oracle, s.mint, snap(start), HASH)).roundId;
    await s.arena.placeStake(u.kp, s.mint, id, 3, 5n * USDC);
    await s.arena.placeStake(rival.kp, s.mint, id, 0, 5n * USDC);
    s.chain.setTime(start + 24 * H);
    await s.arena.settleRound(s.oracle, s.cfg, payload(id, [0, 0, 0, 4]), SHASH);
    await s.arena.claimPayout(u.kp, s.mint, id);
    const p = (await s.arena.progression(u.kp.publicKey))!;
    assert.equal(p.wins[3], k + 1);
    assert.equal(p.tiers[3], k + 1 >= 3 ? 2 : 1);
  }
  assert.equal(await s.arena.progression(rival.kp.publicKey), null, "losers never get a progression account");
  const pdaAcc = await s.chain.getAccountData(pda.progression(u.kp.publicKey));
  assert.ok(pdaAcc, "progression lives at the wallet's PDA (non-transferable by construction)");
});

test("demo cadence: 24 five-minute checkpoints, boost 30 min, pivots until 90 min, settle at 2 h", async () => {
  const D = 300, start = T + 7 * D;
  const s = await setup({ startTime: start });
  const id = (await s.arena.createRound(s.oracle, s.mint, snap(start, D, 3), HASH)).roundId;
  const r = (await s.arena.round(id))!;
  assert.deepEqual([r.factionCount, r.cadenceSec, r.earlyBoostEndTs - start, r.pivotEndTs - start, r.endTs - start], [3, D, 1800, 5400, 7200]);
  const [a, b] = [await s.user(), await s.user()];
  await s.arena.placeStake(a.kp, s.mint, id, 0, 10n * USDC);
  await s.arena.placeStake(b.kp, s.mint, id, 2, 10n * USDC);
  await fails(s.arena.placeStake(a.kp, s.mint, id, 3, USDC), "InvalidFactionIndex");
  s.chain.setTime(start + 2400);
  await s.arena.pivotStake(b.kp, id, 2, 1, 5n * USDC);
  s.chain.setTime(start + 5400);
  await fails(s.arena.placeStake(a.kp, s.mint, id, 0, USDC), "StakingClosed");
  s.chain.setTime(start + 7200);
  await fails(s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 2, 3, 4]), SHASH), "InvalidFactionIndex");
  assert.equal((await s.arena.settleRound(s.oracle, s.cfg, payload(id, [1, 2, 3]), SHASH)).mask, 0b100);
  await s.arena.claimPayout(b.kp, s.mint, id);
});
