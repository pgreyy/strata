// Throwaway localnet for Spike 04: solana-test-validator with the Spike 03 program, plus seeded rounds.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import anchor from "@anchor-lang/core";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { createAssociatedTokenAccount, createMint, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { IDL, PROGRAM_ID, configPda, roundPda, vaultPda, chainNow } from "./chain.ts";

const { BN, Program, AnchorProvider, Wallet } = anchor as any;
const SPIKE = new URL("..", import.meta.url).pathname;
const SO = join(SPIKE, "..", "03-anchor-parimutuel", "target", "deploy", "strata_arena.so");
const BIN = join(homedir(), ".local/share/solana/install/active_release/bin/solana-test-validator");

export type Localnet = {
  rpcUrl: string; connection: Connection; validator: ChildProcess; admin: Keypair; oracle: Keypair; mint: PublicKey;
  users: Keypair[]; openRoundId: bigint; futureRoundId: bigint; stop: () => void;
};

export async function startLocalnet(rpcPort = 18899): Promise<Localnet> {
  if (!existsSync(SO)) throw new Error(`Build Spike 03 first (anchor build): missing ${SO}`);
  const ledger = join(SPIKE, ".test-ledger");
  mkdirSync(ledger, { recursive: true });
  const validator = spawn(BIN, [
    "--reset", "--quiet", "--ledger", ledger, "--rpc-port", String(rpcPort), "--faucet-port", String(rpcPort + 1000),
    "--gossip-port", String(rpcPort + 2000), "--dynamic-port-range", `${rpcPort + 2001}-${rpcPort + 2100}`,
    "--bpf-program", PROGRAM_ID.toBase58(), SO,
  ], { stdio: "ignore" });
  const stop = () => { if (validator.exitCode === null) validator.kill("SIGTERM"); };
  const rpcUrl = `http://127.0.0.1:${rpcPort}`;
  const connection = new Connection(rpcUrl, "confirmed");
  for (let i = 0; ; i++) {
    try { if ((await connection.getSlot()) > 1) break; } catch { /* not up yet */ }
    if (i > 120 || validator.exitCode !== null) { stop(); throw new Error("solana-test-validator did not start"); }
    await new Promise((r) => setTimeout(r, 500));
  }

  const admin = Keypair.generate(), oracle = Keypair.generate(), treasury = Keypair.generate();
  const users = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  for (const kp of [admin, oracle, treasury, ...users]) await connection.confirmTransaction(await connection.requestAirdrop(kp.publicKey, 5 * LAMPORTS_PER_SOL), "confirmed");
  const mint = await createMint(connection, admin, admin.publicKey, null, 6);
  const treasuryAta = await createAssociatedTokenAccount(connection, admin, mint, treasury.publicKey);
  // users[0] and users[1] get 1,000 USDC; users[2] gets none (insufficient-balance case)
  for (const u of users.slice(0, 2)) await mintTo(connection, admin, mint, await createAssociatedTokenAccount(connection, admin, mint, u.publicKey), admin, 1_000_000_000n);

  const program = new Program(IDL, new AnchorProvider(connection, new Wallet(admin), { commitment: "confirmed" }));
  await program.methods.initializeConfig(oracle.publicKey, 200, 400, 5000)
    .accountsPartial({ admin: admin.publicKey, config: configPda(), usdcMint: mint, treasuryAta, systemProgram: SystemProgram.programId }).rpc();
  const now = await chainNow(connection);
  const create = (id: bigint, start: number) => program.methods
    .createRound(new BN(id.toString()), new BN(start), new BN(start + 6 * 3600), new BN(start + 18 * 3600), new BN(start + 24 * 3600), 4)
    .accountsPartial({ admin: admin.publicKey, config: configPda(), round: roundPda(id), vault: vaultPda(id), usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .rpc();
  await create(1n, now - 60); // open, early boost phase, real 24h timeline
  await create(2n, now + 3600); // opens in an hour: staking closed
  return { rpcUrl, connection, validator, admin, oracle, mint, users, openRoundId: 1n, futureRoundId: 2n, stop };
}
