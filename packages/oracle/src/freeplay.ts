// Free play: the server sponsors entries in its own 6-decimal points mint.
// Each build method makes one transaction with the sponsor as fee payer (and mint authority where it mints) and remembers
// its instructions for that player. The player's wallet signs it. Phone wallets may change an unsigned transaction
// before signing: a fresh blockhash, or compute-budget (priority fee) instructions. So submit() does not require the
// exact bytes. It adds the sponsor signature only if: the request is one the server built for this player and has not
// expired; the fee payer is the sponsor; the only signers are the sponsor and the player; the instructions are exactly
// the ones built, in order, with the same program, accounts (signer and writable flags) and data, apart from at most one
// compute-unit limit and one compute-unit price whose fee stays under a small cap; the player's signature verifies over
// the submitted message; and the day's SOL spending stays under the cap. The sponsor key never signs anything else.
import { createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ArenaClient } from "./arena.ts";
import type { Chain } from "./chain.ts";

export const POINTS = 1_000_000n; // 6 decimals
export const FREE_POINTS = 100n * POINTS;
/** Play points a wallet can claim once (the program mints exactly this; kept here for display and checks). */
export const PLAY_CLAIM_POINTS = 500n * POINTS;
export const LAMPORTS_PER_SIGNATURE = 5_000;
/** Rent-exempt minimum for an account of `len` bytes (current Solana rent parameters). */
export const rentFor = (len: number) => (len + 128) * 6_960;
const TOKEN_ACCOUNT_RENT = rentFor(165);
const POSITION_RENT = rentFor(8 + 32 + 8 + 1 + 8 + 1 + 1);
/** Version 2 position: team, stakes and shares per team, deposited, moved and claimed flags. */
const POSITION2_RENT = rentFor(8 + 32 + 8 + 1 + 4 * 8 + 4 * 16 + 8 + 1 + 1 + 1);
const PROGRESSION_RENT = rentFor(8 + 32 + 8 + 4 + 4 + 1);
const CLAIM_RENT = rentFor(8 + 32 + 1 + 8 + 8 + 1);

/** Lamports spent per UTC day, kept in a small JSON file so a restart does not reset the cap. */
export class SpendLedger {
  readonly file: string;
  readonly capLamports: number;
  constructor(file: string, capLamports: number) { this.file = file; this.capLamports = capLamports; }
  private read(): Record<string, number> { return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}; }
  static day(nowMs: number) { return new Date(nowMs).toISOString().slice(0, 10); }
  spent(nowMs = Date.now()) { return this.read()[SpendLedger.day(nowMs)] ?? 0; }
  remaining(nowMs = Date.now()) { return Math.max(0, this.capLamports - this.spent(nowMs)); }
  record(lamports: number, nowMs = Date.now()) {
    const all = this.read();
    const d = SpendLedger.day(nowMs);
    all[d] = (all[d] ?? 0) + lamports;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file + ".tmp", JSON.stringify(all));
    renameSync(this.file + ".tmp", this.file);
  }
}

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
/** Ed25519 signature check with Node's built-in crypto (no extra dependency). */
export function ed25519Verify(msg: Uint8Array, sig: Uint8Array, pubkey: Uint8Array): boolean {
  const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(pubkey)]), format: "der", type: "spki" });
  return verify(null, msg, key, sig);
}

export class SpendCapError extends Error {}
/** What the player sees when a request is unknown, expired or changed in a way the sponsor will not sign. */
export const EXPIRED = "This join request expired. Tap Join again.";
/** A transaction the sponsor will not sign. `reason` is for the server log only. */
export class UnknownTransactionError extends Error {
  readonly reason: string;
  constructor(message: string, reason = message) { super(message); this.reason = reason; }
}

/** Instruction as the message carries it: program, accounts with their signer and writable flags, data. */
type Ix = { program: string; keys: string[]; data: string };
type Pending = { expires: number; cost: number; user: string; kind: string; ixs: Ix[] };
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
/** Highest priority fee the sponsor accepts from a wallet-added compute-unit price, in lamports. */
export const MAX_PRIORITY_LAMPORTS = 100_000; // 0.0001 SOL; phone wallets were seen adding 40,000. Counted in the daily cap.
/** What the player sees when the wallet added a priority fee above MAX_PRIORITY_LAMPORTS. */
export const FEE_TOO_HIGH = "your wallet added a network fee above the site's limit";
const MAX_COMPUTE_UNITS = 1_400_000;
const ixOf = (i: TransactionInstruction): Ix => ({
  program: i.programId.toBase58(), keys: i.keys.map((k) => `${k.pubkey.toBase58()}:${k.isSigner ? "s" : ""}${k.isWritable ? "w" : ""}`), data: Buffer.from(i.data).toString("hex"),
});
const sameIx = (a: Ix, b: Ix) => a.program === b.program && a.data === b.data && a.keys.length === b.keys.length && a.keys.every((k, j) => k === b.keys[j]);

