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

/** Fresh chain with a 6-decimal test USDC mint, initialized config (fees 2% protocol, 4% pivot, 50% max pivot). */
export async function setup(o: { startTime?: number; protocolFeeBps?: number } = {}) {
  const chain = new SvmChain();
  chain.setTime(o.startTime ?? 1_800_000_000);
  const arena = new ArenaClient(chain);
  const admin = Keypair.generate(), oracle = Keypair.generate(), mintKp = Keypair.generate();
  chain.airdrop(admin.publicKey, 100n); chain.airdrop(oracle.publicKey, 100n);
  const mint = mintKp.publicKey;
  await chain.send([
    SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, lamports: 10_000_000, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint, 6, admin.publicKey, null),
  ], [admin, mintKp]);
  const treasuryAta = getAssociatedTokenAddressSync(mint, admin.publicKey);
  await chain.send([createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, treasuryAta, admin.publicKey, mint)], [admin]);
  await arena.initializeConfig(admin, { oracle: oracle.publicKey, usdcMint: mint, treasuryAta, protocolFeeBps: o.protocolFeeBps ?? 200, pivotFeeBps: 400, maxPivotBps: 5000 });
  const cfg = (await arena.config())!;
  /** A wallet with SOL for fees and `usdc` test USDC. */
  async function user(usdc = 1_000n) {
    const u = Keypair.generate();
    chain.airdrop(u.publicKey, 5n);
    const ata = getAssociatedTokenAddressSync(mint, u.publicKey);
    await chain.send([
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, u.publicKey, mint),
      createMintToInstruction(mint, ata, admin.publicKey, usdc * USDC),
    ], [admin]);
    return { kp: u, ata, balance: () => chain.tokenBalance(ata) };
  }
  return { chain, arena, admin, oracle, mint, treasuryAta, cfg, user };
}
