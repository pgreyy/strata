// Parimutuel pool accounting in integer math, written to mirror the Anchor program (u64 amounts, u128
// shares, floor division, checked arithmetic). USDC amounts are in base units (6 decimals).
import { pickOutcome, type Outcome } from "./score.ts";

export const BPS = 10_000n;
export const U64_MAX = 2n ** 64n - 1n;
export const U128_MAX = 2n ** 128n - 1n;
export const MAX_FACTIONS = 4;

export class StrataError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}
const fail = (code: string): never => { throw new StrataError(code); };
const ck = (x: bigint, max: bigint): bigint => (x < 0n || x > max ? fail("MathOverflow") : x);
const add64 = (a: bigint, b: bigint) => ck(a + b, U64_MAX);
const add128 = (a: bigint, b: bigint) => ck(a + b, U128_MAX);
const sub = (a: bigint, b: bigint, max: bigint) => ck(a - b, max);
const mulDiv = (a: bigint, b: bigint, d: bigint): bigint => (d === 0n ? fail("MathOverflow") : ck(a * b, U128_MAX) / d);

export type ArenaConfig = { protocolFeeBps: bigint; pivotFeeBps: bigint; maxPivotBps: bigint; boostStartBps: bigint; boostEndBps: bigint };
export const DEFAULT_CONFIG: ArenaConfig = { protocolFeeBps: 200n, pivotFeeBps: 400n, maxPivotBps: 5000n, boostStartBps: 12_500n, boostEndBps: 10_000n };

export type RoundStatus = "Open" | "Settled" | "CancelledRefundable";
export type Round = {
  startTs: bigint; earlyBoostEndTs: bigint; pivotEndTs: bigint; endTs: bigint;
  factionCount: number;
  pools: bigint[]; shares: bigint[];
  pivotFees: bigint; vault: bigint; treasury: bigint;
  status: RoundStatus; outcome: Outcome | null;
  netPrize: bigint; winningShares: bigint;
};
export type Position = { stakes: bigint[]; shares: bigint[]; deposited: bigint; pivotsUsed: number; claimed: boolean };

export function createRound(startTs: bigint, earlyBoostEndTs: bigint, pivotEndTs: bigint, endTs: bigint, factionCount: number): Round {
  if (!(startTs < earlyBoostEndTs && earlyBoostEndTs <= pivotEndTs && pivotEndTs <= endTs)) fail("InvalidRoundWindow");
  if (factionCount < 2 || factionCount > MAX_FACTIONS) fail("InvalidFactionIndex");
  const z = () => Array<bigint>(MAX_FACTIONS).fill(0n);
  return { startTs, earlyBoostEndTs, pivotEndTs, endTs, factionCount, pools: z(), shares: z(), pivotFees: 0n, vault: 0n, treasury: 0n, status: "Open", outcome: null, netPrize: 0n, winningShares: 0n };
}
export const newPosition = (): Position => ({ stakes: Array(MAX_FACTIONS).fill(0n), shares: Array(MAX_FACTIONS).fill(0n), deposited: 0n, pivotsUsed: 0, claimed: false });

/** Share weight in bps: linear from boostStartBps at startTs down to boostEndBps at earlyBoostEndTs (floor). */
export function boostBps(round: Round, now: bigint, c: ArenaConfig = DEFAULT_CONFIG): bigint {
  if (now < round.startTs) fail("InvalidRoundWindow");
  if (now >= round.earlyBoostEndTs) return c.boostEndBps;
  const span = c.boostStartBps - c.boostEndBps;
  return c.boostStartBps - (span * (now - round.startTs)) / (round.earlyBoostEndTs - round.startTs);
}

const checkFaction = (r: Round, f: number) => { if (!Number.isInteger(f) || f < 0 || f >= r.factionCount) fail("InvalidFactionIndex"); };

/** Stakes are accepted in [startTs, pivotEndTs): phases 1 and 2. Phase 3 is locked. */
export function placeStake(r: Round, p: Position, faction: number, amount: bigint, now: bigint, c: ArenaConfig = DEFAULT_CONFIG): bigint {
  if (r.status !== "Open") fail("AlreadySettled");
  if (now < r.startTs || now >= r.pivotEndTs) fail("StakingClosed");
  checkFaction(r, faction);
  if (amount <= 0n) fail("ZeroAmount");
  ck(amount, U64_MAX);
  const shares = mulDiv(amount, boostBps(r, now, c), BPS);
  r.pools[faction] = add64(r.pools[faction], amount);
  r.shares[faction] = add128(r.shares[faction], shares);
  r.vault = add64(r.vault, amount);
  p.stakes[faction] = add64(p.stakes[faction], amount);
  p.shares[faction] = add128(p.shares[faction], shares);
  p.deposited = add64(p.deposited, amount);
  return shares;
}

