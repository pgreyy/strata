// strata_arena program tests on LiteSVM: real 2-hour (and 24-hour) windows by moving the clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import anchor from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createMintToInstruction } from "@solana/spl-token";
import { sha256Hex, type RoundSnapshot, type SettlementPayload } from "@strata/engine";
import { pda, roundIdFor, type ArenaClient } from "../src/arena.ts";
import type { ChainError } from "../src/chain.ts";
import { FreePlay, FREE_POINTS, FEE_TOO_HIGH, SpendLedger, SpendCapError, UnknownTransactionError } from "../src/freeplay.ts";
import { setup, USDC as P } from "./svm.ts";

const { BN } = anchor as any;
const C = 300; // 5-minute checkpoints: a 2-hour round
const H = 3600;
const T = 1_800_000_000 - (1_800_000_000 % H) + 2 * H; // round start
const OPEN = T - 2 * H; // entries open (the previous round would be racing)

const snap = (start: number, cadence = C, factions = 4): RoundSnapshot =>
  ({ roundId: roundIdFor(start, cadence).toString(), cadenceSec: cadence, startTs: start, endTs: start + 24 * cadence, squads: Array(factions).fill({}) }) as any;
const payload = (roundId: bigint, scores: (number | bigint)[]): SettlementPayload =>
  ({ roundId: roundId.toString(), scoresScaled: [...scores, 0, 0, 0, 0].slice(0, 4).map(String) }) as any;
const HASH = sha256Hex("snapshot"), SHASH = sha256Hex("settlement");

async function fails(p: Promise<unknown>, code: string | RegExp) {
  await assert.rejects(p, (e: ChainError) => {
    if (typeof code === "string") assert.equal(e.code, code, `${e.message}\n${e.logs?.slice(-4).join("\n")}`);
    else assert.match(`${e.message}\n${(e.logs ?? []).join("\n")}`, code);
    return true;
  });
}
async function rawIx(arena: ArenaClient, name: string, args: any[], accounts: Record<string, any>, signers: Keypair[]) {
  return arena.chain.send([await (arena as any).ix(name, args, accounts)], signers);
}

test("create_round: admin or oracle only, fingerprint required, future start, 24 aligned checkpoints", async () => {
  const s = await setup({ startTime: OPEN });
  const stranger = await s.user(1n);
  await fails(s.arena.createRound(stranger.kp, s.mint, snap(T), HASH, 1), "Unauthorized");
  await fails(s.arena.createRound(s.oracle, s.mint, snap(T), "0".repeat(64), 1), "MissingHash");
  const raw = (id: bigint, start: number, end: number, cadence: number) => rawIx(s.arena, "createRound",
    [new BN(id.toString()), new BN(start), new BN(end), 4, cadence, Array.from(Buffer.from(HASH, "hex"))],
    { creator: s.oracle.publicKey, config: pda.config(), round: pda.round(id), vault: pda.vault(id), stakeMint: s.mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }, [s.oracle]);
  await fails(raw(77n, T + 1, T + 1 + 24 * C, C), "InvalidRoundWindow");
  await fails(raw(78n, T, T + 23 * C, C), "InvalidRoundWindow");
  await fails(raw(79n, T, T + 24 * 30, 30), "InvalidRoundWindow");
  await fails(raw(80n, OPEN - C, OPEN - C + 24 * C, C), "InvalidRoundWindow"); // start already passed
  const a = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1);
  const b = await s.arena.createRound(s.admin, s.mint, snap(T + 24 * C), HASH, 1); // the next, overlapping round
  const hourly = await s.arena.createRound(s.oracle, s.mint, snap(T, H), HASH, 1);
  const r = (await s.arena.round(a.roundId))!;
  assert.equal(r.snapshotHash, HASH);
  assert.deepEqual([r.cadenceSec, r.openTs, r.endTs - r.startTs], [C, OPEN, 2 * H]);
  assert.ok(r.creator.equals(s.oracle.publicKey));
  assert.ok((await s.arena.round(b.roundId))!.creator.equals(s.admin.publicKey));
  assert.equal((await s.arena.round(hourly.roundId))!.endTs - T, 24 * H);
  await assert.rejects(s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1), "same round id twice");
});

