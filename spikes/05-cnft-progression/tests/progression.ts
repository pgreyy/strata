// Spike 05: progression badges earned at claim time. Award -> tier lookup -> non-transferability.
import * as anchor from "@anchor-lang/core";
import { BN, type Program } from "@anchor-lang/core";
import { Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { createMint, createAssociatedTokenAccount, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { assert } from "chai";
import type { StrataArena } from "../target/types/strata_arena";
import idl from "../target/idl/strata_arena.json";

const USDC = 1_000_000n;
const u = (x: bigint) => new BN(x.toString());
const le = (id: number) => new BN(id).toArrayLike(Buffer, "le", 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const DOCTRINES = ["Vault Tactician", "Trend Rider", "Pack Scout", "Contrarian Edge"] as const;
const TIER_NAMES = ["", "Tier I", "Tier II", "Tier III"];

describe("progression badges", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.StrataArena as Program<StrataArena>;
  const conn = provider.connection;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const pid = program.programId;
  const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, pid)[0];
  const configPda = pda(Buffer.from("config"));
  const roundPda = (id: number) => pda(Buffer.from("round"), le(id));
  const vaultPda = (id: number) => pda(Buffer.from("vault"), le(id));
  const positionPda = (id: number, w: PublicKey) => pda(Buffer.from("position"), le(id), w.toBuffer());
  const progressionPda = (w: PublicKey) => pda(Buffer.from("progression"), w.toBuffer());

  const oracle = Keypair.generate(), treasuryOwner = Keypair.generate();
  const [alice, bob, carol, dave, erin] = [0, 1, 2, 3, 4].map(() => Keypair.generate());
  const ata = new Map<string, PublicKey>();
  let mint: PublicKey, treasuryAta: PublicKey, T = 0;
  const EARLY = 10, PIVOT_END = 30, END = 36;

  const chainNow = async () => (await conn.getBlockTime(await conn.getSlot("confirmed")))!;
  const waitUntil = async (ts: number) => { while ((await chainNow()) < ts) await sleep(400); };
  async function expectErr(p: Promise<unknown>, codes: string[]) {
    try { await p; } catch (e: any) {
      const got = String(e?.error?.errorCode?.code ?? e);
      assert.ok(codes.some((c) => got.includes(c)), `expected one of ${codes}, got ${got}`);
      return;
    }
    assert.fail(`expected ${codes.join("/")}, but it succeeded`);
  }

  const stake = (w: Keypair, id: number, f: number, amt: bigint) => program.methods.placeStake(new BN(id), f, u(amt)).accountsPartial({
    user: w.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), position: positionPda(id, w.publicKey),
    userAta: ata.get(w.publicKey.toBase58())!, usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
  }).signers([w]).rpc();
  const settle = (id: number, scores: number[], mask: number) => program.methods.settleRound(new BN(id), scores.map((s) => new BN(s)), mask, Array(32).fill(0)).accountsPartial({
    oracle: oracle.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), treasuryAta, usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID,
  }).signers([oracle]).rpc();
  /** claim with optional overrides to attempt forging (someone else's position or progression account) */
  const claim = (w: Keypair, id: number, o: { position?: PublicKey; progression?: PublicKey } = {}) => program.methods.claimPayout(new BN(id)).accountsPartial({
    user: w.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), position: o.position ?? positionPda(id, w.publicKey),
    progression: o.progression ?? progressionPda(w.publicKey), userAta: ata.get(w.publicKey.toBase58())!, usdcMint: mint,
    tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
  }).signers([w]).rpc();
  const refund = (w: Keypair, id: number) => program.methods.claimRefund(new BN(id)).accountsPartial({
    user: w.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), position: positionPda(id, w.publicKey),
    userAta: ata.get(w.publicKey.toBase58())!, usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID,
  }).signers([w]).rpc();

  /** Lookup any wallet's doctrines: derive the PDA from the wallet, read wins and tiers. */
  async function badges(wallet: PublicKey) {
    const p = await program.account.userProgression.fetchNullable(progressionPda(wallet));
    return DOCTRINES.map((d, i) => ({ doctrine: d, wins: p ? p.wins[i] : 0, tier: p ? p.tiers[i] : 0, label: p && p.tiers[i] ? `${d} ${TIER_NAMES[p.tiers[i]]}` : null }));
  }
  async function badgeEvents(sig: string) {
    await conn.confirmTransaction(sig, "confirmed");
    let tx = null;
    for (let i = 0; i < 20 && !tx; i++, await sleep(250)) tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    return [...new anchor.EventParser(pid, program.coder).parseLogs(tx!.meta!.logMessages!)].filter((e) => e.name === "badgeEarned").map((e) => e.data);
  }

  it("setup: mint, wallets, config, 12 rounds on one timeline", async () => {
    for (const kp of [oracle, treasuryOwner, alice, bob, carol, dave, erin]) await conn.confirmTransaction(await conn.requestAirdrop(kp.publicKey, 2 * LAMPORTS_PER_SOL), "confirmed");
    mint = await createMint(conn, admin, admin.publicKey, null, 6);
    treasuryAta = await createAssociatedTokenAccount(conn, admin, mint, treasuryOwner.publicKey);
    for (const kp of [alice, bob, carol, dave, erin]) {
      const a = await createAssociatedTokenAccount(conn, admin, mint, kp.publicKey);
      ata.set(kp.publicKey.toBase58(), a);
      await mintTo(conn, admin, mint, a, admin, 1_000n * USDC);
    }
    await program.methods.initializeConfig(oracle.publicKey, 200, 400, 5000).accountsPartial({ admin: admin.publicKey, config: configPda, usdcMint: mint, treasuryAta, systemProgram: SystemProgram.programId }).rpc();
    T = (await chainNow()) + 3;
    for (let id = 1; id <= 12; id++) {
      await program.methods.createRound(new BN(id), new BN(T), new BN(T + EARLY), new BN(T + PIVOT_END), new BN(T + END), 4).accountsPartial({
        admin: admin.publicKey, config: configPda, round: roundPda(id), vault: vaultPda(id), usdcMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      }).rpc();
    }
  });

  it("stakes: alice backs Vault in rounds 1-7; others set up Fade, tie, dust and refund rounds", async () => {
    await waitUntil(T);
    for (let id = 1; id <= 7; id++) { await stake(alice, id, 0, 10n * USDC); await stake(bob, id, 1, 10n * USDC); }
    await stake(alice, 8, 1, 10n * USDC); await stake(bob, 8, 3, 10n * USDC); // Fade wins
    await stake(carol, 9, 1, 5n * USDC); await stake(carol, 9, 2, 5n * USDC); await stake(dave, 9, 0, 10n * USDC); // Trend/Pack tie
    await stake(erin, 10, 0, 500_000n); await stake(dave, 10, 1, 10n * USDC); // erin wins with 0.5 USDC: below badge minimum
    await stake(alice, 11, 0, 10n * USDC); await stake(bob, 11, 0, 10n * USDC); // single faction -> refund
    await stake(carol, 12, 0, 10n * USDC); await stake(bob, 12, 1, 10n * USDC); // Vault wins; claimed only after forgery attempts
    assert.isBelow(await chainNow(), T + PIVOT_END, "all stakes inside the stake window");
  });

  it("settle all rounds after end", async () => {
    await waitUntil(T + END);
    for (let id = 1; id <= 7; id++) await settle(id, [5, 1, 0, 0], 0b0001);
    await settle(8, [0, 1, 0, 5], 0b1000);
    await settle(9, [0, 3, 3, 0], 0b0110);
    await settle(10, [5, 0, 0, 0], 0b0001);
    await settle(11, [5, 0, 0, 0], 0);
    await settle(12, [5, 1, 0, 0], 0b0001);
  });

  it("award + tiers: Vault Tactician I at 1 win, II at 3, III at 7; BadgeEarned only when a tier is crossed", async () => {
    assert.isNull(await program.account.userProgression.fetchNullable(progressionPda(alice.publicKey)), "no badge before first win");
    const tierAfter: number[] = [];
    for (let id = 1; id <= 7; id++) {
      const ev = await badgeEvents(await claim(alice, id));
      const b = (await badges(alice.publicKey))[0];
      tierAfter.push(b.tier);
      if ([1, 3, 7].includes(id)) {
        assert.equal(ev.length, 1, `event at win ${id}`);
        assert.deepInclude(ev[0], { doctrine: 0, tier: [1, 3, 7].indexOf(id) + 1, wins: id });
        assert.ok(ev[0].user.equals(alice.publicKey));
      } else assert.equal(ev.length, 0, `no event at win ${id}`);
    }
    assert.deepEqual(tierAfter, [1, 1, 2, 2, 2, 2, 3]);
    const all = await badges(alice.publicKey);
    assert.equal(all[0].label, "Vault Tactician Tier III");
    assert.deepEqual(all.slice(1).map((b) => b.tier), [0, 0, 0], "alice lost round 8 on Trend: no Trend Rider");
  });

  it("other doctrines: Fade win gives Contrarian Edge I; a tie credits both winning doctrines", async () => {
    await claim(bob, 8);
    const b = await badges(bob.publicKey);
    assert.equal(b[3].label, "Contrarian Edge Tier I");
    assert.deepEqual(b.slice(0, 3).map((x) => x.wins), [0, 0, 0]);
    const ev = await badgeEvents(await claim(carol, 9));
    assert.deepEqual(ev.map((e: any) => e.doctrine).sort(), [1, 2]);
    const c = await badges(carol.publicKey);
    assert.deepEqual(c.map((x) => x.label), [null, "Trend Rider Tier I", "Pack Scout Tier I", null]);
    const p = await program.account.userProgression.fetch(progressionPda(carol.publicKey));
    assert.equal(p.totalWins, 2);
  });

  it("dust guard: a winning stake under 1 USDC pays out but earns no badge", async () => {
    await claim(erin, 10);
    const e = await badges(erin.publicKey);
    assert.deepEqual(e.map((x) => x.wins), [0, 0, 0, 0]);
    assert.deepEqual(e.map((x) => x.tier), [0, 0, 0, 0]);
  });

  it("refunds never touch progression; losers have no badge account", async () => {
    const before = await program.account.userProgression.fetch(progressionPda(alice.publicKey));
    await refund(alice, 11);
    const after = await program.account.userProgression.fetch(progressionPda(alice.publicKey));
    assert.deepEqual(after.wins, before.wins);
    assert.isNull(await program.account.userProgression.fetchNullable(progressionPda(dave.publicKey)), "dave never won");
    assert.deepEqual((await badges(dave.publicKey)).map((x) => x.tier), [0, 0, 0, 0]);
  });

  it("non-transferable: an unclaimed win cannot be credited to another wallet or claimed by one", async () => {
    // carol has an unclaimed winning position in round 12
    await expectErr(claim(carol, 12, { progression: progressionPda(alice.publicKey) }), ["ConstraintSeeds"]);
    await expectErr(claim(bob, 12, { position: positionPda(12, carol.publicKey) }), ["ConstraintSeeds", "ConstraintHasOne"]);
    await expectErr(claim(bob, 12, { position: positionPda(12, carol.publicKey), progression: progressionPda(carol.publicKey) }), ["ConstraintSeeds", "ConstraintHasOne"]);
    const before = await badges(alice.publicKey);
    await claim(carol, 12); // the honest claim still works afterwards
    const c = await badges(carol.publicKey);
    assert.equal(c[0].label, "Vault Tactician Tier I");
    assert.deepEqual(await badges(alice.publicKey), before, "alice's badges unchanged by the forgery attempt");
  });

  it("non-transferable by design: account owned by the program, address bound to the wallet, no instruction can move it", async () => {
    const info = await conn.getAccountInfo(progressionPda(alice.publicKey));
    assert.ok(info!.owner.equals(pid), "program-owned: token programs cannot transfer it");
    assert.equal(info!.data.length, 57, "8 + user 32 + wins 8 + tiers 4 + total 4 + bump 1");
    const p = await program.account.userProgression.fetch(progressionPda(alice.publicKey));
    assert.ok(p.user.equals(alice.publicKey));
    const writers = (idl as any).instructions.filter((ix: any) => ix.accounts.some((a: any) => a.name === "progression")).map((ix: any) => ix.name);
    assert.deepEqual(writers, ["claim_payout"], "only claim_payout touches progression");
    assert.notOk((idl as any).instructions.some((ix: any) => /transfer|close|set_|assign|update_progression/.test(ix.name)));
  });
});