/**
 * One pivot per position, in [earlyBoostEndTs, pivotEndTs), moving up to maxPivotBps of the current stake on
 * `from`. The fee (floor) stays in the vault and joins the prize pool. The moved shares keep their boost,
 * scaled down by the fee: sharesIn = sharesOut * (amount - fee) / amount.
 */
export function pivotStake(r: Round, p: Position, from: number, to: number, amount: bigint, now: bigint, c: ArenaConfig = DEFAULT_CONFIG) {
  if (r.status !== "Open") fail("AlreadySettled");
  if (now < r.earlyBoostEndTs || now >= r.pivotEndTs) fail("PivotWindowClosed");
  checkFaction(r, from); checkFaction(r, to);
  if (from === to) fail("SameFactionPivot");
  if (amount <= 0n) fail("ZeroAmount");
  if (p.pivotsUsed >= 1) fail("PivotLimitExceeded");
  if (amount > mulDiv(p.stakes[from], c.maxPivotBps, BPS)) fail("PivotExceedsMaxPercent");
  const fee = mulDiv(amount, c.pivotFeeBps, BPS);
  const net = amount - fee;
  const sharesOut = mulDiv(p.shares[from], amount, p.stakes[from]);
  const sharesIn = mulDiv(sharesOut, net, amount);
  p.stakes[from] = sub(p.stakes[from], amount, U64_MAX); p.shares[from] = sub(p.shares[from], sharesOut, U128_MAX);
  p.stakes[to] = add64(p.stakes[to], net); p.shares[to] = add128(p.shares[to], sharesIn);
  r.pools[from] = sub(r.pools[from], amount, U64_MAX); r.shares[from] = sub(r.shares[from], sharesOut, U128_MAX);
  r.pools[to] = add64(r.pools[to], net); r.shares[to] = add128(r.shares[to], sharesIn);
  r.pivotFees = add64(r.pivotFees, fee);
  p.pivotsUsed += 1;
  return { fee, net, sharesOut, sharesIn };
}

/** Oracle settlement after endTs. Sends the protocol fee to the treasury; or marks the round refundable. */
export function settleRound(r: Round, scoresScaled: bigint[], now: bigint, c: ArenaConfig = DEFAULT_CONFIG): Outcome {
  if (r.status !== "Open") fail("AlreadySettled");
  if (now < r.endTs) fail("RoundNotEnded");
  if (scoresScaled.length !== r.factionCount) fail("InvalidFactionIndex");
  const outcome = pickOutcome(scoresScaled, r.shares.slice(0, r.factionCount));
  r.outcome = outcome;
  if (outcome.kind === "refund") { r.status = "CancelledRefundable"; return outcome; }
  const total = add64(r.pools.reduce((a, b) => add64(a, b), 0n), r.pivotFees);
  if (total !== r.vault) fail("VaultMismatch");
  const fee = mulDiv(total, c.protocolFeeBps, BPS);
  r.vault -= fee; r.treasury += fee;
  r.netPrize = total - fee;
  r.winningShares = outcome.factions.reduce((a, f) => add128(a, r.shares[f]), 0n);
  if (r.winningShares === 0n) fail("ZeroWinningShares");
  r.status = "Settled";
  return outcome;
}

export function claimPayout(r: Round, p: Position): bigint {
  if (r.status !== "Settled" || r.outcome?.kind !== "winners") fail("NotSettled");
  if (p.claimed) fail("AlreadyClaimed");
  const mine = r.outcome!.kind === "winners" ? r.outcome!.factions.reduce((a, f) => add128(a, p.shares[f]), 0n) : 0n;
  if (mine === 0n) fail("ZeroWinningShares");
  const payout = mulDiv(r.netPrize, mine, r.winningShares);
  r.vault = sub(r.vault, payout, U64_MAX);
  p.claimed = true;
  return payout;
}

/** Full refund of everything the user deposited, pivot fee included. */
export function claimRefund(r: Round, p: Position): bigint {
  if (r.status !== "CancelledRefundable") fail("NotRefundable");
  if (p.claimed) fail("AlreadyClaimed");
  if (p.deposited === 0n) fail("ZeroAmount");
  r.vault = sub(r.vault, p.deposited, U64_MAX);
  p.claimed = true;
  return p.deposited;
}
