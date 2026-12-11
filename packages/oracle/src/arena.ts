// Typed client for the strata_arena program. Instructions are built with Anchor's coder and every account passed
// explicitly (no RPC lookups during building), so the same code runs against a validator or LiteSVM.
import { createRequire } from "node:module";
import anchor from "@anchor-lang/core";
import { Keypair, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { hashBytes, pickOutcome, type RoundSnapshot, type SettlementPayload } from "@strata/engine";
import type { Chain } from "./chain.ts";

const { BN, Program } = anchor as any;
export const IDL = createRequire(import.meta.url)("../idl/strata_arena.json");
export const PROGRAM_ID = new PublicKey(IDL.address);

export const ROUND_CHECKPOINTS = 24;

const u64le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
export const pda = {
  config: (pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("config")], pid)[0],
  round: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("round"), u64le(id)], pid)[0],
  vault: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("vault"), u64le(id)], pid)[0],
  position: (id: bigint, user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("position"), u64le(id), user.toBuffer()], pid)[0],
  round2: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("round2"), u64le(id)], pid)[0],
  vault2: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("vault2"), u64le(id)], pid)[0],
  position2: (id: bigint, user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("position2"), u64le(id), user.toBuffer()], pid)[0],
  progression: (user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("progression"), user.toBuffer()], pid)[0],
  /** A wallet's one-time claim record for one kind of points (0 = play points). */
  claim: (user: PublicKey, kind = POINTS_KIND_PLAY, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("claim"), Buffer.from([kind]), user.toBuffer()], pid)[0],
};
/** Kinds of points; only play points exist today (free, no cash value, never withdrawable). */
export const POINTS_KIND_PLAY = 0;

/** On-chain round id for a snapshot: start time and cadence, so one id per (start, cadence) and readable in logs. */
export const roundIdFor = (startTs: number, cadenceSec: number) => BigInt(startTs) * 100_000n + BigInt(cadenceSec);

/** Version 2 rules (round2 accounts): early boost, shares, one move per position. */
export const BOOST_START_BPS = 12_500n, BOOST_END_BPS = 10_000n, BPS = 10_000n;
export const MOVE_MAX_BPS = 5_000n, MOVE_FEE_BPS = 400n, MOVE_OPEN_CHECKPOINT = 6, MOVE_CLOSE_CHECKPOINT = 18;
/** Boost in bps at `now`, exactly as the program computes it (straight line, rounded down to a whole bps). */
export function boostBps(openTs: number, startTs: number, now: number): bigint {
  if (now <= openTs || startTs <= openTs) return BOOST_START_BPS;
  if (now >= startTs) return BOOST_END_BPS;
  const span = BigInt(startTs - openTs), el = BigInt(now - openTs);
  return BOOST_START_BPS - ((BOOST_START_BPS - BOOST_END_BPS) * el + span - 1n) / span;
}
/** A move's fee, net points and shares, exactly as the program computes them. */
export function moveMath(stake: bigint, shares: bigint, amount: bigint) {
  const fee = (amount * MOVE_FEE_BPS) / BPS, net = amount - fee;
  const sharesOut = stake > 0n ? (shares * amount) / stake : 0n;
  return { max: (stake * MOVE_MAX_BPS) / BPS, fee, net, sharesOut, sharesIn: amount > 0n ? (sharesOut * net) / amount : 0n };
}

export type RoundStatus = "open" | "settled" | "cancelledRefundable";
/**
 * One shape for both layouts. Version 1 rounds have no boost: their shares equal their pools and winningShares equals
 * winningPool. `prize` includes move fees (version 2).
 */
export type RoundAccount = {
  version: 1 | 2;
  roundId: bigint; creator: PublicKey; vault: PublicKey; openTs: number; startTs: number; endTs: number; cadenceSec: number;
  factionCount: number; factionPools: bigint[]; factionShares: bigint[]; entries: number[]; factionScores: bigint[]; moveFees: bigint;
  prize: bigint; winningPool: bigint; winningShares: bigint;
  winningFactionsMask: number; status: RoundStatus; settlementHash: string; snapshotHash: string;
};
/** `faction` is the team chosen at join; `amount` the points staked now on all teams; `stakes`/`shares` per team. */
export type PositionAccount = {
  version: 1 | 2; user: PublicKey; roundId: bigint; faction: number; amount: bigint; stakes: bigint[]; shares: bigint[];
  deposited: bigint; moved: boolean; claimed: boolean;
};
export type ProgressionAccount = { user: PublicKey; wins: number[]; tiers: number[]; totalWins: number };
export type ConfigAccount = { admin: PublicKey; oracleAuthority: PublicKey; stakeMint: PublicKey };

