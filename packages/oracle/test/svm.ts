// In-process chain for tests: LiteSVM running the built program, with a settable clock (real 24-hour windows in ms).
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { getTransactionDecoder } from "@solana/kit";
import { Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction,
  createMintToInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { ChainError, type Chain } from "../src/chain.ts";
import { ArenaClient, PROGRAM_ID } from "../src/arena.ts";

export const SO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "target", "deploy", "strata_arena.so");
const decoder = getTransactionDecoder();
export const USDC = 1_000_000n;

export class SvmChain implements Chain {
  readonly svm: LiteSVM;
  constructor() {
    if (!existsSync(SO)) throw new Error("build the program first: anchor build");
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(PROGRAM_ID.toBase58() as any, SO);
  }
  async send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    this.svm.expireBlockhash(); // fresh blockhash so identical instructions never collide
    const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: this.svm.latestBlockhash() }).add(...ixs);
    tx.sign(...signers);
    return this.sendSigned(tx);
  }
  async blockhash() { return this.svm.latestBlockhash(); }
  balance(k: PublicKey): bigint { return BigInt(this.svm.getBalance(k.toBase58() as any) ?? 0n); }
  async sendSigned(tx: Transaction): Promise<string> {
    const res = this.svm.sendTransaction(decoder.decode(tx.serialize()) as any);
    if (res instanceof FailedTransactionMetadata) throw new ChainError(`transaction failed: ${res.err().toString()}`, res.meta().logs());
    return tx.signatures[0].signature!.toString("base64");
  }
  async getAccountData(address: PublicKey): Promise<Buffer | null> {
    const a: any = this.svm.getAccount(address.toBase58() as any);
    return a && a.exists ? Buffer.from(a.data) : null;
  }
  async now() { return Number(this.svm.getClock().unixTimestamp); }
  setTime(unixSec: number) { const c = this.svm.getClock(); c.unixTimestamp = BigInt(unixSec); this.svm.setClock(c); }
  airdrop(to: PublicKey, sol = 10n) { this.svm.airdrop(to.toBase58() as any, (sol * 1_000_000_000n) as any); }
  tokenBalance(ata: PublicKey): bigint {
    const d = this.svm.getAccount(ata.toBase58() as any) as any;
    return d && d.exists ? Buffer.from(d.data).readBigUInt64LE(64) : 0n;
  }
}

/** Fresh chain with a 6-decimal points mint (the sponsor is its mint authority) and an initialized config. */
export async function setup(o: { startTime?: number } = {}) {
  const chain = new SvmChain();
  chain.setTime(o.startTime ?? 1_800_000_000);
  const arena = new ArenaClient(chain);
  const admin = Keypair.generate(), oracle = Keypair.generate(), sponsor = Keypair.generate(), mintKp = Keypair.generate();
  chain.airdrop(admin.publicKey, 100n); chain.airdrop(oracle.publicKey, 100n); chain.airdrop(sponsor.publicKey, 100n);
  const mint = mintKp.publicKey;
  await chain.send([
    SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, lamports: 10_000_000, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint, 6, sponsor.publicKey, null),
  ], [admin, mintKp]);
  await arena.initializeConfig(admin, { oracle: oracle.publicKey, stakeMint: mint });
  const cfg = (await arena.config())!;
  /** A wallet with `points` points; with `sol` 0 it holds no SOL at all (sponsored play). */
  async function user(points = 1_000n, sol = 5n) {
    const u = Keypair.generate();
    if (sol > 0n) chain.airdrop(u.publicKey, sol);
    const ata = getAssociatedTokenAddressSync(mint, u.publicKey);
    await chain.send([
      createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, ata, u.publicKey, mint),
      createMintToInstruction(mint, ata, sponsor.publicKey, points * USDC),
    ], [sponsor]);
    return { kp: u, ata, balance: () => chain.tokenBalance(ata) };
  }
  return { chain, arena, admin, oracle, sponsor, mint, cfg, user };
}