test("add to position: same team, raises stake and pool but not the player count; fails above balance and after close", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1);
  const [a, b, none] = [await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, id, 1, 100n * P);
  await s.arena.join(b.kp, s.mint, id, 2, 50n * P);
  await s.arena.addToPosition(a.kp, s.mint, id, 37n * P);
  const r = (await s.arena.round(id))!, pa = (await s.arena.position(id, a.kp.publicKey))!;
  assert.equal(pa.amount, 137n * P, "the stake rises");
  assert.equal(pa.faction, 1, "same team");
  assert.deepEqual(r.factionPools.map(Number), [0, 137e6, 50e6, 0], "the team's pool rises");
  assert.deepEqual(r.entries, [0, 1, 1, 0], "the player count does not");
  assert.equal(a.balance(), (1000n - 137n) * P);
  // above the balance, zero, and without a position: refused
  await fails(s.arena.addToPosition(a.kp, s.mint, id, 864n * P), /insufficient funds|0x1/);
  await fails(s.arena.addToPosition(a.kp, s.mint, id, 0n), "ZeroAmount");
  await fails(s.arena.addToPosition(none.kp, s.mint, id, 1n * P), /AccountNotInitialized|not initialized|0xbc4/);
  // last second of the entry window still works; from the start it fails
  s.chain.setTime(T - 1);
  await s.arena.addToPosition(b.kp, s.mint, id, 1n * P);
  s.chain.setTime(T);
  await fails(s.arena.addToPosition(a.kp, s.mint, id, 1n * P), "EntriesClosed");
  const r2 = (await s.arena.round(id))!;
  assert.deepEqual(r2.factionPools.map(Number), [0, 137e6, 51e6, 0]);
  assert.deepEqual(r2.entries, [0, 1, 1, 0]);
  // payouts use the raised stake: team 1 wins, a gets the whole pot
  s.chain.setTime(T + 24 * 300);
  await s.arena.settleRound(s.oracle, payload(id, [0, 9, 1, 0]), SHASH);
  await fails(s.arena.addToPosition(a.kp, s.mint, id, 1n * P), "AlreadySettled");
  await s.arena.claimPayout(a.kp, s.mint, id);
  assert.equal(a.balance(), (1000n - 137n + 188n) * P);
});