const big = (x: any) => BigInt(x.toString());
const hex = (a: number[] | Uint8Array) => Buffer.from(a).toString("hex");

export class ArenaClient {
  readonly program: any;
  readonly chain: Chain;
  readonly programId: PublicKey;
  constructor(chain: Chain, programId: PublicKey = PROGRAM_ID) {
    this.chain = chain;
    this.programId = programId;
    // a provider is only needed for Anchor's builders; transactions go through `chain`
    this.program = new Program({ ...IDL, address: programId.toBase58() }, { connection: {} as any });
  }

  private ix(name: string, args: any[], accounts: Record<string, PublicKey>): Promise<TransactionInstruction> {
    return this.program.methods[name](...args).accountsStrict(accounts).instruction();
  }

  // ---- reads ----
  private async decode<T>(name: string, address: PublicKey): Promise<T | null> {
    const data = await this.chain.getAccountData(address);
    return data ? this.program.coder.accounts.decode(name, data) : null;
  }
  async config(): Promise<ConfigAccount | null> {
    const c: any = await this.decode("arenaConfig", pda.config(this.programId));
    return c && { admin: c.admin, oracleAuthority: c.oracleAuthority, stakeMint: c.stakeMint };
  }
  /** Round layout version (2 when a round2 account exists). A round never changes version, so this is cached. */
  private versions = new Map<string, 1 | 2>();
  async version(id: bigint): Promise<1 | 2> {
    const k = id.toString(), v = this.versions.get(k);
    if (v) return v;
    const two = !!(await this.chain.getAccountData(pda.round2(id, this.programId)));
    if (two) this.versions.set(k, 2);
    return two ? 2 : 1;
  }
  /** Decode a round account of either layout into the one shape. */
  decodeRound(data: Buffer | Uint8Array, version: 1 | 2): RoundAccount {
    const r: any = this.program.coder.accounts.decode(version === 2 ? "roundV2" : "round", data);
    const pools = r.factionPools.map(big);
    const n = r.factionCount, mask = r.winningFactionsMask;
    const winningPool = pools.reduce((a: bigint, p: bigint, i: number) => (i < n && mask & (1 << i) ? a + p : a), 0n);
    return {
      version, roundId: big(r.roundId), creator: r.creator, vault: r.vault, openTs: Number(r.openTs), startTs: Number(r.startTs), endTs: Number(r.endTs),
      cadenceSec: r.cadenceSec, factionCount: n, factionPools: pools, factionShares: version === 2 ? r.factionShares.map(big) : pools,
      entries: r.entries.map(Number), factionScores: r.factionScores.map(big), moveFees: version === 2 ? big(r.moveFees) : 0n,
      prize: big(r.prize), winningPool: version === 2 ? winningPool : big(r.winningPool), winningShares: version === 2 ? big(r.winningShares) : big(r.winningPool),
      winningFactionsMask: mask, status: Object.keys(r.status)[0] as RoundStatus, settlementHash: hex(r.settlementHash), snapshotHash: hex(r.snapshotHash),
    };
  }
  /** Decode a position account of either layout into the one shape. */
  decodePosition(data: Buffer | Uint8Array, version: 1 | 2): PositionAccount {
    const p: any = this.program.coder.accounts.decode(version === 2 ? "positionV2" : "userPosition", data);
    if (version === 2) {
      const stakes = p.stakes.map(big);
      return { version, user: p.user, roundId: big(p.roundId), faction: p.faction, amount: stakes.reduce((a: bigint, x: bigint) => a + x, 0n), stakes,
        shares: p.shares.map(big), deposited: big(p.deposited), moved: p.moved, claimed: p.claimed };
    }
    const amount = big(p.amount), stakes = [0n, 0n, 0n, 0n], shares = [0n, 0n, 0n, 0n];
    stakes[p.faction] = amount; shares[p.faction] = amount;
    return { version, user: p.user, roundId: big(p.roundId), faction: p.faction, amount, stakes, shares, deposited: amount, moved: false, claimed: p.claimed };
  }
  roundAddress = (id: bigint, version: 1 | 2) => (version === 2 ? pda.round2 : pda.round)(id, this.programId);
  positionAddress = (id: bigint, user: PublicKey, version: 1 | 2) => (version === 2 ? pda.position2 : pda.position)(id, user, this.programId);
  async round(id: bigint): Promise<RoundAccount | null> {
    const v = await this.version(id);
    const data = await this.chain.getAccountData(this.roundAddress(id, v));
    return data ? this.decodeRound(data, v) : null;
  }
  async position(id: bigint, user: PublicKey): Promise<PositionAccount | null> {
    const v = await this.version(id);
    const data = await this.chain.getAccountData(this.positionAddress(id, user, v));
    return data ? this.decodePosition(data, v) : null;
  }
  async progression(user: PublicKey): Promise<ProgressionAccount | null> {
    const p: any = await this.decode("userProgression", pda.progression(user, this.programId));
    return p && { user: p.user, wins: p.wins, tiers: p.tiers, totalWins: p.totalWins };
  }

