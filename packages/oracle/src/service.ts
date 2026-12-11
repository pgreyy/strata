// Oracle round lifecycle: draft -> create on-chain -> (round runs) -> settle from history -> settle on-chain -> verify.
// Every step is idempotent: reruns reuse the stored snapshot and payload and skip transactions already confirmed.
import type { Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { snapshotHash, verifySettlement } from "@strata/engine";
import { draftRound, settleFromApi, type CoinGeckoClient } from "@strata/data";
import { roundIdFor, type ArenaClient } from "./arena.ts";
import type { RoundStore } from "./store.ts";

/** House entries: one small entry per team from house wallets (sponsor pays), so a lone player always has rivals. */
export type House = { sponsor: Keypair; wallets: Keypair[]; amount: bigint };
export type OracleCtx = { cg: CoinGeckoClient; arena: ArenaClient; oracle: Keypair; store: RoundStore; cluster: string; log?: (s: string) => void; house?: House };

/**
 * Add the house entries to an open round (idempotent: skips teams the house already joined). Only while entries are
 * open; a racing round is never touched. Records the house wallets in the round's house.json for the website.
 */
export async function ensureHouse(ctx: OracleCtx, roundId: bigint) {
  const h = ctx.house;
  if (!h) return 0;
  const r = await ctx.arena.round(roundId);
  const cfg = await ctx.arena.config();
  if (!r || !cfg || r.status !== "open" || (await ctx.arena.chain.now()) >= r.startTs - 30) return 0;
  let added = 0;
  for (let i = 0; i < r.factionCount && i < h.wallets.length; i++) {
    const w = h.wallets[i];
    if (await ctx.arena.position(roundId, w.publicKey)) continue;
    const ata = getAssociatedTokenAddressSync(cfg.stakeMint, w.publicKey);
    await ctx.arena.chain.send([
      createAssociatedTokenAccountIdempotentInstruction(h.sponsor.publicKey, ata, w.publicKey, cfg.stakeMint),
      createMintToInstruction(cfg.stakeMint, ata, h.sponsor.publicKey, h.amount),
      await ctx.arena.joinIx(w.publicKey, h.sponsor.publicKey, cfg.stakeMint, roundId, i, h.amount),
    ], [h.sponsor, w]);
    added++;
  }
  ctx.store.saveHouse(roundId.toString(), { wallets: h.wallets.slice(0, r.factionCount).map((w) => w.publicKey.toBase58()), amount: h.amount.toString() });
  if (added) (ctx.log ?? (() => {}))(`round ${roundId}: ${added} house entries added`);
  return added;
}

/** Next start on the cadence grid at least `leadSec` from now. */
export const alignUp = (t: number, cadenceSec: number) => Math.ceil(t / cadenceSec) * cadenceSec;

/**
 * Draft the round starting at `startTs` (default: the current checkpoint) and create it on-chain with its snapshot
 * fingerprint. Entries open on creation and close at startTs, so startTs must still be ahead of the chain clock.
 */
export async function draftAndCreate(ctx: OracleCtx, o: { cadenceSec: number; nowSec: number; startTs?: number }) {
  const log = ctx.log ?? (() => {});
  const cfg = await ctx.arena.config();
  if (!cfg) throw new Error("arena config is not initialized");
  const startTs = o.startTs ?? alignUp(o.nowSec, o.cadenceSec);
  const id = roundIdFor(startTs, o.cadenceSec);
  const key = id.toString();
  let draft = ctx.store.draft(key);
  if (!draft) {
    const d = await draftRound(ctx.cg, { roundId: key, cadenceSec: o.cadenceSec, nowSec: o.nowSec, startTs });
    if (d.snapshot.startTs !== startTs) throw new Error("draft start differs from the expected start");
    draft = { snapshot: d.snapshot, snapshotHash: d.snapshotHash, picks: d.picks };
    ctx.store.saveDraft(key, draft);
    log(`drafted round ${key} (${d.calls} API calls), snapshot ${d.snapshotHash}`);
  } else log(`round ${key}: reusing stored draft`);
  if (snapshotHash(draft.snapshot) !== draft.snapshotHash) throw new Error(`stored draft for ${key} does not match its hash`);

  const onChain = await ctx.arena.round(id);
  if (onChain) {
    if (onChain.snapshotHash !== draft.snapshotHash) throw new Error(`round ${key} exists on-chain with a different snapshot hash`);
    log(`round ${key}: already on-chain`);
    return { roundId: id, snapshotHash: draft.snapshotHash, created: false, startTs };
  }
  const { signature } = await ctx.arena.createRound(ctx.oracle, cfg.stakeMint, draft.snapshot, draft.snapshotHash);
  ctx.store.saveChain(key, { cluster: ctx.cluster, programId: ctx.arena.programId.toBase58(), createSig: signature });
  log(`round ${key}: created on-chain ${signature}, entries close ${new Date(startTs * 1000).toISOString()}`);
  return { roundId: id, snapshotHash: draft.snapshotHash, created: true, signature, startTs };
}

/** Settle a finished round: score from history (once, then reuse), publish, settle on-chain, verify. */
export async function settle(ctx: OracleCtx, o: { roundId: bigint; nowSec: number }) {
  const log = ctx.log ?? (() => {});
  const key = o.roundId.toString();
  const draft = ctx.store.draft(key);
  if (!draft) throw new Error(`no stored draft for round ${key}`);
  const cfg = await ctx.arena.config();
  const r = await ctx.arena.round(o.roundId);
  if (!cfg || !r) throw new Error(`round ${key} not found on-chain`);
  if (r.snapshotHash !== draft.snapshotHash) throw new Error(`round ${key}: on-chain snapshot hash differs from the stored draft`);
  const chainNow = await ctx.arena.chain.now();
  if (chainNow < r.endTs) throw new Error(`round ${key} ends at ${r.endTs}, chain time is ${chainNow}`);

  let settled = ctx.store.settled(key);
  if (!settled) {
    const s = await settleFromApi(ctx.cg, draft.snapshot, o.nowSec);
    settled = { snapshot: draft.snapshot, payload: s.payload, hash: s.hash };
    ctx.store.saveSettled(key, settled);
    log(`round ${key}: scored, settlement hash ${s.hash}`);
  } else log(`round ${key}: reusing stored settlement payload`);
  const v = verifySettlement(settled.snapshot, settled.payload, settled.hash);
  if (!v.ok) throw new Error(`stored settlement for ${key} fails verification: ${v.problems.join("; ")}`);

  if (r.status !== "open") {
    if (r.settlementHash !== settled.hash) throw new Error(`round ${key} already settled on-chain with a different hash`);
    log(`round ${key}: already settled on-chain`);
    return { hash: settled.hash, mask: r.winningFactionsMask, settledNow: false };
  }
  const { signature, mask } = await ctx.arena.settleRound(ctx.oracle, settled.payload, settled.hash);
  ctx.store.saveChain(key, { ...(ctx.store.chain(key) ?? { cluster: ctx.cluster, programId: ctx.arena.programId.toBase58() }), settleSig: signature, mask });
  log(`round ${key}: settled on-chain ${signature} mask ${mask}`);
  return { hash: settled.hash, mask, settledNow: true, signature };
}

export type VerifyReport = { roundId: string; ok: boolean; checks: { name: string; ok: boolean; detail?: string }[] };

/**
 * Check a round end to end without trusting the oracle: recompute the settlement from the published files and
 * compare both fingerprints, the scores and the winner mask with what the program stored.
 */
export async function verifyRound(arena: ArenaClient, store: RoundStore, roundId: bigint): Promise<VerifyReport> {
  const key = roundId.toString();
  const checks: VerifyReport["checks"] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, ...(detail ? { detail } : {}) });
  const draft = store.draft(key), settled = store.settled(key);
  const r = await arena.round(roundId);
  add("published snapshot exists", !!draft);
  add("round exists on-chain", !!r);
  if (draft && r) add("on-chain snapshot_hash = hash of the published snapshot", r.snapshotHash === snapshotHash(draft.snapshot), r.snapshotHash);
  if (settled) {
    const v = verifySettlement(settled.snapshot, settled.payload, settled.hash);
    add("settlement recomputes from published prices", v.ok, v.problems.join("; ") || v.hash);
    if (draft) add("settlement uses the published snapshot", snapshotHash(settled.snapshot) === snapshotHash(draft.snapshot));
    if (r) {
      add("round settled on-chain", r.status !== "open", r.status);
      if (r.status !== "open") {
        add("on-chain settlement_hash = recomputed hash", r.settlementHash === v.hash, r.settlementHash);
        add("on-chain scores = published scores", r.factionScores.every((s, i) => s.toString() === (settled.payload.scoresScaled[i] ?? "0")));
        const { pickOutcome } = await import("@strata/engine");
        const o = pickOutcome(settled.payload.scoresScaled.slice(0, r.factionCount).map(BigInt), r.factionShares.slice(0, r.factionCount));
        add("on-chain winner mask follows the scores and stakes", r.winningFactionsMask === (o.kind === "winners" ? o.mask : 0), `mask ${r.winningFactionsMask}`);
      }
    }
  } else add("published settlement exists", false);
  return { roundId: key, ok: checks.every((c) => c.ok), checks };
}