test("2-hour round: late join rejected, second team rejected, oracle checks, exact pro rata payouts, no fees", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1);
  const [a, b, c, late] = [await s.user(), await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, id, 0, 100n * P);
  await s.arena.join(b.kp, s.mint, id, 1, 300n * P);
  s.chain.setTime(T - 1);
  await s.arena.join(c.kp, s.mint, id, 1, 100n * P); // last second of the entry window
  // one entry per wallet per round, one team only
  await fails(s.arena.join(a.kp, s.mint, id, 0, 1n * P), /already in use/);
  await fails(s.arena.join(a.kp, s.mint, id, 2, 1n * P), /already in use/);
  s.chain.setTime(T);
  await fails(s.arena.join(late.kp, s.mint, id, 2, 10n * P), "EntriesClosed");
  assert.equal(late.balance(), 1000n * P);

  const r0 = (await s.arena.round(id))!;
  assert.deepEqual(r0.factionPools.map(Number), [100e6, 400e6, 0, 0]);
  assert.deepEqual(r0.entries, [1, 2, 0, 0]);
  const pa = (await s.arena.position(id, a.kp.publicKey))!;
  assert.deepEqual([pa.faction, pa.amount], [0, 100n * P]);

  s.chain.setTime(T + 24 * C - 1);
  await fails(s.arena.settleRound(s.oracle, payload(id, [1, 5, 0, 0]), SHASH), "RoundNotEnded");
  s.chain.setTime(T + 24 * C);
  await fails(s.arena.settleRound(a.kp, payload(id, [1, 5, 0, 0]), SHASH), "UnauthorizedOracle");
  await fails(rawIx(s.arena, "settleRound", [new BN(id.toString()), [1, 5, 0, 0].map((x) => new BN(x)), 0b0001, Array.from(Buffer.from(SHASH, "hex"))],
    { oracle: s.oracle.publicKey, config: pda.config(), round: pda.round(id), vault: pda.vault(id) }, [s.oracle]), "InvalidWinningMask");
  await fails(s.arena.settleRound(s.oracle, payload(id, [1, 5, 0, 0]), "0".repeat(64)), "MissingHash");
  const { mask } = await s.arena.settleRound(s.oracle, payload(id, [1, 5, 0, 0]), SHASH);
  assert.equal(mask, 0b0010);
  const r = (await s.arena.round(id))!;
  assert.deepEqual([r.status, r.prize, r.winningPool, r.settlementHash], ["settled", 500n * P, 400n * P, SHASH]);
  await fails(s.arena.settleRound(s.oracle, payload(id, [1, 5, 0, 0]), SHASH), "AlreadySettled");

  await fails(s.arena.claimPayout(a.kp, s.mint, id), "NotAWinner");
  await s.arena.claimPayout(b.kp, s.mint, id);
  await s.arena.claimPayout(c.kp, s.mint, id);
  assert.equal(b.balance(), 700n * P + 375n * P); // 300/400 of the 500 pot, nothing withheld
  assert.equal(c.balance(), 900n * P + 125n * P);
  await fails(s.arena.claimPayout(b.kp, s.mint, id), "AlreadyClaimed");
  assert.equal(s.chain.tokenBalance(pda.vault(id)), 0n, "vault fully paid out");
  const prog = (await s.arena.progression(b.kp.publicKey))!;
  assert.deepEqual([prog.wins, prog.tiers], [[0, 1, 0, 0], [0, 1, 0, 0]]);
});

test("sponsor pays: a wallet with no SOL joins and collects; the sponsor covers rent and fees", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1);
  const broke = await s.user(100n, 0n), other = await s.user(100n, 0n);
  assert.equal(s.chain.balance(broke.kp.publicKey), 0n);
  await assert.rejects(s.arena.join(broke.kp, s.mint, id, 2, 100n * P), "cannot pay rent and fees alone");
  const before = s.chain.balance(s.sponsor.publicKey);
  await s.arena.join(broke.kp, s.mint, id, 2, 100n * P, s.sponsor);
  await s.arena.join(other.kp, s.mint, id, 3, 100n * P, s.sponsor);
  assert.equal(s.chain.balance(broke.kp.publicKey), 0n, "player still holds no SOL");
  const paid = before - s.chain.balance(s.sponsor.publicKey);
  assert.ok(paid > 2n * 500_000n, `sponsor paid two position rents and the fees (paid ${paid})`);
  s.chain.setTime(T + 24 * C);
  await s.arena.settleRound(s.oracle, payload(id, [0, 0, 9, 1]), SHASH);
  await s.arena.claimPayout(broke.kp, s.mint, id, s.sponsor);
  assert.equal(broke.balance(), 200n * P);
  assert.equal(s.chain.balance(broke.kp.publicKey), 0n);
});