export class FreePlay {
  readonly arena: ArenaClient;
  readonly chain: Chain & { sendSigned(tx: Transaction): Promise<string>; blockhash(): Promise<string> };
  readonly sponsor: Keypair;
  readonly stakeMint: PublicKey;
  readonly ledger: SpendLedger;
  readonly ttlMs: number;
  private pending = new Map<string, Pending[]>(); // by player address
  constructor(o: { arena: ArenaClient; chain: FreePlay["chain"]; sponsor: Keypair; stakeMint: PublicKey; ledger: SpendLedger; ttlMs?: number }) {
    this.arena = o.arena; this.chain = o.chain; this.sponsor = o.sponsor; this.stakeMint = o.stakeMint; this.ledger = o.ledger; this.ttlMs = o.ttlMs ?? 120_000;
  }

  private async make(user: PublicKey, ixs: TransactionInstruction[], cost: number, kind: string): Promise<string> {
    if (cost + 2 * LAMPORTS_PER_SIGNATURE > this.ledger.remaining()) throw new SpendCapError("daily sponsor budget used up; try again tomorrow");
    const tx = new Transaction({ feePayer: this.sponsor.publicKey, recentBlockhash: await this.chain.blockhash() }).add(...ixs);
    const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    // expected instructions as the message carries them (flags merged across instructions, as the chain sees them)
    const expected = Transaction.from(wire).instructions.map(ixOf);
    const now = Date.now();
    for (const [k, list] of this.pending) { const live = list.filter((p) => p.expires >= now); if (live.length) this.pending.set(k, live); else this.pending.delete(k); }
    const list = this.pending.get(user.toBase58()) ?? [];
    list.push({ expires: now + this.ttlMs, cost: cost + 2 * LAMPORTS_PER_SIGNATURE, user: user.toBase58(), kind, ixs: expected });
    this.pending.set(user.toBase58(), list.slice(-8));
    return wire.toString("base64");
  }

  /** One transaction: create the player's points account, mint 100 points, join `faction` with them. */
  async buildJoin(user: PublicKey, roundId: bigint, faction: number): Promise<string> {
    const ata = getAssociatedTokenAddressSync(this.stakeMint, user);
    const hasAta = (await this.chain.getAccountData(ata)) !== null;
    return this.make(user, [
      createAssociatedTokenAccountIdempotentInstruction(this.sponsor.publicKey, ata, user, this.stakeMint),
      createMintToInstruction(this.stakeMint, ata, this.sponsor.publicKey, FREE_POINTS),
      await this.arena.joinIx(user, this.sponsor.publicKey, this.stakeMint, roundId, faction, FREE_POINTS),
    ], (hasAta ? 0 : TOKEN_ACCOUNT_RENT) + POSITION_RENT, "join");
  }

  /** One-time claim of 500 play points: create the points account if needed, then the program's claim (it creates the
   *  wallet's claim record, so a second claim fails on chain, and mints the points with the sponsor as mint authority). */
  async buildClaim(user: PublicKey): Promise<string> {
    const ata = getAssociatedTokenAddressSync(this.stakeMint, user);
    const hasAta = (await this.chain.getAccountData(ata)) !== null;
    return this.make(user, [
      createAssociatedTokenAccountIdempotentInstruction(this.sponsor.publicKey, ata, user, this.stakeMint),
      await this.arena.claimPlayIx(user, this.sponsor.publicKey, this.sponsor.publicKey, this.stakeMint),
    ], (hasAta ? 0 : TOKEN_ACCOUNT_RENT) + CLAIM_RENT, "claim");
  }

  /** Stake `amount` of the wallet's own points on one team (no minting). The program rejects 0, a second position in
   *  the round and late entries; the token transfer fails if the amount is above the balance. */
  async buildStake(user: PublicKey, roundId: bigint, faction: number, amount: bigint): Promise<string> {
    const rent = (await this.arena.version(roundId)) === 2 ? POSITION2_RENT : POSITION_RENT;
    return this.make(user, [await this.arena.joinIx(user, this.sponsor.publicKey, this.stakeMint, roundId, faction, amount)], rent, "stake");
  }