/**
 * One service tick for a cadence. Rounds overlap: while one races, the next is open for entries.
 *  1. Settle every stored round that ended (a minute of slack for the last bar).
 *  2. If no round is open for entries, draft and create one: it starts when the racing round ends, or, when nothing
 *     is racing, at the first checkpoint at least `entryWindowSec` from now (the first round's entry window).
 */
export async function tick(ctx: OracleCtx, o: { cadenceSec: number; nowSec: number; entryWindowSec?: number }) {
  const actions: Record<string, unknown>[] = [];
  const chainNow = await ctx.arena.chain.now();
  const mine = ctx.store.ids().map((k) => ({ k, d: ctx.store.draft(k)! })).filter((x) => x.d?.snapshot.cadenceSec === o.cadenceSec);
  const live: { k: string; startTs: number; endTs: number }[] = [];
  for (const { k } of mine) {
    const r = await ctx.arena.round(BigInt(k));
    if (!r) continue;
    live.push({ k, startTs: r.startTs, endTs: r.endTs });
    if (r.status === "open" && chainNow >= r.endTs && o.nowSec >= r.endTs + 60) {
      const s = await settle(ctx, { roundId: BigInt(k), nowSec: o.nowSec });
      actions.push({ action: "settled", roundId: k, hash: s.hash, mask: s.mask });
    }
  }
  const latest = live.sort((a, b) => b.startTs - a.startTs)[0];
  if (latest && latest.startTs > Math.max(o.nowSec, chainNow)) {
    if (await ensureHouse(ctx, BigInt(latest.k))) actions.push({ action: "house", roundId: latest.k });
    if (!actions.length) return { action: "waiting", openRound: latest.k, entriesCloseAt: latest.startTs };
    return { action: "updated", actions };
  }
  const lead = o.entryWindowSec ?? 15 * 60;
  const startTs = latest && latest.endTs > o.nowSec + 60 ? latest.endTs : alignUp(o.nowSec + lead, o.cadenceSec);
  const c = await draftAndCreate(ctx, { cadenceSec: o.cadenceSec, nowSec: o.nowSec, startTs });
  actions.push({ action: c.created ? "created" : "exists", roundId: c.roundId.toString(), startTs });
  if (await ensureHouse(ctx, c.roundId)) actions.push({ action: "house", roundId: c.roundId.toString() });
  return { action: "created", actions };
}