  // ---- writes ----
  async initializeConfig(admin: Keypair, o: { oracle: PublicKey; stakeMint: PublicKey }) {
    return this.chain.send([await this.ix("initializeConfig", [o.oracle], {
      admin: admin.publicKey, config: pda.config(this.programId), stakeMint: o.stakeMint, systemProgram: SystemProgram.programId,
    })], [admin]);
  }

  /**
   * Create the on-chain round for a snapshot (entries open now, close at its start), its fingerprint stored on-chain.
   * New rounds use version 2 (boost and moves); `version: 1` creates the old layout (kept for tests of old rounds).
   */
  async createRound(creator: Keypair, stakeMint: PublicKey, snapshot: RoundSnapshot, snapshotHash: string, version: 1 | 2 = 2): Promise<{ roundId: bigint; signature: string }> {
    const id = BigInt(snapshot.roundId);
    if (snapshot.endTs - snapshot.startTs !== ROUND_CHECKPOINTS * snapshot.cadenceSec) throw new Error("snapshot window is not 24 checkpoints");
    const two = version === 2;
    const signature = await this.chain.send([await this.ix(two ? "createRoundV2" : "createRound", [
      new BN(id.toString()), new BN(snapshot.startTs), new BN(snapshot.endTs), snapshot.squads.length, snapshot.cadenceSec, hashBytes(snapshotHash),
    ], {
      creator: creator.publicKey, config: pda.config(this.programId), round: this.roundAddress(id, version),
      vault: (two ? pda.vault2 : pda.vault)(id, this.programId), stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })], [creator]);
    if (two) this.versions.set(id.toString(), 2);
    return { roundId: id, signature };
  }
  private vaultAddress = (id: bigint, v: 1 | 2) => (v === 2 ? pda.vault2 : pda.vault)(id, this.programId);

