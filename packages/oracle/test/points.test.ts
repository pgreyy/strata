// Play points rules on LiteSVM: a wallet claims 500 free points once ever; a stake is 1 point up to the balance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { sha256Hex, type RoundSnapshot } from "@strata/engine";
import { roundIdFor } from "../src/arena.ts";
import { setup, USDC as P } from "./svm.ts";

const C = 300, H = 3600;
const T = 1_800_000_000 - (1_800_000_000 % H) + 2 * H;
const OPEN = T - 2 * H;
const snap = (start: number): RoundSnapshot =>
  ({ roundId: roundIdFor(start, C).toString(), cadenceSec: C, startTs: start, endTs: start + 24 * C, squads: Array(4).fill({}) }) as any;

const fails = (p: Promise<unknown>, re: RegExp) =>
  assert.rejects(p, (e: any) => { assert.match(`${e.message}\n${(e.logs ?? []).join("\n")}`, re); return true; });

async function claim(s: Awaited<ReturnType<typeof setup>>, u: Keypair, mintAuthority = s.sponsor) {
  const ata = getAssociatedTokenAddressSync(s.mint, u.publicKey);
  return s.chain.send([
    createAssociatedTokenAccountIdempotentInstruction(s.sponsor.publicKey, ata, u.publicKey, s.mint),
    await s.arena.claimPlayIx(u.publicKey, s.sponsor.publicKey, mintAuthority.publicKey, s.mint),
  ], mintAuthority === s.sponsor ? [s.sponsor, u] : [s.sponsor, u, mintAuthority]);
}

test("claim: 500 free points once per wallet; a second claim fails", async () => {
  const s = await setup({ startTime: OPEN });
  const u = Keypair.generate();
  const ata = getAssociatedTokenAddressSync(s.mint, u.publicKey);
  await claim(s, u);
  assert.equal(s.chain.tokenBalance(ata), 500n * P);
  assert.equal((await s.arena.playClaim(u.publicKey))!.amount, 500n * P);
  await fails(claim(s, u), /already in use/);
  assert.equal(s.chain.tokenBalance(ata), 500n * P, "no second mint");
  await fails(claim(s, Keypair.generate(), Keypair.generate()), /Unauthorized/); // only the mint authority can sign
});

test("stake: below 1 point or above the balance fails; any amount in between works", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), sha256Hex("snapshot"));
  const u = Keypair.generate();
  await claim(s, u);
  await fails(s.arena.join(u, s.mint, id, 0, 0n, s.sponsor), /ZeroAmount/);
  await fails(s.arena.join(u, s.mint, id, 0, 500n * P + 1n, s.sponsor), /insufficient funds/);
  await s.arena.join(u, s.mint, id, 1, 137n * P, s.sponsor);
  assert.equal(s.chain.tokenBalance(getAssociatedTokenAddressSync(s.mint, u.publicKey)), 363n * P);
});
