// Strata oracle CLI. Talks to a real cluster (localnet by default; devnet only on the owner's go).
//   init      [--usdc-mint <mint> | --create-test-usdc] [--protocol-fee-bps 200] [--pivot-fee-bps 400] [--max-pivot-bps 5000]
//   faucet    --to <wallet> [--amount 100]        (test USDC only; the admin must be the mint authority)
//   draft     --cadence 3600|300                   draft from CoinGecko and create the round on-chain
//   settle    --round <id>                         score from history and settle on-chain (after the end)
//   verify    --round <id>                         recompute from published files and compare with on-chain state
//   status    [--round <id>]
//   run       --cadence 3600|300 [--interval 30]  service loop: settle when due, then draft the next round
// Environment: STRATA_RPC_URL (default http://127.0.0.1:8899), STRATA_ADMIN_KEYPAIR and STRATA_ORACLE_KEYPAIR
// (default .localnet-wallet/id.json), STRATA_ROUNDS_DIR (default .rounds), COINGECKO_API_KEY via .env.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { clientFromEnv } from "@strata/data";
import { ArenaClient, RpcChain, RoundStore, draftAndCreate, settle, tick, verifyRound, type OracleCtx } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const argv = process.argv.slice(2);
const cmd = argv[0];
const arg = (k: string) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
const flag = (k: string) => argv.includes(k);

const RPC = process.env.STRATA_RPC_URL ?? "http://127.0.0.1:8899";
const cluster = /devnet/.test(RPC) ? "devnet" : /mainnet/.test(RPC) ? "mainnet" : "localnet";
if (cluster === "mainnet") { console.error("refusing to run against mainnet"); process.exit(2); }

function keypair(envName: string): Keypair {
  const p = resolve(ROOT, process.env[envName] ?? ".localnet-wallet/id.json");
  if (!existsSync(p)) throw new Error(`${envName}: keypair file not found (set ${envName})`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}
const chain = RpcChain.fromUrl(RPC);
const arena = new ArenaClient(chain);
const store = new RoundStore(resolve(ROOT, process.env.STRATA_ROUNDS_DIR ?? ".rounds", cluster));
const log = (s: string) => console.log(`[${new Date().toISOString()}] ${s}`);
const ctx = (): OracleCtx => ({ cg: clientFromEnv(join(ROOT, ".env")), arena, oracle: keypair("STRATA_ORACLE_KEYPAIR"), store, cluster, log });
const roundArg = () => { const r = arg("--round"); if (!r || !/^\d+$/.test(r)) throw new Error("--round <id> required"); return BigInt(r); };
const nowSec = () => Math.floor(Date.now() / 1000);

async function main() {
  switch (cmd) {
    case "init": {
      const admin = keypair("STRATA_ADMIN_KEYPAIR"), oracle = keypair("STRATA_ORACLE_KEYPAIR");
      if (await arena.config()) { log("config already initialized"); break; }
      let mint: PublicKey;
      if (flag("--create-test-usdc")) {
        const m = Keypair.generate();
        mint = m.publicKey;
        const rent = await chain.connection.getMinimumBalanceForRentExemption(MINT_SIZE);
        await chain.send([
          SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, lamports: rent, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
          createInitializeMint2Instruction(mint, 6, admin.publicKey, null),
        ], [admin, m]);
        log(`created test USDC mint ${mint.toBase58()} (6 decimals, admin is mint authority)`);
      } else {
        const m = arg("--usdc-mint");
        if (!m) throw new Error("--usdc-mint <mint> or --create-test-usdc required");
        mint = new PublicKey(m);
      }
      const treasuryAta = getAssociatedTokenAddressSync(mint, admin.publicKey);
      await chain.send([createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, treasuryAta, admin.publicKey, mint)], [admin]);
      const sig = await arena.initializeConfig(admin, {
        oracle: oracle.publicKey, usdcMint: mint, treasuryAta,
        protocolFeeBps: Number(arg("--protocol-fee-bps") ?? 200), pivotFeeBps: Number(arg("--pivot-fee-bps") ?? 400), maxPivotBps: Number(arg("--max-pivot-bps") ?? 5000),
      });
      log(`config initialized on ${cluster}: program ${arena.programId.toBase58()}, oracle ${oracle.publicKey.toBase58()}, tx ${sig}`);
      break;
    }
    case "faucet": {
      const admin = keypair("STRATA_ADMIN_KEYPAIR");
      const cfg = await arena.config();
      if (!cfg) throw new Error("config not initialized");
      const to = new PublicKey(arg("--to") ?? "");
      const amount = BigInt(arg("--amount") ?? "100") * 1_000_000n;
      const ata = getAssociatedTokenAddressSync(cfg.usdcMint, to);
      const sig = await chain.send([
        createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, to, cfg.usdcMint),
        createMintToInstruction(cfg.usdcMint, ata, admin.publicKey, amount),
      ], [admin]);
      log(`sent ${amount / 1_000_000n} test USDC to ${to.toBase58()} (tx ${sig})`);
      break;
    }
    case "draft": {
      const cadence = Number(arg("--cadence") ?? 3600);
      const r = await draftAndCreate(ctx(), { cadenceSec: cadence, nowSec: nowSec() });
      log(`round ${r.roundId} ${r.created ? "created" : "already existed"}; snapshot ${r.snapshotHash}`);
      break;
    }
    case "settle": {
      const r = await settle(ctx(), { roundId: roundArg(), nowSec: nowSec() });
      log(`settlement hash ${r.hash}, winner mask ${r.mask}${r.settledNow ? "" : " (already settled)"}`);
      break;
    }
    case "verify": {
      const v = await verifyRound(arena, store, roundArg());
      for (const c of v.checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.detail ? `  (${c.detail})` : ""}`);
      console.log(v.ok ? "VERIFIED" : "NOT VERIFIED");
      process.exitCode = v.ok ? 0 : 1;
      break;
    }
    case "status": {
      const cfg = await arena.config();
      console.log(`cluster ${cluster}  program ${arena.programId.toBase58()}  config ${cfg ? "initialized" : "missing"}`);
      const ids = arg("--round") ? [arg("--round")!] : store.ids().slice(0, 5);
      for (const id of ids) {
        const r = await arena.round(BigInt(id));
        console.log(`round ${id}: ${r ? `${r.status}, ${new Date(r.startTs * 1000).toISOString()} -> ${new Date(r.endTs * 1000).toISOString()}, pools ${r.factionPools.map((p) => Number(p) / 1e6).join("/")} USDC, mask ${r.winningFactionsMask}` : "not on-chain"}`);
      }
      break;
    }
    case "run": {
      const cadence = Number(arg("--cadence") ?? 3600);
      const every = Number(arg("--interval") ?? 30) * 1000;
      const c = ctx();
      log(`service started: cadence ${cadence}s on ${cluster}, checking every ${every / 1000}s`);
      for (;;) {
        try { const t = await tick(c, { cadenceSec: cadence, nowSec: nowSec() }); if (t.action !== "waiting") log(JSON.stringify(t, (_, v) => (typeof v === "bigint" ? v.toString() : v))); }
        catch (e: any) { log(`tick failed (will retry): ${e.message}`); }
        await new Promise((r) => setTimeout(r, every));
      }
    }
    default:
      console.log("usage: oracle <init|faucet|draft|settle|verify|status|run> [options]  (see the header of packages/oracle/scripts/oracle.ts)");
      process.exitCode = 2;
  }
}
main().catch((e) => { console.error(e.message); if (e.logs?.length) console.error(e.logs.slice(-6).join("\n")); process.exit(1); });