test("free play: one server-built transaction (account + 100 points + join); instruction check, wallet changes and daily cap", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1);
  mkdirSync(join(process.cwd(), "packages/oracle/.test-rounds"), { recursive: true });
  const dir = mkdtempSync(join(process.cwd(), "packages/oracle/.test-rounds/spend-"));
  const ledger = new SpendLedger(join(dir, "spend.json"), 10_000_000);
  const fp = new FreePlay({ arena: s.arena, chain: s.chain, sponsor: s.sponsor, stakeMint: s.mint, ledger });
  const player = Keypair.generate(); // never funded: no SOL, no token account
  const sign = (b64: string, kp = player) => { const tx = Transaction.from(Buffer.from(b64, "base64")); tx.partialSign(kp); return tx.serialize({ requireAllSignatures: false }).toString("base64"); };

  // a tampered transaction (an extra mint to the player) is refused before the sponsor signs
  const built = await fp.buildJoin(player.publicKey, id, 1);
  const t = Transaction.from(Buffer.from(built, "base64"));
  t.add(createMintToInstruction(s.mint, getAssociatedTokenAddressSync(s.mint, player.publicKey), s.sponsor.publicKey, 10n ** 12n));
  t.partialSign(player);
  await assert.rejects(fp.submit(t.serialize({ requireAllSignatures: false }).toString("base64")), UnknownTransactionError);
  // a transaction the server never built is refused
  const foreign = new Transaction({ feePayer: s.sponsor.publicKey, recentBlockhash: await s.chain.blockhash() })
    .add(SystemProgram.transfer({ fromPubkey: s.sponsor.publicKey, toPubkey: player.publicKey, lamports: 1 }));
  await assert.rejects(fp.submit(foreign.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64")), UnknownTransactionError);
  // not signed by the player: refused
  await assert.rejects(fp.submit(built), UnknownTransactionError);

  // a phone wallet may refresh the blockhash and add a compute-unit limit and price; the built instructions are unchanged
  const rebuild = (extra: TransactionInstruction[], after: TransactionInstruction[] = []) => {
    s.chain.svm.expireBlockhash();
    const tx = new Transaction({ feePayer: s.sponsor.publicKey, recentBlockhash: s.chain.svm.latestBlockhash() })
      .add(...extra, ...Transaction.from(Buffer.from(built, "base64")).instructions, ...after);
    tx.partialSign(player);
    return tx.serialize({ requireAllSignatures: false }).toString("base64");
  };
  const limit = ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 });
  // an extra instruction from any other program is refused
  const memo = new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("hi") });
  await assert.rejects(fp.submit(rebuild([limit], [memo])), UnknownTransactionError);
  // a priority fee above the 100,000-lamport cap is refused with its own message (200,000 units x 600,000 micro-lamports = 120,000 lamports)
  await assert.rejects(fp.submit(rebuild([limit, ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 600_000 })])),
    (e: UnknownTransactionError) => e instanceof UnknownTransactionError && e.message === FEE_TOO_HIGH && /120000 lamports above the cap/.test(e.reason));
  // the fee a phone wallet was seen adding (200,000 units x 200,000 micro-lamports = 40,000 lamports): accepted, and counted
  const res = await fp.submit(rebuild([limit, ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 })]));
  assert.equal(res.kind, "join");
  assert.ok(res.lamports >= 40_000 + 10_000, "the priority fee is part of the recorded cost");
  assert.equal(s.chain.balance(player.publicKey), 0n);
  assert.equal((await s.arena.position(id, player.publicKey))!.amount, FREE_POINTS);
  assert.equal(ledger.spent(), res.lamports);
  await assert.rejects(fp.submit(sign(built)), UnknownTransactionError, "one use only");
  // a second entry in the same round fails on-chain and is not charged to the cap
  const spent = ledger.spent();
  await fails(fp.submit(sign(await fp.buildJoin(player.publicKey, id, 2))), /already in use/);
  assert.equal(ledger.spent(), spent);

  // cap: a ledger with less than one entry's cost left refuses to build
  const tight = new FreePlay({ arena: s.arena, chain: s.chain, sponsor: s.sponsor, stakeMint: s.mint, ledger: new SpendLedger(join(dir, "tight.json"), 1_000_000) });
  await assert.rejects(tight.buildJoin(Keypair.generate().publicKey, id, 0), SpendCapError);

  // collect through the sponsor as well
  const rival = await s.user(100n, 0n);
  await s.arena.join(rival.kp, s.mint, id, 3, 100n * P, s.sponsor);
  s.chain.setTime(T + 24 * C);
  await s.arena.settleRound(s.oracle, payload(id, [0, 7, 0, 1]), SHASH);
  await fp.submit(sign(await fp.buildCollect(player.publicKey, id)));
  assert.equal(s.chain.tokenBalance(getAssociatedTokenAddressSync(s.mint, player.publicKey)), 200n * P);
  assert.equal(s.chain.balance(player.publicKey), 0n);
});

