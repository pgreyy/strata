// Oracle service end to end on LiteSVM, fed by real recorded CoinGecko responses (hourly and 5-minute demo):
// draft -> create on-chain -> stakes -> settle from history -> settle on-chain -> verify -> claims.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { snapshotHash } from "@strata/engine";
import { CoinGeckoClient, draftRound, type FetchLike } from "@strata/data";
import { draftAndCreate, settle, tick, verifyRound, RoundStore, roundIdFor, type OracleCtx } from "../src/index.ts";
import { setup, USDC } from "./svm.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REC = join(HERE, "..", "..", "data", "fixtures", "recorded");
const TMP = join(HERE, "..", ".test-rounds");
mkdirSync(TMP, { recursive: true });
after(() => rmSync(TMP, { recursive: true, force: true }));

const load = (f: string) => JSON.parse(readFileSync(join(REC, f), "utf8"));
function replayCg(...recs: { responses: Record<string, string> }[]) {
  const responses = Object.assign({}, ...recs.map((r) => r.responses));
  const f: FetchLike = async (url) => {
    const body = responses[url];
    return body === undefined ? { status: 404, ok: false, text: async () => "not recorded" } : { status: 200, ok: true, text: async () => body };
  };
  return new CoinGeckoClient({ apiKey: "CG-test-key-not-real-0000000", fetch: f, sleep: async () => {} });
}

