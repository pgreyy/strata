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

/** Round phases as fractions of the 24 checkpoints (spec: boost decays over 6 h, pivots until 18 h, end at 24 h). */
export const BOOST_CHECKPOINTS = 6;
export const PIVOT_CHECKPOINTS = 18;
export const ROUND_CHECKPOINTS = 24;

const u64le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
export const pda = {
  config: (pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("config")], pid)[0],
  round: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("round"), u64le(id)], pid)[0],
  vault: (id: bigint, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("vault"), u64le(id)], pid)[0],
  position: (id: bigint, user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("position"), u64le(id), user.toBuffer()], pid)[0],
  progression: (user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("progression"), user.toBuffer()], pid)[0],
};

/** On-chain round id for a snapshot: start time and cadence, so one id per (start, cadence) and readable in logs. */
export const roundIdFor = (startTs: number, cadenceSec: number) => BigInt(startTs) * 100_000n + BigInt(cadenceSec);

export type RoundStatus = "open" | "settled" | "cancelledRefundable";
export type RoundAccount = {
  roundId: bigint; creator: PublicKey; usdcVault: PublicKey; startTs: number; earlyBoostEndTs: number; pivotEndTs: number; endTs: number;
  factionCount: number; factionPools: bigint[]; factionShares: bigint[]; factionScores: bigint[]; pivotFees: bigint; netPrize: bigint;
  winningShares: bigint; winningFactionsMask: number; status: RoundStatus; settlementHash: string; snapshotHash: string; cadenceSec: number;
};
export type PositionAccount = { user: PublicKey; roundId: bigint; factionStakes: bigint[]; factionShares: bigint[]; deposited: bigint; pivotsUsed: number; claimed: boolean };
export type ProgressionAccount = { user: PublicKey; wins: number[]; tiers: number[]; totalWins: number };
export type ConfigAccount = { admin: PublicKey; oracleAuthority: PublicKey; usdcMint: PublicKey; treasuryAta: PublicKey; protocolFeeBps: number; pivotFeeBps: number; maxPivotBps: number };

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
    return c && { admin: c.admin, oracleAuthority: c.oracleAuthority, usdcMint: c.usdcMint, treasuryAta: c.treasuryAta, protocolFeeBps: c.protocolFeeBps, pivotFeeBps: c.pivotFeeBps, maxPivotBps: c.maxPivotBps };
  }
  async round(id: bigint): Promise<RoundAccount | null> {
    const r: any = await this.decode("round", pda.round(id, this.programId));
    if (!r) return null;
    return {
      roundId: big(r.roundId), creator: r.creator, usdcVault: r.usdcVault, startTs: Number(r.startTs), earlyBoostEndTs: Number(r.earlyBoostEndTs),
      pivotEndTs: Number(r.pivotEndTs), endTs: Number(r.endTs), factionCount: r.factionCount, factionPools: r.factionPools.map(big),
      factionShares: r.factionShares.map(big), factionScores: r.factionScores.map(big), pivotFees: big(r.pivotFees), netPrize: big(r.netPrize),
      winningShares: big(r.winningShares), winningFactionsMask: r.winningFactionsMask, status: Object.keys(r.status)[0] as RoundStatus,
      settlementHash: hex(r.settlementHash), snapshotHash: hex(r.snapshotHash), cadenceSec: r.cadenceSec,
    };
  }
  async position(id: bigint, user: PublicKey): Promise<PositionAccount | null> {
    const p: any = await this.decode("userPosition", pda.position(id, user, this.programId));
    return p && { user: p.user, roundId: big(p.roundId), factionStakes: p.factionStakes.map(big), factionShares: p.factionShares.map(big), deposited: big(p.deposited), pivotsUsed: p.pivotsUsed, claimed: p.claimed };
  }
  async progression(user: PublicKey): Promise<ProgressionAccount | null> {
    const p: any = await this.decode("userProgression", pda.progression(user, this.programId));
    return p && { user: p.user, wins: p.wins, tiers: p.tiers, totalWins: p.totalWins };
  }

  // ---- writes ----
  async initializeConfig(admin: Keypair, o: { oracle: PublicKey; usdcMint: PublicKey; treasuryAta: PublicKey; protocolFeeBps: number; pivotFeeBps: number; maxPivotBps: number }) {
    return this.chain.send([await this.ix("initializeConfig", [o.oracle, o.protocolFeeBps, o.pivotFeeBps, o.maxPivotBps], {
      admin: admin.publicKey, config: pda.config(this.programId), usdcMint: o.usdcMint, treasuryAta: o.treasuryAta, systemProgram: SystemProgram.programId,
    })], [admin]);
  }

  /** Create the on-chain round for a snapshot: windows from its checkpoints, its fingerprint stored on-chain. */
  async createRound(creator: Keypair, usdcMint: PublicKey, snapshot: RoundSnapshot, snapshotHash: string): Promise<{ roundId: bigint; signature: string }> {
    const id = BigInt(snapshot.roundId);
    const c = snapshot.cadenceSec;
    if (snapshot.endTs - snapshot.startTs !== ROUND_CHECKPOINTS * c) throw new Error("snapshot window is not 24 checkpoints");
    const signature = await this.chain.send([await this.ix("createRound", [
      new BN(id.toString()), new BN(snapshot.startTs), new BN(snapshot.startTs + BOOST_CHECKPOINTS * c), new BN(snapshot.startTs + PIVOT_CHECKPOINTS * c),
      new BN(snapshot.endTs), snapshot.squads.length, c, hashBytes(snapshotHash),
    ], {
      creator: creator.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      usdcMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })], [creator]);
    return { roundId: id, signature };
  }

  async placeStake(user: Keypair, usdcMint: PublicKey, id: bigint, faction: number, amount: bigint) {
    return this.chain.send([await this.ix("placeStake", [new BN(id.toString()), faction, new BN(amount.toString())], {
      user: user.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user.publicKey, this.programId), userAta: getAssociatedTokenAddressSync(usdcMint, user.publicKey),
      usdcMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })], [user]);
  }

  async pivotStake(user: Keypair, id: bigint, from: number, to: number, amount: bigint) {
    return this.chain.send([await this.ix("pivotStake", [new BN(id.toString()), from, to, new BN(amount.toString())], {
      user: user.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), position: pda.position(id, user.publicKey, this.programId),
    })], [user]);
  }

  /**
   * Settle with the payload's scores. The winner mask is computed exactly as the program does (engine pickOutcome over
   * the on-chain shares); the program rejects any other mask.
   */
  async settleRound(oracle: Keypair, cfg: ConfigAccount, payload: SettlementPayload, settlementHash: string): Promise<{ signature: string; mask: number }> {
    const id = BigInt(payload.roundId);
    const r = await this.round(id);
    if (!r) throw new Error(`round ${id} not found on-chain`);
    const scores = payload.scoresScaled.map((s) => BigInt(s));
    const o = pickOutcome(scores.slice(0, r.factionCount), r.factionShares.slice(0, r.factionCount));
    const mask = o.kind === "winners" ? o.mask : 0;
    const signature = await this.chain.send([await this.ix("settleRound", [new BN(id.toString()), scores.map((s) => new BN(s.toString())), mask, hashBytes(settlementHash)], {
      oracle: oracle.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: r.usdcVault,
      treasuryAta: cfg.treasuryAta, usdcMint: cfg.usdcMint, tokenProgram: TOKEN_PROGRAM_ID,
    })], [oracle]);
    return { signature, mask };
  }

  async claimPayout(user: Keypair, usdcMint: PublicKey, id: bigint) {
    return this.chain.send([await this.ix("claimPayout", [new BN(id.toString())], {
      user: user.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user.publicKey, this.programId), progression: pda.progression(user.publicKey, this.programId),
      userAta: getAssociatedTokenAddressSync(usdcMint, user.publicKey), usdcMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })], [user]);
  }

  async claimRefund(user: Keypair, usdcMint: PublicKey, id: bigint) {
    return this.chain.send([await this.ix("claimRefund", [new BN(id.toString())], {
      user: user.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user.publicKey, this.programId), userAta: getAssociatedTokenAddressSync(usdcMint, user.publicKey),
      usdcMint, tokenProgram: TOKEN_PROGRAM_ID,
    })], [user]);
  }
}