test("refunds: a single team, or no entries on the top score; refund pays back exactly", async () => {
  const s = await setup({ startTime: OPEN });
  const one = (await s.arena.createRound(s.oracle, s.mint, snap(T), HASH, 1)).roundId;
  const two = (await s.arena.createRound(s.oracle, s.mint, snap(T + 24 * C), HASH, 1)).roundId;
  const [a, b, c] = [await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, one, 0, 50n * P);
  await s.arena.join(b.kp, s.mint, one, 0, 70n * P);
  await s.arena.join(a.kp, s.mint, two, 0, 10n * P);
  await s.arena.join(c.kp, s.mint, two, 1, 10n * P);
  s.chain.setTime(T + 48 * C);
  assert.equal((await s.arena.settleRound(s.oracle, payload(one, [5, 1, 0, 0]), SHASH)).mask, 0);
  assert.equal((await s.arena.settleRound(s.oracle, payload(two, [1, 1, 9, 0]), SHASH)).mask, 0);
  await fails(s.arena.claimPayout(a.kp, s.mint, one), "NotSettled");
  await s.arena.claimRefund(a.kp, s.mint, one);
  await s.arena.claimRefund(b.kp, s.mint, one);
  await s.arena.claimRefund(c.kp, s.mint, two);
  await fails(s.arena.claimRefund(a.kp, s.mint, one), "AlreadyClaimed");
  assert.equal(a.balance(), 990n * P);
  assert.equal(b.balance(), 1000n * P);
  assert.equal(c.balance(), 1000n * P);
});

test("ties share the pot; badge tiers climb across rounds (1, 3, 7 wins)", async () => {
  const start0 = T;
  const s = await setup({ startTime: start0 - C });
  const [a, b, c] = [await s.user(), await s.user(), await s.user()];
  for (let k = 0; k < 7; k++) {
    const st = start0 + k * 24 * C;
    s.chain.setTime(st - C);
    const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(st), HASH, 1);
    await s.arena.join(a.kp, s.mint, id, 3, 1n * P);
    await s.arena.join(b.kp, s.mint, id, 0, 3n * P);
    await s.arena.join(c.kp, s.mint, id, 1, 1n * P);
    s.chain.setTime(st + 24 * C);
    const scores = k === 0 ? [4, 0, 0, 4] : [0, 0, 0, 4];
    assert.equal((await s.arena.settleRound(s.oracle, payload(id, scores), SHASH)).mask, k === 0 ? 0b1001 : 0b1000);
    const before = a.balance();
    await s.arena.claimPayout(a.kp, s.mint, id);
    if (k === 0) {
      await s.arena.claimPayout(b.kp, s.mint, id);
      assert.equal(a.balance() - before, 1_250_000n, "1/4 of the 5-point pot to the 1-point FADE entry");
      assert.equal(b.balance(), 1000n * P - 3n * P + 3_750_000n);
    }
    assert.equal((await s.arena.progression(a.kp.publicKey))!.tiers[3], k + 1 >= 7 ? 3 : k + 1 >= 3 ? 2 : 1);
  }
});

// ---------------- Version 2 rounds: early boost, shares, one move per position ----------------

const MOVE_OPEN = T + 6 * C, MOVE_CLOSE = T + 18 * C, END = T + 24 * C;