  /** The wallet's play-points claim record, or null if it never claimed. */
  async playClaim(user: PublicKey): Promise<{ amount: bigint; claimedAt: number } | null> {
    const c: any = await this.decode("claimRecord", pda.claim(user, POINTS_KIND_PLAY, this.programId));
    return c && { amount: big(c.amount), claimedAt: Number(c.claimedAt) };
  }
  /** One-time claim of 500 play points; `mintAuthority` (the sponsor) signs the mint, `payer` covers the record. */
  claimPlayIx(user: PublicKey, payer: PublicKey, mintAuthority: PublicKey, stakeMint: PublicKey) {
    return this.ix("claimPlayPoints", [], {
      user, payer, config: pda.config(this.programId), claim: pda.claim(user, POINTS_KIND_PLAY, this.programId), stakeMint, mintAuthority,
      userAta: getAssociatedTokenAddressSync(stakeMint, user), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
  }
  async joinIx(user: PublicKey, payer: PublicKey, stakeMint: PublicKey, id: bigint, faction: number, amount: bigint) {
    const v = await this.version(id);
    return this.ix(v === 2 ? "joinRoundV2" : "joinRound", [new BN(id.toString()), faction, new BN(amount.toString())], {
      user, payer, config: pda.config(this.programId), round: this.roundAddress(id, v), vault: this.vaultAddress(id, v),
      position: this.positionAddress(id, user, v), userAta: getAssociatedTokenAddressSync(stakeMint, user),
      stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
  }
  /** Top up the user's existing position (same team) while entries are open. */
  async addToPositionIx(user: PublicKey, stakeMint: PublicKey, id: bigint, amount: bigint) {
    const v = await this.version(id);
    return this.ix(v === 2 ? "addToPositionV2" : "addToPosition", [new BN(id.toString()), new BN(amount.toString())], {
      user, config: pda.config(this.programId), round: this.roundAddress(id, v), vault: this.vaultAddress(id, v),
      position: this.positionAddress(id, user, v), userAta: getAssociatedTokenAddressSync(stakeMint, user),
      stakeMint, tokenProgram: TOKEN_PROGRAM_ID,
    });
  }
  /** Version 2 only: move points once, from checkpoint 6 to 18 of the race (at most 50%, 4% fee kept in the round). */
  moveIx(user: PublicKey, id: bigint, from: number, to: number, amount: bigint) {
    return this.ix("movePoints", [new BN(id.toString()), from, to, new BN(amount.toString())], {
      user, round: pda.round2(id, this.programId), position: pda.position2(id, user, this.programId),
    });
  }
  async move(user: Keypair, id: bigint, from: number, to: number, amount: bigint, payer?: Keypair) {
    return this.chain.send([await this.moveIx(user.publicKey, id, from, to, amount)], payer ? [payer, user] : [user]);
  }
  async addToPosition(user: Keypair, stakeMint: PublicKey, id: bigint, amount: bigint, payer?: Keypair) {
    return this.chain.send([await this.addToPositionIx(user.publicKey, stakeMint, id, amount)], payer ? [payer, user] : [user]);
  }
  /** Join with the user paying rent, or with a sponsor (`payer`) paying rent and fees. */
  async join(user: Keypair, stakeMint: PublicKey, id: bigint, faction: number, amount: bigint, payer: Keypair = user) {
    const signers = payer === user ? [user] : [payer, user];
    return this.chain.send([await this.joinIx(user.publicKey, payer.publicKey, stakeMint, id, faction, amount)], signers);
  }

  /**
   * Settle with the payload's scores. The winner mask is computed exactly as the program does (engine pickOutcome over
   * the on-chain team shares; for version 1 rounds shares are the pools); the program rejects any other mask.
   */
  async settleRound(oracle: Keypair, payload: SettlementPayload, settlementHash: string): Promise<{ signature: string; mask: number }> {
    const id = BigInt(payload.roundId);
    const r = await this.round(id);
    if (!r) throw new Error(`round ${id} not found on-chain`);
    const scores = payload.scoresScaled.map((s) => BigInt(s));
    const o = pickOutcome(scores.slice(0, r.factionCount), r.factionShares.slice(0, r.factionCount));
    const mask = o.kind === "winners" ? o.mask : 0;
    const signature = await this.chain.send([await this.ix(r.version === 2 ? "settleRoundV2" : "settleRound", [new BN(id.toString()), scores.map((s) => new BN(s.toString())), mask, hashBytes(settlementHash)], {
      oracle: oracle.publicKey, config: pda.config(this.programId), round: this.roundAddress(id, r.version), vault: r.vault,
    })], [oracle]);
    return { signature, mask };
  }

  async claimPayoutIx(user: PublicKey, payer: PublicKey, stakeMint: PublicKey, id: bigint) {
    const v = await this.version(id);
    return this.ix(v === 2 ? "claimPayoutV2" : "claimPayout", [new BN(id.toString())], {
      user, payer, config: pda.config(this.programId), round: this.roundAddress(id, v), vault: this.vaultAddress(id, v),
      position: this.positionAddress(id, user, v), progression: pda.progression(user, this.programId),
      userAta: getAssociatedTokenAddressSync(stakeMint, user), stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
  }
  async claimPayout(user: Keypair, stakeMint: PublicKey, id: bigint, payer: Keypair = user) {
    const signers = payer === user ? [user] : [payer, user];
    return this.chain.send([await this.claimPayoutIx(user.publicKey, payer.publicKey, stakeMint, id)], signers);
  }

  async claimRefundIx(user: PublicKey, stakeMint: PublicKey, id: bigint) {
    const v = await this.version(id);
    return this.ix(v === 2 ? "claimRefundV2" : "claimRefund", [new BN(id.toString())], {
      user, config: pda.config(this.programId), round: this.roundAddress(id, v), vault: this.vaultAddress(id, v),
      position: this.positionAddress(id, user, v), userAta: getAssociatedTokenAddressSync(stakeMint, user), stakeMint, tokenProgram: TOKEN_PROGRAM_ID,
    });
  }
  async claimRefund(user: Keypair, stakeMint: PublicKey, id: bigint, payer: Keypair = user) {
    const signers = payer === user ? [user] : [payer, user];
    return this.chain.send([await this.claimRefundIx(user.publicKey, stakeMint, id)], signers);
  }
}
