// Runs under `anchor test` against a real solana-test-validator with the freshly deployed program: the operator CLI
// end to end (init with test USDC, faucet, status), plus a round on RpcChain. Settlement needs the round to end, which
// a validator cannot fast-forward; the full lifecycle is covered on LiteSVM (program.test.ts, flow.test.ts).
// STRATA_LIVE_DRAFT=1 also drafts a real 5-minute round from CoinGecko and creates it on the validator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { sha256Hex } from "@strata/engine";
import { ArenaClient, RpcChain, RoundStore, roundIdFor, verifyRound } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RPC = process.env.ANCHOR_PROVIDER_URL ?? "http://127.0.0.1:8899";
const WALLET = process.env.ANCHOR_WALLET ?? join(ROOT, ".localnet-wallet", "id.json");
mkdirSync(join(ROOT, "packages", "oracle", ".test-rounds"), { recursive: true });
const ROUNDS = mkdtempSync(join(ROOT, "packages", "oracle", ".test-rounds", "validator-"));
const env = { ...process.env, STRATA_RPC_URL: RPC, STRATA_ADMIN_KEYPAIR: WALLET, STRATA_ORACLE_KEYPAIR: WALLET, STRATA_ROUNDS_DIR: ROUNDS };
const cli = (...a: string[]) => execFileSync("node", [join(ROOT, "packages", "oracle", "scripts", "oracle.ts"), ...a], { env, encoding: "utf8", timeout: 180_000 });
const chain = RpcChain.fromUrl(RPC);
const arena = new ArenaClient(chain);
const me = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET, "utf8"))));

test("CLI init creates test USDC and the config; rerun is a no-op", async () => {
  assert.match(cli("init", "--create-test-usdc"), /config initialized on localnet/);
  assert.match(cli("init", "--create-test-usdc"), /already initialized/);
  const cfg = (await arena.config())!;
  assert.ok(cfg.oracleAuthority.equals(me.publicKey));
  assert.deepEqual([cfg.protocolFeeBps, cfg.pivotFeeBps, cfg.maxPivotBps], [200, 400, 5000]);
});

test("faucet, round creation with fingerprint, stake, and early settlement refused on a real validator", async () => {
  const cfg = (await arena.config())!;
  assert.match(cli("faucet", "--to", me.publicKey.toBase58(), "--amount", "50"), /sent 50 test USDC/);
  const now = await chain.now();
  const start = Math.floor(now / 60) * 60;
  const snap: any = { roundId: roundIdFor(start, 60).toString(), cadenceSec: 60, startTs: start, endTs: start + 24 * 60, squads: [{}, {}, {}, {}] };
  const { roundId } = await arena.createRound(me, cfg.usdcMint, snap, sha256Hex("validator snapshot"));
  await arena.placeStake(me, cfg.usdcMint, roundId, 2, 7_000_000n);
  const r = (await arena.round(roundId))!;
  assert.equal(r.snapshotHash, sha256Hex("validator snapshot"));
  assert.equal(r.factionPools[2], 7_000_000n);
  assert.ok(r.factionShares[2] > 7_000_000n, "early boost applied");
  const bal = await chain.connection.getTokenAccountBalance(getAssociatedTokenAddressSync(cfg.usdcMint, me.publicKey));
  assert.equal(bal.value.amount, "43000000");
  await assert.rejects(arena.settleRound(me, cfg, { roundId: roundId.toString(), scoresScaled: ["1", "2", "3", "4"] } as any, sha256Hex("s")), (e: any) => e.code === "RoundNotEnded");
  assert.match(cli("status", "--round", roundId.toString()), /open/);
});

test("live: draft a real 5-minute round from CoinGecko and create it on the validator", { skip: process.env.STRATA_LIVE_DRAFT !== "1" && "set STRATA_LIVE_DRAFT=1" }, async () => {
  const out = cli("draft", "--cadence", "300");
  const m = /round (\d+) created; snapshot ([0-9a-f]{64})/.exec(out);
  assert.ok(m, out);
  const r = (await arena.round(BigInt(m[1])))!;
  assert.equal(r.snapshotHash, m[2]);
  assert.equal(r.factionCount, 4);
  const v = await verifyRound(arena, new RoundStore(join(ROUNDS, "localnet")), BigInt(m[1]));
  assert.ok(v.checks.find((c) => c.name.startsWith("on-chain snapshot_hash"))!.ok, "published snapshot matches on-chain fingerprint");
  // not settled yet: the snapshot check passes, the overall verdict is NOT VERIFIED and the exit code is 1
  let vout = "";
  try { cli("verify", "--round", m[1]); } catch (e: any) { vout = e.stdout; assert.equal(e.status, 1); }
  assert.match(vout.split("\n").find((l) => l.includes("snapshot_hash"))!, /^ok/);
  assert.match(vout, /NOT VERIFIED/);
  rmSync(ROUNDS, { recursive: true, force: true });
});
