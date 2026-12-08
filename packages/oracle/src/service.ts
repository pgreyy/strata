// Oracle round lifecycle: draft -> create on-chain -> (round runs) -> settle from history -> settle on-chain -> verify.
// Every step is idempotent: reruns reuse the stored snapshot and payload and skip transactions already confirmed.
import type { Keypair } from "@solana/web3.js";
import { snapshotHash, verifySettlement } from "@strata/engine";
import { draftRound, settleFromApi, type CoinGeckoClient } from "@strata/data";
import { roundIdFor, type ArenaClient } from "./arena.ts";
import type { RoundStore } from "./store.ts";

export type OracleCtx = { cg: CoinGeckoClient; arena: ArenaClient; oracle: Keypair; store: RoundStore; cluster: string; log?: (s: string) => void };

/** Draft the round starting at the current checkpoint and create it on-chain with its snapshot fingerprint. */
export async function draftAndCreate(ctx: OracleCtx, o: { cadenceSec: number; nowSec: number }) {
  const log = ctx.log ?? (() => {});
  const cfg = await ctx.arena.config();
  if (!cfg) throw new Error("arena config is not initialized");
  const startTs = Math.floor(o.nowSec / o.cadenceSec) * o.cadenceSec;
  const id = roundIdFor(startTs, o.cadenceSec);
  const key = id.toString();
  let draft = ctx.store.draft(key);
  if (!draft) {
    const d = await draftRound(ctx.cg, { roundId: key, cadenceSec: o.cadenceSec, nowSec: o.nowSec });
    if (d.snapshot.startTs !== startTs) throw new Error("draft start differs from the expected checkpoint");
    draft = { snapshot: d.snapshot, snapshotHash: d.snapshotHash, picks: d.picks };
    ctx.store.saveDraft(key, draft);
    log(`drafted round ${key} (${d.calls} API calls), snapshot ${d.snapshotHash}`);
  } else log(`round ${key}: reusing stored draft`);
  if (snapshotHash(draft.snapshot) !== draft.snapshotHash) throw new Error(`stored draft for ${key} does not match its hash`);

  const onChain = await ctx.arena.round(id);
  if (onChain) {
    if (onChain.snapshotHash !== draft.snapshotHash) throw new Error(`round ${key} exists on-chain with a different snapshot hash`);
    log(`round ${key}: already on-chain`);
    return { roundId: id, snapshotHash: draft.snapshotHash, created: false };
  }
  const { signature } = await ctx.arena.createRound(ctx.oracle, cfg.usdcMint, draft.snapshot, draft.snapshotHash);
  ctx.store.saveChain(key, { cluster: ctx.cluster, programId: ctx.arena.programId.toBase58(), createSig: signature });
  log(`round ${key}: created on-chain ${signature}`);
  return { roundId: id, snapshotHash: draft.snapshotHash, created: true, signature };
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
  const { signature, mask } = await ctx.arena.settleRound(ctx.oracle, cfg, settled.payload, settled.hash);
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

/** One service tick for a cadence: settle the current round if it ended, then draft the next if none is open. */
export async function tick(ctx: OracleCtx, o: { cadenceSec: number; nowSec: number }) {
  const latest = ctx.store.ids().map((k) => ({ k, d: ctx.store.draft(k)! })).find((x) => x.d.snapshot.cadenceSec === o.cadenceSec);
  const chainNow = await ctx.arena.chain.now();
  if (latest) {
    const r = await ctx.arena.round(BigInt(latest.k));
    if (r && r.status === "open") {
      if (chainNow < r.endTs || o.nowSec < r.endTs + 60) return { action: "waiting", roundId: latest.k, endsAt: r.endTs };
      const s = await settle(ctx, { roundId: BigInt(latest.k), nowSec: o.nowSec });
      return { action: "settled", roundId: latest.k, ...s };
    }
    // a stored draft that never reached the chain (crash between steps): create it only while the boost window is open
    if (!r && o.nowSec < latest.d.snapshot.startTs + 6 * o.cadenceSec) {
      const c = await draftAndCreate(ctx, { cadenceSec: o.cadenceSec, nowSec: latest.d.snapshot.startTs });
      return { action: "created-stored-draft", roundId: c.roundId.toString() };
    }
  }
  const c = await draftAndCreate(ctx, o);
  return { action: c.created ? "created" : "exists", roundId: c.roundId.toString() };
}