test("v2 boost: 1.25x at open, 1.125x halfway, 1.00x by the start; top ups get the boost of the moment; no late joins", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  const r0 = (await s.arena.round(id))!;
  assert.equal(r0.version, 2);
  assert.equal(r0.openTs, OPEN);
  const [a, b, c, late] = [await s.user(), await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, id, 0, 100n * P); // at open: 12500 bps
  s.chain.setTime(OPEN + H); // halfway through the 2-hour entry window: 11250 bps
  await s.arena.join(b.kp, s.mint, id, 1, 100n * P);
  await s.arena.addToPosition(a.kp, s.mint, id, 40n * P); // top up at 11250 bps
  s.chain.setTime(T - 1); // last second: 12500 - ceil(2500 x 7199 / 7200) = 10000 bps
  await s.arena.join(c.kp, s.mint, id, 2, 100n * P);
  s.chain.setTime(T);
  await fails(s.arena.join(late.kp, s.mint, id, 3, 10n * P), "EntriesClosed");
  await fails(s.arena.addToPosition(a.kp, s.mint, id, 1n * P), "EntriesClosed");
  const r = (await s.arena.round(id))!, pa = (await s.arena.position(id, a.kp.publicKey))!;
  assert.deepEqual(r.factionPools.map(Number), [140e6, 100e6, 100e6, 0]);
  assert.deepEqual(r.factionShares.map(Number), [125e6 + 45e6, 112.5e6, 100e6, 0], "shares = points x boost");
  assert.deepEqual(r.entries, [1, 1, 1, 0], "a top up is not a new player");
  assert.deepEqual([pa.version, pa.faction, Number(pa.amount), Number(pa.deposited)], [2, 0, 140e6, 140e6]);
  assert.deepEqual(pa.shares.map(Number), [170e6, 0, 0, 0]);
});

test("v2 move: window checkpoints 6 to 18, once only, at most 50%, 4% fee kept, shares keep their boost", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  const [a, b, c] = [await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, id, 0, 100n * P); // 125 shares
  await s.arena.join(b.kp, s.mint, id, 1, 100n * P); // 125 shares
  await s.arena.join(c.kp, s.mint, id, 2, 50n * P); // 62.5 shares
  s.chain.setTime(T); // racing, before checkpoint 6
  await fails(s.arena.move(a.kp, id, 0, 1, 10n * P), "MoveWindowClosed");
  s.chain.setTime(MOVE_OPEN - 1);
  await fails(s.arena.move(a.kp, id, 0, 1, 10n * P), "MoveWindowClosed");
  s.chain.setTime(MOVE_OPEN);
  await fails(s.arena.move(a.kp, id, 0, 1, 50n * P + 1n), "MoveTooLarge");
  await fails(s.arena.move(a.kp, id, 0, 0, 10n * P), "SameTeamMove");
  await fails(s.arena.move(a.kp, id, 2, 1, 10n * P), "NothingToMove");
  await fails(s.arena.move(a.kp, id, 0, 1, 0n), "ZeroAmount");
  await s.arena.move(a.kp, id, 0, 1, 50n * P); // fee 2, net 48; shares out 62.5, in 62.5 x 48 / 50 = 60
  const pa = (await s.arena.position(id, a.kp.publicKey))!;
  assert.deepEqual(pa.stakes.map(Number), [50e6, 48e6, 0, 0]);
  assert.deepEqual(pa.shares.map(Number), [62.5e6, 60e6, 0, 0]);
  assert.deepEqual([pa.moved, Number(pa.amount), Number(pa.deposited)], [true, 98e6, 100e6]);
  await fails(s.arena.move(a.kp, id, 1, 2, 1n * P), "AlreadyMoved");
  s.chain.setTime(MOVE_CLOSE - 1); // the last second of the window
  await s.arena.move(b.kp, id, 1, 2, 10n * P); // fee 0.4, net 9.6; shares out 12.5, in 12
  s.chain.setTime(MOVE_CLOSE); // last 6 checkpoints are locked
  await fails(s.arena.move(c.kp, id, 2, 0, 10n * P), "MoveWindowClosed");
  const r = (await s.arena.round(id))!;
  assert.deepEqual(r.factionPools.map(Number), [50e6, 138e6, 59.6e6, 0]);
  assert.deepEqual(r.factionShares.map(Number), [62.5e6, 172.5e6, 74.5e6, 0]);
  assert.equal(Number(r.moveFees), 2.4e6);
  assert.deepEqual(r.entries, [1, 2, 2, 0], "a move onto a new team counts the player there too");
  assert.equal(r.factionPools.reduce((x, y) => x + y, 0n) + r.moveFees, 250n * P, "every point stays in the round");
});