for (const cadence of [3600, 300]) {
  test(`${cadence}s round: draft, create, join, settle, verify, collect, all through the oracle service`, async () => {
    const draftRec = load(`draft-${cadence}-backdated.json`), settleRec = load(`settled-${cadence}-backdated.json`);
    const start = Math.floor(draftRec.nowSec / cadence) * cadence; // the recorded draft's lookback ends here
    const s = await setup({ startTime: start - 1 });
    const store = new RoundStore(mkdtempSync(join(TMP, `c${cadence}-`)));
    const ctx: OracleCtx = { cg: replayCg(draftRec, settleRec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm" };

    const c = await draftAndCreate(ctx, { cadenceSec: cadence, nowSec: draftRec.nowSec, startTs: start });
    assert.equal(c.created, true);
    const id = c.roundId;
    const r0 = (await s.arena.round(id))!;
    const draft = store.draft(id.toString())!;
    assert.equal(r0.snapshotHash, snapshotHash(draft.snapshot), "fingerprint on-chain");
    assert.equal(r0.endTs - r0.startTs, 24 * cadence);
    assert.equal((await draftAndCreate(ctx, { cadenceSec: cadence, nowSec: draftRec.nowSec, startTs: start })).created, false, "rerun is a no-op");

    const players = [await s.user(), await s.user(), await s.user(), await s.user()];
    for (let f = 0; f < 4; f++) await s.arena.join(players[f].kp, s.mint, id, f, BigInt(10 + f) * USDC);
    assert.equal((await tick(ctx, { cadenceSec: cadence, nowSec: start - 1 })).action, "waiting");

    s.chain.setTime(settleRec.nowSec);
    const st = await settle(ctx, { roundId: id, nowSec: settleRec.nowSec });
    assert.equal(st.settledNow, true);
    const r = (await s.arena.round(id))!;
    const settled = store.settled(id.toString())!;
    assert.equal(r.status, "settled");
    assert.equal(r.settlementHash, settled.hash);

    const v = await verifyRound(s.arena, store, id);
    assert.equal(v.ok, true, JSON.stringify(v.checks.filter((x) => !x.ok)));
    assert.equal(v.checks.length, 9);

    const again = await settle(ctx, { roundId: id, nowSec: settleRec.nowSec + 999 });
    assert.equal(again.settledNow, false, "settling again sends nothing");
    assert.equal(again.hash, settled.hash, "and reuses the stored payload");

    const winners = [0, 1, 2, 3].filter((f) => r.winningFactionsMask & (1 << f));
    assert.ok(winners.length >= 1);
    for (const f of winners) {
      const before = players[f].balance();
      await s.arena.claimPayout(players[f].kp, s.mint, id);
      assert.ok(players[f].balance() > before);
      assert.equal((await s.arena.progression(players[f].kp.publicKey))!.wins[f], 1);
    }

    // a published file edited after the fact no longer verifies
    const path = join(store.dir, id.toString(), "settled.json");
    const j = JSON.parse(readFileSync(path, "utf8"));
    j.payload.squads[1].assets[0].prices[5] = String(Number(j.payload.squads[1].assets[0].prices[5]) * 1.02);
    writeFileSync(path, JSON.stringify(j));
    const bad = await verifyRound(s.arena, store, id);
    assert.equal(bad.ok, false);
    assert.ok(bad.checks.some((x) => !x.ok && x.name.startsWith("settlement recomputes")));
  });
}

/** Store a copy of a recorded draft moved to another start (stands in for a fresh draft; no API calls needed). */
function storeMovedDraft(store: RoundStore, base: any, startTs: number, cadence: number) {
  const id = roundIdFor(startTs, cadence).toString();
  const snapshot = { ...base.snapshot, roundId: id, startTs, endTs: startTs + 24 * cadence, lookbackEndTs: base.snapshot.startTs };
  store.saveDraft(id, { snapshot, snapshotHash: snapshotHash(snapshot) });
  return id;
}

test("overlapping 2-hour rounds: first round gets its entry window; the next opens while one races; ended rounds settle", async () => {
  const draftRec = load("draft-300-backdated.json"), settleRec = load("settled-300-backdated.json");
  const C = 300, A = Math.floor(draftRec.nowSec / C) * C;
  const s = await setup({ startTime: A - 15 * 60 });
  const store = new RoundStore(mkdtempSync(join(TMP, "overlap-")));
  const ctx: OracleCtx = { cg: replayCg(draftRec, settleRec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm" };
  // round A: drafted from the recording, stored but not yet on-chain (as after a crash between draft and create)
  const base = await draftRound(ctx.cg, { roundId: roundIdFor(A, C).toString(), cadenceSec: C, nowSec: draftRec.nowSec });
  store.saveDraft(roundIdFor(A, C).toString(), { snapshot: base.snapshot, snapshotHash: base.snapshotHash });

  // nothing on-chain: the first round starts at the first checkpoint 15 minutes out, reusing the stored draft
  let t: any = await tick(ctx, { cadenceSec: C, nowSec: A - 15 * 60, entryWindowSec: 15 * 60 });
  assert.equal(t.actions[0].startTs, A);
  assert.equal((await s.arena.round(roundIdFor(A, C)))!.snapshotHash, base.snapshotHash);
  t = await tick(ctx, { cadenceSec: C, nowSec: A - 60 });
  assert.equal(t.action, "waiting");
  const [p1, p2] = [await s.user(), await s.user()];
  await s.arena.join(p1.kp, s.mint, roundIdFor(A, C), 0, 5n * USDC);
  await s.arena.join(p2.kp, s.mint, roundIdFor(A, C), 3, 5n * USDC);

  // A races: the next round B opens at once and starts when A ends
  const B = A + 24 * C;
  const idB = storeMovedDraft(store, base, B, C);
  s.chain.setTime(A + 10);
  t = await tick(ctx, { cadenceSec: C, nowSec: A + 10 });
  assert.deepEqual([t.actions[0].roundId, t.actions[0].startTs], [idB, B]);
  assert.equal((await tick(ctx, { cadenceSec: C, nowSec: A + 20 })).openRound, idB);

  // A ends (B starts racing): A is settled from history and round C opens
  const idC = storeMovedDraft(store, base, B + 24 * C, C);
  s.chain.setTime(settleRec.nowSec);
  t = await tick(ctx, { cadenceSec: C, nowSec: settleRec.nowSec });
  assert.deepEqual(t.actions.map((a: any) => a.action), ["settled", "created"]);
  assert.equal(t.actions[1].roundId, idC);
  assert.equal((await s.arena.round(roundIdFor(A, C)))!.settlementHash, store.settled(roundIdFor(A, C).toString())!.hash);
  assert.equal((await verifyRound(s.arena, store, roundIdFor(A, C))).ok, true);
});

test("an on-chain round with a different fingerprint than the stored draft is refused", async () => {
  const rec = load("draft-3600-backdated.json");
  const start = Math.floor(rec.nowSec / 3600) * 3600;
  const s = await setup({ startTime: start - 1 });
  const store = new RoundStore(mkdtempSync(join(TMP, "mismatch-")));
  const ctx: OracleCtx = { cg: replayCg(rec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm" };
  const { roundId } = await draftAndCreate(ctx, { cadenceSec: 3600, nowSec: rec.nowSec, startTs: start });
  const f = store.draft(roundId.toString())!;
  store.saveDraft(roundId.toString(), { ...f, snapshot: { ...f.snapshot, sigmaTarget: "0.5" }, snapshotHash: snapshotHash({ ...f.snapshot, sigmaTarget: "0.5" }) });
  await assert.rejects(draftAndCreate(ctx, { cadenceSec: 3600, nowSec: rec.nowSec, startTs: start }), /different snapshot hash/);
});
