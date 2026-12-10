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
  progression: (user: PublicKey, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("progression"), user.toBuffer()], pid)[0],
  /** A wallet's one-time claim record for one kind of points (0 = play points). */
  claim: (user: PublicKey, kind = POINTS_KIND_PLAY, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync([Buffer.from("claim"), Buffer.from([kind]), user.toBuffer()], pid)[0],
};
/** Kinds of points; only play points exist today (free, no cash value, never withdrawable). */
export const POINTS_KIND_PLAY = 0;

/** On-chain round id for a snapshot: start time and cadence, so one id per (start, cadence) and readable in logs. */
export const roundIdFor = (startTs: number, cadenceSec: number) => BigInt(startTs) * 100_000n + BigInt(cadenceSec);

export type RoundStatus = "open" | "settled" | "cancelledRefundable";
export type RoundAccount = {
  roundId: bigint; creator: PublicKey; vault: PublicKey; openTs: number; startTs: number; endTs: number; cadenceSec: number;
  factionCount: number; factionPools: bigint[]; entries: number[]; factionScores: bigint[]; prize: bigint; winningPool: bigint;
  winningFactionsMask: number; status: RoundStatus; settlementHash: string; snapshotHash: string;
};
export type PositionAccount = { user: PublicKey; roundId: bigint; faction: number; amount: bigint; claimed: boolean };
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
  async round(id: bigint): Promise<RoundAccount | null> {
    const r: any = await this.decode("round", pda.round(id, this.programId));
    if (!r) return null;
    return {
      roundId: big(r.roundId), creator: r.creator, vault: r.vault, openTs: Number(r.openTs), startTs: Number(r.startTs), endTs: Number(r.endTs),
      cadenceSec: r.cadenceSec, factionCount: r.factionCount, factionPools: r.factionPools.map(big), entries: r.entries.map(Number),
      factionScores: r.factionScores.map(big), prize: big(r.prize), winningPool: big(r.winningPool), winningFactionsMask: r.winningFactionsMask,
      status: Object.keys(r.status)[0] as RoundStatus, settlementHash: hex(r.settlementHash), snapshotHash: hex(r.snapshotHash),
    };
  }
  async position(id: bigint, user: PublicKey): Promise<PositionAccount | null> {
    const p: any = await this.decode("userPosition", pda.position(id, user, this.programId));
    return p && { user: p.user, roundId: big(p.roundId), faction: p.faction, amount: big(p.amount), claimed: p.claimed };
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

  /** Create the on-chain round for a snapshot (entries open now, close at its start), its fingerprint stored on-chain. */
  async createRound(creator: Keypair, stakeMint: PublicKey, snapshot: RoundSnapshot, snapshotHash: string): Promise<{ roundId: bigint; signature: string }> {
    const id = BigInt(snapshot.roundId);
    if (snapshot.endTs - snapshot.startTs !== ROUND_CHECKPOINTS * snapshot.cadenceSec) throw new Error("snapshot window is not 24 checkpoints");
    const signature = await this.chain.send([await this.ix("createRound", [
      new BN(id.toString()), new BN(snapshot.startTs), new BN(snapshot.endTs), snapshot.squads.length, snapshot.cadenceSec, hashBytes(snapshotHash),
    ], {
      creator: creator.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })], [creator]);
    return { roundId: id, signature };
  }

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
  joinIx(user: PublicKey, payer: PublicKey, stakeMint: PublicKey, id: bigint, faction: number, amount: bigint) {
    return this.ix("joinRound", [new BN(id.toString()), faction, new BN(amount.toString())], {
      user, payer, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user, this.programId), userAta: getAssociatedTokenAddressSync(stakeMint, user),
      stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
  }
  /** Add points to the user's existing position (same team) while entries are open. */
  addToPositionIx(user: PublicKey, stakeMint: PublicKey, id: bigint, amount: bigint) {
    return this.ix("addToPosition", [new BN(id.toString()), new BN(amount.toString())], {
      user, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user, this.programId), userAta: getAssociatedTokenAddressSync(stakeMint, user),
      stakeMint, tokenProgram: TOKEN_PROGRAM_ID,
    });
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
   * the on-chain team pools); the program rejects any other mask.
   */
  async settleRound(oracle: Keypair, payload: SettlementPayload, settlementHash: string): Promise<{ signature: string; mask: number }> {
    const id = BigInt(payload.roundId);
    const r = await this.round(id);
    if (!r) throw new Error(`round ${id} not found on-chain`);
    const scores = payload.scoresScaled.map((s) => BigInt(s));
    const o = pickOutcome(scores.slice(0, r.factionCount), r.factionPools.slice(0, r.factionCount));
    const mask = o.kind === "winners" ? o.mask : 0;
    const signature = await this.chain.send([await this.ix("settleRound", [new BN(id.toString()), scores.map((s) => new BN(s.toString())), mask, hashBytes(settlementHash)], {
      oracle: oracle.publicKey, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: r.vault,
    })], [oracle]);
    return { signature, mask };
  }

  claimPayoutIx(user: PublicKey, payer: PublicKey, stakeMint: PublicKey, id: bigint) {
    return this.ix("claimPayout", [new BN(id.toString())], {
      user, payer, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user, this.programId), progression: pda.progression(user, this.programId),
      userAta: getAssociatedTokenAddressSync(stakeMint, user), stakeMint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
  }
  async claimPayout(user: Keypair, stakeMint: PublicKey, id: bigint, payer: Keypair = user) {
    const signers = payer === user ? [user] : [payer, user];
    return this.chain.send([await this.claimPayoutIx(user.publicKey, payer.publicKey, stakeMint, id)], signers);
  }

  claimRefundIx(user: PublicKey, stakeMint: PublicKey, id: bigint) {
    return this.ix("claimRefund", [new BN(id.toString())], {
      user, config: pda.config(this.programId), round: pda.round(id, this.programId), vault: pda.vault(id, this.programId),
      position: pda.position(id, user, this.programId), userAta: getAssociatedTokenAddressSync(stakeMint, user), stakeMint, tokenProgram: TOKEN_PROGRAM_ID,
    });
  }
  async claimRefund(user: Keypair, stakeMint: PublicKey, id: bigint, payer: Keypair = user) {
    const signers = payer === user ? [user] : [payer, user];
    return this.chain.send([await this.claimRefundIx(user.publicKey, stakeMint, id)], signers);
  }
}
