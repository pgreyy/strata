// Strata oracle CLI.
//   init      [--points-mint <mint>]       create the 6-decimal points mint (sponsor = mint authority) and the config
//   faucet    --to <wallet> [--amount 100] mint points (sponsor signs)
//   draft     [--cadence 300] [--in <minutes> | --start <unix>]   draft from CoinGecko and create the round on-chain
//   settle    --round <id>                 score from history and settle on-chain (after the end)
//   verify    --round <id>                 recompute from published files and compare with on-chain state
//   status    [--round <id>]
//   run       [--cadence 300] [--interval 30] [--entry-min 15]   service loop: settle ended rounds, keep one round open
// Keys (paths, never printed): STRATA_ADMIN_KEYPAIR (config admin; keep it with the upgrade authority, offline),
// STRATA_ORACLE_KEYPAIR (creates and settles rounds), STRATA_SPONSOR_KEYPAIR (points mint authority, pays for players).
// Cluster: STRATA_RPC_URL (default localnet). Mainnet only with --mainnet, which reads STRATA_MAINNET_RPC_URL.
// COINGECKO_API_KEY and the STRATA_* values may live in .env.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { clientFromEnv } from "@strata/data";
import { ArenaClient, RpcChain, RoundStore, draftAndCreate, settle, tick, verifyRound, alignUp, loadStrataEnv, rpcUrl, clusterOf, readKeypair, type OracleCtx } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const argv = process.argv.slice(2);
const cmd = argv[0];
const arg = (k: string) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
const flag = (k: string) => argv.includes(k);

const envFile = join(ROOT, ".env");
loadStrataEnv(envFile);
const mainnet = flag("--mainnet");
const RPC = rpcUrl(mainnet);
const keypair = (envName: string, fallback: string) => readKeypair(resolve(ROOT, process.env[envName] ?? fallback));
const chain = RpcChain.fromUrl(RPC);
const arena = new ArenaClient(chain);
const log = (s: string) => console.log(`[${new Date().toISOString()}] ${s}`);
const nowSec = () => Math.floor(Date.now() / 1000);
const roundArg = () => { const r = arg("--round"); if (!r || !/^\d+$/.test(r)) throw new Error("--round <id> required"); return BigInt(r); };