test("v2 settle and collect by shares: payout = all points x my winning shares / winning shares; badge only for a >50% team", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  const [a, b, c] = [await s.user(), await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, id, 0, 100n * P); // 125 shares on team 0
  s.chain.setTime(OPEN + H);
  await s.arena.join(b.kp, s.mint, id, 1, 100n * P); // 112.5 shares on team 1
  await s.arena.join(c.kp, s.mint, id, 2, 50n * P); // 56.25 shares on team 2
  s.chain.setTime(MOVE_OPEN);
  await s.arena.move(a.kp, id, 0, 1, 50n * P); // a: team 0 50 (62.5 shares), team 1 48 (60 shares); fee 2
  s.chain.setTime(END - 1);
  await fails(s.arena.settleRound(s.oracle, payload(id, [0, 9, 1, 0]), SHASH), "RoundNotEnded");
  s.chain.setTime(END);
  const { mask } = await s.arena.settleRound(s.oracle, payload(id, [0, 9, 1, 0]), SHASH);
  assert.equal(mask, 0b0010);
  const r = (await s.arena.round(id))!;
  assert.equal(r.status, "settled");
  assert.equal(r.prize, 250n * P, "stakes plus the move fee, no protocol fee");
  assert.equal(r.winningShares, 172_500_000n, "team 1: b 112.5 + a 60");
  const before = [a.balance(), b.balance()];
  await s.arena.claimPayout(a.kp, s.mint, id);
  await s.arena.claimPayout(b.kp, s.mint, id);
  const payA = (250_000_000n * 60_000_000n) / 172_500_000n, payB = (250_000_000n * 112_500_000n) / 172_500_000n;
  assert.equal(a.balance() - before[0], payA);
  assert.equal(b.balance() - before[1], payB);
  assert.ok(payA + payB <= r.prize && r.prize - (payA + payB) < 2n, "rounding dust only");
  await fails(s.arena.claimPayout(a.kp, s.mint, id), "AlreadyClaimed");
  await fails(s.arena.claimPayout(c.kp, s.mint, id), "NotAWinner");
  // badges: a holds 50 of 98 points on team 0 (> 50%) which lost: no badge; b holds 100% on the winner: one win
  assert.equal(await s.arena.progression(a.kp.publicKey).then((p) => p?.totalWins ?? 0), 0);
  assert.deepEqual((await s.arena.progression(b.kp.publicKey))!.wins, [0, 1, 0, 0]);
  await fails(s.arena.settleRound(s.oracle, payload(id, [0, 9, 1, 0]), SHASH), "AlreadySettled");
});