  /** Move points once (version 2 rounds), from checkpoint 6 to 18: the program checks the window, the 50% cap and that
   *  the position has not moved yet. No rent. */
  async buildMove(user: PublicKey, roundId: bigint, from: number, to: number, amount: bigint): Promise<string> {
    return this.make(user, [await this.arena.moveIx(user, roundId, from, to, amount)], 0, "move");
  }

  /** Add `amount` of the wallet's own points to its existing position (same team) while entries are open. No rent. */
  async buildAdd(user: PublicKey, roundId: bigint, amount: bigint): Promise<string> {
    return this.make(user, [await this.arena.addToPositionIx(user, this.stakeMint, roundId, amount)], 0, "add");
  }

  /** Collect a win (or a refund) with the sponsor paying the fee and any first-win progression rent. */
  async buildCollect(user: PublicKey, roundId: bigint): Promise<string> {
    const r = await this.arena.round(roundId);
    if (!r) throw new Error("round not found");
    if (r.status === "cancelledRefundable") return this.make(user, [await this.arena.claimRefundIx(user, this.stakeMint, roundId)], 0, "refund");
    const hasProg = (await this.arena.progression(user)) !== null;
    return this.make(user, [await this.arena.claimPayoutIx(user, this.sponsor.publicKey, this.stakeMint, roundId)], hasProg ? 0 : PROGRESSION_RENT, "collect");
  }

  /** Countersign and send a transaction the player signed. Refuses anything the server did not build. */
  async submit(signedBase64: string): Promise<{ signature: string; kind: string; lamports: number }> {
    let tx: Transaction;
    try { tx = Transaction.from(Buffer.from(signedBase64, "base64")); } catch { throw new UnknownTransactionError(EXPIRED, "unreadable transaction"); }
    if (!tx.feePayer?.equals(this.sponsor.publicKey)) throw new UnknownTransactionError(EXPIRED, "unexpected fee payer");
    const msg = tx.serializeMessage();
    const sponsor = this.sponsor.publicKey.toBase58();
    const signers = tx.signatures.map((s) => s.publicKey.toBase58());
    const others = signers.filter((k) => k !== sponsor);
    if (others.length !== 1 || signers.length !== 2) throw new UnknownTransactionError(EXPIRED, `unexpected signers (${signers.length})`);
    const user = others[0];
    const now = Date.now();
    const list = (this.pending.get(user) ?? []).filter((p) => p.expires >= now);
    if (!list.length) throw new UnknownTransactionError(EXPIRED, "no live request for this wallet (expired or never built)");
    // wallet-added compute budget: at most one limit and one price, no accounts; everything else must be ours, in order
    let limit: number | null = null, price: bigint | null = null;
    const ours: Ix[] = [];
    for (const i of tx.instructions) {
      const x = ixOf(i);
      if (x.program !== COMPUTE_BUDGET) { ours.push(x); continue; }
      const d = Buffer.from(i.data);
      if (i.keys.length) throw new UnknownTransactionError(EXPIRED, "compute budget instruction with accounts");
      if (d[0] === 2 && d.length === 5 && limit === null) limit = d.readUInt32LE(1);
      else if (d[0] === 3 && d.length === 9 && price === null) price = d.readBigUInt64LE(1);
      else throw new UnknownTransactionError(EXPIRED, `compute budget instruction ${d[0]} refused`);
    }
    const priority = price === null ? 0 : Number((price * BigInt(Math.min(limit ?? MAX_COMPUTE_UNITS, MAX_COMPUTE_UNITS)) + 999_999n) / 1_000_000n);
    if (priority > MAX_PRIORITY_LAMPORTS) throw new UnknownTransactionError(FEE_TOO_HIGH, `priority fee ${priority} lamports above the cap`);
    const p = list.find((c) => c.ixs.length === ours.length && c.ixs.every((x, j) => sameIx(x, ours[j])));
    if (!p) throw new UnknownTransactionError(EXPIRED, `instructions differ from the ones built (${ours.map((x) => x.program.slice(0, 6)).join(",")})`);
    const userSig = tx.signatures.find((s) => s.publicKey.toBase58() === user)?.signature;
    if (!userSig || !ed25519Verify(msg, userSig, new PublicKey(user).toBytes())) throw new UnknownTransactionError("missing or invalid player signature");
    const cost = p.cost + priority;
    if (cost > this.ledger.remaining()) throw new SpendCapError("daily sponsor budget used up; try again tomorrow");
    this.pending.set(user, (this.pending.get(user) ?? []).filter((c) => c !== p)); // one use
    tx.partialSign(this.sponsor);
    const signature = await this.chain.sendSigned(tx);
    this.ledger.record(cost);
    return { signature, kind: p.kind, lamports: cost };
  }
}
