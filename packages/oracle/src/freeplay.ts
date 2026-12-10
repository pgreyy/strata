// Free play: the server sponsors entries in its own 6-decimal points mint.
// build() makes one transaction (create the player's token account, mint 100 points, join) with the sponsor as fee
// payer and mint authority, and remembers its exact message. The player's wallet signs it. submit() adds the sponsor
// signature only if the message is byte-identical to one the server built (and not expired), the player's signature
// verifies, and the day's SOL spending stays under the cap. The sponsor key never signs anything else.
import { createHash, createPublicKey, verify } from "node:crypto";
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
export class UnknownTransactionError extends Error {}

type Pending = { expires: number; cost: number; user: string; kind: string };

export class FreePlay {
  readonly arena: ArenaClient;
  readonly chain: Chain & { sendSigned(tx: Transaction): Promise<string>; blockhash(): Promise<string> };
  readonly sponsor: Keypair;
  readonly stakeMint: PublicKey;
  readonly ledger: SpendLedger;
  readonly ttlMs: number;
  private pending = new Map<string, Pending>();
  constructor(o: { arena: ArenaClient; chain: FreePlay["chain"]; sponsor: Keypair; stakeMint: PublicKey; ledger: SpendLedger; ttlMs?: number }) {
    this.arena = o.arena; this.chain = o.chain; this.sponsor = o.sponsor; this.stakeMint = o.stakeMint; this.ledger = o.ledger; this.ttlMs = o.ttlMs ?? 120_000;
  }

  private async make(user: PublicKey, ixs: TransactionInstruction[], cost: number, kind: string): Promise<string> {
    if (cost + 2 * LAMPORTS_PER_SIGNATURE > this.ledger.remaining()) throw new SpendCapError("daily sponsor budget used up; try again tomorrow");
    const tx = new Transaction({ feePayer: this.sponsor.publicKey, recentBlockhash: await this.chain.blockhash() }).add(...ixs);
    const msg = tx.serializeMessage();
    const now = Date.now();
    for (const [k, p] of this.pending) if (p.expires < now) this.pending.delete(k);
    this.pending.set(createHash("sha256").update(msg).digest("hex"), { expires: now + this.ttlMs, cost: cost + 2 * LAMPORTS_PER_SIGNATURE, user: user.toBase58(), kind });
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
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
    return this.make(user, [await this.arena.joinIx(user, this.sponsor.publicKey, this.stakeMint, roundId, faction, amount)], POSITION_RENT, "stake");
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
    const tx = Transaction.from(Buffer.from(signedBase64, "base64"));
    const msg = tx.serializeMessage();
    const key = createHash("sha256").update(msg).digest("hex");
    const p = this.pending.get(key);
    if (!p || p.expires < Date.now()) throw new UnknownTransactionError("transaction was not built by this server or has expired");
    if (!tx.feePayer?.equals(this.sponsor.publicKey)) throw new UnknownTransactionError("unexpected fee payer");
    const userSig = tx.signatures.find((s) => s.publicKey.toBase58() === p.user)?.signature;
    if (!userSig || !ed25519Verify(msg, userSig, new PublicKey(p.user).toBytes())) throw new UnknownTransactionError("missing or invalid player signature");
    if (p.cost > this.ledger.remaining()) throw new SpendCapError("daily sponsor budget used up; try again tomorrow");
    this.pending.delete(key); // one use
    tx.partialSign(this.sponsor);
    const signature = await this.chain.sendSigned(tx);
    this.ledger.record(p.cost);
    return { signature, kind: p.kind, lamports: p.cost };
  }
}