test("v2 refunds: fewer than two teams hold shares, or the top team holds none; the refund includes a move fee", async () => {
  const s = await setup({ startTime: OPEN });
  // one team only
  const one = (await s.arena.createRound(s.oracle, s.mint, snap(T), HASH)).roundId;
  const solo = await s.user();
  await s.arena.join(solo.kp, s.mint, one, 0, 100n * P);
  // the top-scoring team holds no shares; a moved first and paid a fee
  const two = (await s.arena.createRound(s.oracle, s.mint, snap(T + 24 * C), HASH)).roundId;
  const [a, b] = [await s.user(), await s.user()];
  await s.arena.join(a.kp, s.mint, two, 0, 100n * P);
  await s.arena.join(b.kp, s.mint, two, 1, 100n * P);
  s.chain.setTime(T + 24 * C + MOVE_OPEN - T);
  await s.arena.move(a.kp, two, 0, 1, 20n * P); // fee 0.8
  s.chain.setTime(END);
  assert.equal((await s.arena.settleRound(s.oracle, payload(one, [5, 1, 0, 0]), SHASH)).mask, 0);
  s.chain.setTime(END + 24 * C);
  assert.equal((await s.arena.settleRound(s.oracle, payload(two, [0, 1, 0, 9]), SHASH)).mask, 0);
  for (const [u, id] of [[solo, one], [a, two], [b, two]] as const) {
    assert.equal((await s.arena.round(id))!.status, "cancelledRefundable");
    await fails(s.arena.claimPayout(u.kp, s.mint, id), "NotSettled");
    await s.arena.claimRefund(u.kp, s.mint, id);
    assert.equal(u.balance(), 1000n * P, "every point back, the move fee included");
    await fails(s.arena.claimRefund(u.kp, s.mint, id), "AlreadyClaimed");
  }
});

test("v2 move through the sponsor: server-built move is countersigned; a wallet with no SOL can move", async () => {
  const s = await setup({ startTime: OPEN });
  const { roundId: id } = await s.arena.createRound(s.oracle, s.mint, snap(T), HASH);
  mkdirSync(join(process.cwd(), "packages/oracle/.test-rounds"), { recursive: true });
  const dir = mkdtempSync(join(process.cwd(), "packages/oracle/.test-rounds/spend-"));
  const fp = new FreePlay({ arena: s.arena, chain: s.chain, sponsor: s.sponsor, stakeMint: s.mint, ledger: new SpendLedger(join(dir, "spend.json"), 10_000_000) });
  const p = await s.user(100n, 0n), other = await s.user();
  const sign = (b64: string) => { const tx = Transaction.from(Buffer.from(b64, "base64")); tx.partialSign(p.kp); return tx.serialize({ requireAllSignatures: false }).toString("base64"); };
  await fp.submit(sign(await fp.buildStake(p.kp.publicKey, id, 0, 100n * P)));
  await s.arena.join(other.kp, s.mint, id, 1, 10n * P);
  s.chain.setTime(MOVE_OPEN);
  const res = await fp.submit(sign(await fp.buildMove(p.kp.publicKey, id, 0, 1, 25n * P)));
  assert.equal(res.kind, "move");
  assert.equal(s.chain.balance(p.kp.publicKey), 0n);
  assert.deepEqual((await s.arena.position(id, p.kp.publicKey))!.stakes.map(Number), [75e6, 24e6, 0, 0]);
});

test("old rounds stay readable: Round #23's devnet accounts (version 1 layout) decode with the new client", async () => {
  const s = await setup({ startTime: OPEN });
  const f = JSON.parse(readFileSync(new URL("./fixtures/round23-v1.json", import.meta.url), "utf8"));
  const r = s.arena.decodeRound(Buffer.from(f.round, "base64"), 1);
  assert.deepEqual([r.version, r.roundId.toString(), r.status, r.winningFactionsMask], [1, f.roundId, "settled", 4]);
  assert.deepEqual(r.factionPools.map(Number), [75e6, 164e6, 72e6, 90e6]);
  assert.deepEqual(r.factionShares, r.factionPools, "a version 1 round has no boost: shares are its pools");
  assert.deepEqual([Number(r.prize), Number(r.winningPool), Number(r.winningShares), Number(r.moveFees)], [401e6, 72e6, 72e6, 0]);
  const p = s.arena.decodePosition(Buffer.from(f.position, "base64"), 1);
  assert.deepEqual([p.user.toBase58(), p.faction, Number(p.amount), p.claimed, p.moved], [f.positionUser, 2, 71e6, true, false]);
  assert.equal((r.prize * p.shares[2]) / r.winningShares, 395_430_555n, "the payout the program paid for Round #23");
});
