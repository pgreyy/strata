// Devnet smoke test of sponsored free play: throwaway players (no SOL) join the open round through FreePlay.
//   node packages/oracle/scripts/freeplay-smoke.ts --round <id> --teams 0,3
// Player keys are kept under .rounds/<cluster>/players/ (git-ignored) so they can collect later:
//   node packages/oracle/scripts/freeplay-smoke.ts --round <id> --collect
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, Transaction } from "@solana/web3.js";
import { ArenaClient, FreePlay, RpcChain, SpendLedger } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const RPC = process.env.STRATA_RPC_URL ?? "https://api.devnet.solana.com";
if (/mainnet/.test(RPC)) throw new Error("devnet only");
const chain = RpcChain.fromUrl(RPC);
const arena = new ArenaClient(chain);
const sponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(resolve(ROOT, process.env.STRATA_SPONSOR_KEYPAIR ?? ".keys/sponsor.json"), "utf8"))));
const cfg = (await arena.config())!;
const dir = join(ROOT, ".rounds", "devnet", "players");
mkdirSync(dir, { recursive: true });
const fp = new FreePlay({ arena, chain, sponsor, stakeMint: cfg.stakeMint, ledger: new SpendLedger(join(ROOT, ".rounds", "devnet", "spend-smoke.json"), 200_000_000) });
const round = BigInt(arg("--round")!);
const sign = (b64: string, kp: Keypair) => { const t = Transaction.from(Buffer.from(b64, "base64")); t.partialSign(kp); return t.serialize({ requireAllSignatures: false }).toString("base64"); };
const before = await chain.connection.getBalance(sponsor.publicKey);
if (argv.includes("--collect")) {
  for (const f of (await import("node:fs")).readdirSync(dir).filter((f) => f.startsWith(`${round}-`))) {
    const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(dir, f), "utf8"))));
    const p = await arena.position(round, kp.publicKey);
    const r = (await arena.round(round))!;
    if (!p || p.claimed || (r.status === "settled" && !(r.winningFactionsMask & (1 << p.faction)))) { console.log(`${kp.publicKey.toBase58()}: nothing to collect`); continue; }
    const res = await fp.submit(sign(await fp.buildCollect(kp.publicKey, round), kp));
    console.log(`${kp.publicKey.toBase58()} ${res.kind} tx ${res.signature}`);
  }
} else {
  for (const team of (arg("--teams") ?? "0,3").split(",").map(Number)) {
    const kp = Keypair.generate();
    writeFileSync(join(dir, `${round}-${kp.publicKey.toBase58()}.json`), JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    const res = await fp.submit(sign(await fp.buildJoin(kp.publicKey, round, team), kp));
    console.log(`player ${kp.publicKey.toBase58()} joined team ${team}, tx ${res.signature}, SOL balance ${await chain.connection.getBalance(kp.publicKey)}`);
  }
}
console.log(`sponsor spent ${before - (await chain.connection.getBalance(sponsor.publicKey))} lamports`);