async function main() {
  const cluster = await clusterOf(chain.connection, mainnet);
  const store = new RoundStore(resolve(ROOT, process.env.STRATA_ROUNDS_DIR ?? ".rounds", cluster));
  const oracleKey = () => keypair("STRATA_ORACLE_KEYPAIR", ".keys/oracle.json");
  // house entries: house-0..3.json next to the sponsor key (STRATA_HOUSE_DIR), 1 point each, sponsor pays
  const houseDir = resolve(ROOT, process.env.STRATA_HOUSE_DIR ?? ".keys");
  const houseFiles = [0, 1, 2, 3].map((i) => join(houseDir, `house-${i}.json`));
  const house = houseFiles.every(existsSync)
    ? { sponsor: keypair("STRATA_SPONSOR_KEYPAIR", ".keys/sponsor.json"), wallets: houseFiles.map(readKeypair), amount: BigInt(Math.round(Number(process.env.STRATA_HOUSE_POINTS ?? "1") * 1e6)) }
    : undefined;
  const ctx = (): OracleCtx => ({ cg: clientFromEnv(envFile), arena, oracle: oracleKey(), store, cluster, log, house });
  switch (cmd) {
    case "init": {
      const admin = keypair("STRATA_ADMIN_KEYPAIR", ".keys/upgrade-authority.json");
      const sponsor = keypair("STRATA_SPONSOR_KEYPAIR", ".keys/sponsor.json");
      if (await arena.config()) { log("config already initialized"); break; }
      let mint: PublicKey;
      if (arg("--points-mint")) mint = new PublicKey(arg("--points-mint")!);
      else {
        const m = Keypair.generate();
        mint = m.publicKey;
        const rent = await chain.connection.getMinimumBalanceForRentExemption(MINT_SIZE);
        await chain.send([
          SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, lamports: rent, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
          createInitializeMint2Instruction(mint, 6, sponsor.publicKey, null),
        ], [admin, m]);
        log(`created points mint ${mint.toBase58()} (6 decimals, sponsor ${sponsor.publicKey.toBase58()} is mint authority)`);
      }
      const sig = await arena.initializeConfig(admin, { oracle: oracleKey().publicKey, stakeMint: mint });
      log(`config initialized on ${cluster}: program ${arena.programId.toBase58()}, admin ${admin.publicKey.toBase58()}, oracle ${oracleKey().publicKey.toBase58()}, tx ${sig}`);
      break;
    }
    case "faucet": {
      const sponsor = keypair("STRATA_SPONSOR_KEYPAIR", ".keys/sponsor.json");
      const cfg = await arena.config();
      if (!cfg) throw new Error("config not initialized");
      const to = new PublicKey(arg("--to") ?? "");
      const amount = BigInt(arg("--amount") ?? "100") * 1_000_000n;
      const ata = getAssociatedTokenAddressSync(cfg.stakeMint, to);
      const sig = await chain.send([
        createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, ata, to, cfg.stakeMint),
        createMintToInstruction(cfg.stakeMint, ata, sponsor.publicKey, amount),
      ], [sponsor]);
      log(`sent ${amount / 1_000_000n} points to ${to.toBase58()} (tx ${sig})`);
      break;
    }
    case "draft": {
      const cadence = Number(arg("--cadence") ?? 300);
      const now = nowSec();
      const startTs = arg("--start") ? Number(arg("--start")) : alignUp(now + Number(arg("--in") ?? 15) * 60, cadence);
      const r = await draftAndCreate(ctx(), { cadenceSec: cadence, nowSec: now, startTs });
      log(`round ${r.roundId} ${r.created ? "created" : "already existed"}; entries close ${new Date(startTs * 1000).toISOString()}; snapshot ${r.snapshotHash}`);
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
      console.log(`cluster ${cluster}  program ${arena.programId.toBase58()}  config ${cfg ? `initialized, points mint ${cfg.stakeMint.toBase58()}` : "missing"}`);
      const ids = arg("--round") ? [arg("--round")!] : store.ids().slice(0, 5);
      for (const id of ids) {
        const r = await arena.round(BigInt(id));
        console.log(`round ${id}: ${r ? `${r.status}, ${new Date(r.startTs * 1000).toISOString()} -> ${new Date(r.endTs * 1000).toISOString()}, entries ${r.entries.join("/")}, pools ${r.factionPools.map((p) => Number(p) / 1e6).join("/")}, mask ${r.winningFactionsMask}` : "not on-chain"}`);
      }
      break;
    }
    case "run": {
      const cadence = Number(arg("--cadence") ?? 300);
      const every = Number(arg("--interval") ?? 30) * 1000;
      const entryWindowSec = Number(arg("--entry-min") ?? 15) * 60;
      const c = ctx();
      log(`service started: cadence ${cadence}s on ${cluster}, checking every ${every / 1000}s, first entry window ${entryWindowSec / 60} min, house entries ${house ? "on" : "off"}`);
      for (;;) {
        try { const t = await tick(c, { cadenceSec: cadence, nowSec: nowSec(), entryWindowSec }); if (t.action !== "waiting") log(JSON.stringify(t, (_, v) => (typeof v === "bigint" ? v.toString() : v))); }
        catch (e: any) { log(`tick failed (will retry): ${e.message}`); }
        await new Promise((r) => setTimeout(r, every));
      }
    }
    default:
      console.log("usage: oracle <init|faucet|draft|settle|verify|status|run> [options] [--mainnet]  (see the header of packages/oracle/scripts/oracle.ts)");
      process.exitCode = 2;
  }
}
main().catch((e) => { console.error(e.message); if (e.logs?.length) console.error(e.logs.slice(-6).join("\n")); process.exit(1); });
