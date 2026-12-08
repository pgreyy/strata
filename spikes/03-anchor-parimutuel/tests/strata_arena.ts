// Spike 03 localnet test: full round lifecycle on a real test validator with a short real-time timeline.
import * as anchor from "@anchor-lang/core";
import { BN, type Program } from "@anchor-lang/core";
import { Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { createMint, createAssociatedTokenAccount, mintTo, getAccount, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { assert } from "chai";
import type { StrataArena } from "../target/types/strata_arena";

const USDC = 1_000_000n;
const u = (x: bigint) => new BN(x.toString());
const le = (id: number) => new BN(id).toArrayLike(Buffer, "le", 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("strata_arena", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.StrataArena as Program<StrataArena>;
  const conn = provider.connection;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const pid = program.programId;

  const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  const configPda = pda(Buffer.from("config"));
  const roundPda = (id: number) => pda(Buffer.from("round"), le(id));
  const vaultPda = (id: number) => pda(Buffer.from("vault"), le(id));
  const positionPda = (id: number, user: PublicKey) => pda(Buffer.from("position"), le(id), user.toBuffer());

  const oracle = Keypair.generate();
  const treasuryOwner = Keypair.generate();
  const names = ["alice", "bob", "carol", "dave", "erin"] as const;
  const users = Object.fromEntries(names.map((n) => [n, Keypair.generate()])) as Record<(typeof names)[number], Keypair>;
  const ata: Record<string, PublicKey> = {};
  let mint: PublicKey;
  let treasuryAta: PublicKey;
  let T = 0; // round start (chain seconds)
  const EARLY = 15, PIVOT_END = 30, END = 40;

  const chainNow = async () => (await conn.getBlockTime(await conn.getSlot("confirmed")))!;
  const waitUntil = async (ts: number) => { while ((await chainNow()) < ts) await sleep(400); };
  const bal = async (a: PublicKey) => (await getAccount(conn, a)).amount;

  async function expectErr(p: Promise<unknown>, code: string) {
    try { await p; } catch (e: any) {
      const got = e?.error?.errorCode?.code ?? e?.errorCode?.code ?? String(e);
      assert.include(String(got), code, `expected ${code}, got ${got}`);
      return;
    }
    assert.fail(`expected ${code}, but the transaction succeeded`);
  }

  const stake = (who: Keypair, id: number, faction: number, amount: bigint) =>
    program.methods.placeStake(new BN(id), faction, u(amount)).accountsPartial({
      user: who.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), position: positionPda(id, who.publicKey),
      userAta: ata[who.publicKey.toBase58()], usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }).signers([who]).rpc();
  const pivot = (who: Keypair, id: number, from: number, to: number, amount: bigint) =>
    program.methods.pivotStake(new BN(id), from, to, u(amount)).accountsPartial({
      user: who.publicKey, config: configPda, round: roundPda(id), position: positionPda(id, who.publicKey),
    }).signers([who]).rpc();
  const settle = (id: number, scores: number[], mask: number, signer: Keypair = oracle) =>
    program.methods.settleRound(new BN(id), scores.map((s) => new BN(s)), mask, Array(32).fill(id)).accountsPartial({
      oracle: signer.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), treasuryAta, usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID,
    }).signers([signer]).rpc();
  const claimAccounts = (who: Keypair, id: number) => ({
    user: who.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), position: positionPda(id, who.publicKey),
    userAta: ata[who.publicKey.toBase58()], usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID,
  });
  const claim = (who: Keypair, id: number) => program.methods.claimPayout(new BN(id)).accountsPartial(claimAccounts(who, id)).signers([who]).rpc();
  const refund = (who: Keypair, id: number) => program.methods.claimRefund(new BN(id)).accountsPartial(claimAccounts(who, id)).signers([who]).rpc();
  const createRound = (id: number, factions: number, signer: Keypair = admin, start = T, early = T + EARLY) =>
    program.methods.createRound(new BN(id), new BN(start), new BN(early), new BN(T + PIVOT_END), new BN(T + END), factions).accountsPartial({
      admin: signer.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }).signers(signer === admin ? [] : [signer]).rpc();

  async function claimDelta(who: Keypair, id: number, fn: typeof claim) {
    const a = ata[who.publicKey.toBase58()];
    const before = await bal(a);
    await fn(who, id);
    return (await bal(a)) - before;
  }

  it("setup: mint, funded users, config (account sizes checked)", async () => {
    for (const kp of [oracle, treasuryOwner, ...Object.values(users)]) {
      const sig = await conn.requestAirdrop(kp.publicKey, 2 * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
    }
    mint = await createMint(conn, admin, admin.publicKey, null, 6);
    treasuryAta = await createAssociatedTokenAccount(conn, admin, mint, treasuryOwner.publicKey);
    for (const kp of Object.values(users)) {
      ata[kp.publicKey.toBase58()] = await createAssociatedTokenAccount(conn, admin, mint, kp.publicKey);
      await mintTo(conn, admin, mint, ata[kp.publicKey.toBase58()], admin, 10_000n * USDC);
    }
    await program.methods.initializeConfig(oracle.publicKey, 200, 400, 5000).accountsPartial({
      admin: admin.publicKey, config: configPda, usdcMint: mint, treasuryAta, systemProgram: SystemProgram.programId,
    }).rpc();
    const cfg = await program.account.arenaConfig.fetch(configPda);
    assert.equal(cfg.protocolFeeBps, 200);
    assert.ok(cfg.oracleAuthority.equals(oracle.publicKey));
    assert.equal((await conn.getAccountInfo(configPda))!.data.length, 143);
  });

  it("create rounds 1-5 on one timeline; non-admin and bad windows rejected", async () => {
    T = (await chainNow()) + 3;
    await createRound(1, 4); await createRound(2, 4); await createRound(3, 4); await createRound(4, 2); await createRound(5, 4);
    await expectErr(createRound(6, 4, users.erin), "Unauthorized");
    await expectErr(createRound(7, 4, admin, T + 20, T + 10), "InvalidRoundWindow");
    await expectErr(createRound(8, 5), "InvalidFactionIndex");
    assert.equal((await conn.getAccountInfo(roundPda(1)))!.data.length, 309);
    assert.equal((await conn.getAccountInfo(vaultPda(1)))!.data.length, 165);
    const r = await program.account.round.fetch(roundPda(1));
    assert.ok(r.usdcVault.equals(vaultPda(1)));
    assert.deepEqual(r.status, { open: {} });
  });

  it("phase 0: staking before start is rejected (round 9 starts in 1000 s)", async () => {
    const s = (await chainNow()) + 1000;
    await program.methods.createRound(new BN(9), new BN(s), new BN(s + 10), new BN(s + 20), new BN(s + 30), 4).accountsPartial({
      admin: admin.publicKey, config: configPda, round: roundPda(9), vault: vaultPda(9), usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }).rpc();
    await expectErr(stake(users.alice, 9, 0, USDC), "StakingClosed");
  });

  it("phase 1 (early boost): stakes earn 1.00x-1.25x shares; pivot not yet open", async () => {
    await waitUntil(T);
    await stake(users.alice, 1, 0, 100n * USDC);
    await stake(users.bob, 1, 1, 100n * USDC);
    await stake(users.carol, 1, 1, 300n * USDC);
    await stake(users.alice, 3, 0, 40n * USDC);
    await stake(users.bob, 3, 1, 60n * USDC);
    await stake(users.alice, 4, 0, 70n * USDC);
    await stake(users.bob, 4, 0, 30n * USDC);
    await expectErr(pivot(users.alice, 1, 0, 1, 10n * USDC), "PivotWindowClosed");
    assert.isBelow(await chainNow(), T + EARLY, "phase 1 work finished inside the boost window");
    const p = await program.account.userPosition.fetch(positionPda(1, users.alice.publicKey));
    const shares = BigInt(p.factionShares[0].toString());
    assert.ok(shares > 100n * USDC && shares <= 125n * USDC, `boosted shares ${shares}`);
    assert.equal((await conn.getAccountInfo(positionPda(1, users.alice.publicKey)))!.data.length, 155);
    await expectErr(stake(users.alice, 1, 4, USDC), "InvalidFactionIndex");
    await expectErr(stake(users.alice, 1, 0, 0n), "ZeroAmount");
  });

  it("phase 2 (pivot window): one pivot <=50% with 4% fee; 1.00x stakes; limits enforced", async () => {
    await waitUntil(T + EARLY);
    const before = await program.account.userPosition.fetch(positionPda(1, users.carol.publicKey));
    await pivot(users.carol, 1, 1, 0, 100n * USDC);
    const after = await program.account.userPosition.fetch(positionPda(1, users.carol.publicKey));
    const out = (BigInt(before.factionShares[1].toString()) * 100n) / 300n;
    assert.equal(after.factionStakes[0].toString(), (96n * USDC).toString());
    assert.equal(after.factionShares[0].toString(), ((out * 96n * USDC) / (100n * USDC)).toString(), "boost kept, scaled by fee");
    const r1 = await program.account.round.fetch(roundPda(1));
    assert.equal(r1.pivotFees.toString(), (4n * USDC).toString());
    await expectErr(pivot(users.carol, 1, 1, 2, USDC), "PivotLimitExceeded");
    await expectErr(pivot(users.bob, 1, 1, 0, 50n * USDC + 1n), "PivotExceedsMaxPercent");
    await expectErr(pivot(users.bob, 1, 1, 1, USDC), "SameFactionPivot");
    await stake(users.dave, 1, 0, 50n * USDC);
    const d = await program.account.userPosition.fetch(positionPda(1, users.dave.publicKey));
    assert.equal(d.factionShares[0].toString(), (50n * USDC).toString(), "phase 2 stake is 1.00x");
    await stake(users.alice, 2, 0, 100n * USDC);
    await stake(users.bob, 2, 1, 300n * USDC);
    await stake(users.carol, 2, 2, 100n * USDC);
    await pivot(users.bob, 3, 1, 0, 20n * USDC); // round 3 refund must return this pivot fee too
    assert.isBelow(await chainNow(), T + PIVOT_END, "phase 2 work finished inside the pivot window");
  });

  it("phase 3 (locked): late stake and pivot rejected; settle before end rejected", async () => {
    await waitUntil(T + PIVOT_END);
    await expectErr(stake(users.erin, 1, 0, 10n * USDC), "StakingClosed");
    await expectErr(pivot(users.bob, 1, 1, 0, USDC), "PivotWindowClosed");
    await expectErr(settle(1, [5, 1, 0, 0], 0b0001), "RoundNotEnded");
  });

  it("settle round 1: oracle-only, mask verified, 2% fee to treasury, exact payouts, no double claim", async () => {
    await waitUntil(T + END);
    await expectErr(settle(1, [5, 1, 0, 0], 0b0001, users.erin), "UnauthorizedOracle");
    await expectErr(settle(1, [5, 1, 0, 0], 0b0001, admin), "UnauthorizedOracle");
    await expectErr(settle(1, [5, 1, 0, 0], 0b0010), "InvalidWinningMask");
    const tBefore = await bal(treasuryAta);
    const sig = await settle(1, [5, 1, 0, 0], 0b0001);
    await expectErr(settle(1, [5, 1, 0, 0], 0b0001), "AlreadySettled");

    const total = 550n * USDC; // 100 + 100 + 300 + 50 deposits (pivot fee stays inside)
    const fee = (total * 200n) / 10_000n;
    assert.equal(await bal(treasuryAta) - tBefore, fee);
    const r = await program.account.round.fetch(roundPda(1));
    assert.deepEqual(r.status, { settled: {} });
    assert.equal(r.winningFactionsMask, 1);
    assert.equal(r.netPrize.toString(), (total - fee).toString());

    await conn.confirmTransaction(sig, "confirmed");
    let tx = null;
    for (let i = 0; i < 20 && !tx; i++, await sleep(250)) tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const events = [...new anchor.EventParser(pid, program.coder).parseLogs(tx!.meta!.logMessages!)];
    assert.ok(events.some((e) => e.name === "roundSettled" && e.data.winningFactionsMask === 1), "RoundSettled event emitted");

    const winning = BigInt(r.winningShares.toString());
    const expected = async (kp: Keypair) =>
      ((total - fee) * BigInt((await program.account.userPosition.fetch(positionPda(1, kp.publicKey))).factionShares[0].toString())) / winning;
    let paid = 0n;
    for (const kp of [users.alice, users.carol, users.dave]) {
      const want = await expected(kp);
      const got = await claimDelta(kp, 1, claim);
      assert.equal(got, want);
      paid += got;
    }
    await expectErr(claim(users.alice, 1), "AlreadyClaimed");
    await expectErr(claim(users.bob, 1), "ZeroWinningShares");
    await expectErr(refund(users.bob, 1), "NotRefundable");
    const dust = await bal(vaultPda(1));
    assert.equal(paid + dust + fee, total, "deposits = payouts + dust + fee");
    assert.isBelow(Number(dust), 3, "dust below one unit per winner");
  });

  it("settle round 2: exact tie on factions 0 and 1 splits the pool by shares", async () => {
    await settle(2, [-7, -7, -9, -8], 0b0011);
    const a = await claimDelta(users.alice, 2, claim);
    const b = await claimDelta(users.bob, 2, claim);
    assert.equal(a, 122_500_000n, "490 * 100/400");
    assert.equal(b, 367_500_000n, "490 * 300/400");
    await expectErr(claim(users.carol, 2), "ZeroWinningShares");
  });

  it("settle round 3: unbacked top score -> full refunds including the pivot fee", async () => {
    await expectErr(settle(3, [1, 2, 99, 0], 0b0100), "InvalidWinningMask");
    await settle(3, [1, 2, 99, 0], 0);
    assert.deepEqual((await program.account.round.fetch(roundPda(3))).status, { cancelledRefundable: {} });
    await expectErr(claim(users.alice, 3), "NotSettled");
    assert.equal(await claimDelta(users.alice, 3, refund), 40n * USDC);
    assert.equal(await claimDelta(users.bob, 3, refund), 60n * USDC);
    await expectErr(refund(users.bob, 3), "AlreadyClaimed");
    assert.equal(await bal(vaultPda(3)), 0n);
  });

  it("settle round 4 (single faction) and round 5 (no stakes): refundable, no protocol fee", async () => {
    const tBefore = await bal(treasuryAta);
    await settle(4, [5, 9, 0, 0], 0);
    assert.equal(await claimDelta(users.alice, 4, refund), 70n * USDC);
    assert.equal(await claimDelta(users.bob, 4, refund), 30n * USDC);
    await settle(5, [1, 2, 3, 4], 0);
    assert.deepEqual((await program.account.round.fetch(roundPda(5))).status, { cancelledRefundable: {} });
    assert.equal(await bal(treasuryAta), tBefore);
  });
});
