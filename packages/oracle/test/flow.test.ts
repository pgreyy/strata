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
  test(`${cadence}s round: draft, create, stake, settle, verify, claim, all through the oracle service`, async () => {
    const draftRec = load(`draft-${cadence}-backdated.json`), settleRec = load(`settled-${cadence}-backdated.json`);
    const s = await setup({ startTime: draftRec.nowSec });
    const store = new RoundStore(mkdtempSync(join(TMP, `c${cadence}-`)));
    const logs: string[] = [];
    const ctx: OracleCtx = { cg: replayCg(draftRec, settleRec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm", log: (x) => logs.push(x) };

    const c = await draftAndCreate(ctx, { cadenceSec: cadence, nowSec: draftRec.nowSec });
    assert.equal(c.created, true);
    const id = c.roundId;
    const r0 = (await s.arena.round(id))!;
    const draft = store.draft(id.toString())!;
    assert.equal(r0.snapshotHash, snapshotHash(draft.snapshot), "fingerprint on-chain");
    assert.equal(r0.startTs, draft.snapshot.startTs);
    assert.equal(r0.endTs - r0.startTs, 24 * cadence);
    assert.equal((await draftAndCreate(ctx, { cadenceSec: cadence, nowSec: draftRec.nowSec })).created, false, "rerun is a no-op");

    // four players, one per squad, plus a 1-USDC sprayer
    const players = [await s.user(), await s.user(), await s.user(), await s.user()];
    for (let f = 0; f < 4; f++) await s.arena.placeStake(players[f].kp, s.mint, id, f, BigInt(10 + f) * USDC);
    const sprayer = await s.user();
    for (let f = 0; f < 4; f++) await s.arena.placeStake(sprayer.kp, s.mint, id, f, USDC);
    assert.equal((await tick(ctx, { cadenceSec: cadence, nowSec: draftRec.nowSec })).action, "waiting");

    s.chain.setTime(settleRec.nowSec);
    const t = await tick(ctx, { cadenceSec: cadence, nowSec: settleRec.nowSec });
    assert.equal(t.action, "settled");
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
    for (const f of winners) {
      const before = players[f].balance();
      await s.arena.claimPayout(players[f].kp, s.mint, id);
      assert.ok(players[f].balance() > before);
      assert.equal((await s.arena.progression(players[f].kp.publicKey))!.wins[f], 1, "single-squad player earns the badge");
    }
    await s.arena.claimPayout(sprayer.kp, s.mint, id);
    assert.equal((await s.arena.progression(sprayer.kp.publicKey))!.totalWins, 0, "sprayer is paid but earns no badge");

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

test("crash recovery: a stored draft that never reached the chain is created on the next tick", async () => {
  const rec = load("draft-300-backdated.json");
  const s = await setup({ startTime: rec.nowSec });
  const store = new RoundStore(mkdtempSync(join(TMP, "crash-")));
  const ctx: OracleCtx = { cg: replayCg(rec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm" };
  const start = Math.floor(rec.nowSec / 300) * 300;
  const id = roundIdFor(start, 300).toString();
  const d = await draftRound(ctx.cg, { roundId: id, cadenceSec: 300, nowSec: rec.nowSec });
  store.saveDraft(id, { snapshot: d.snapshot, snapshotHash: d.snapshotHash });
  const t = await tick(ctx, { cadenceSec: 300, nowSec: rec.nowSec + 60 });
  assert.equal(t.action, "created-stored-draft");
  assert.equal((await s.arena.round(BigInt(id)))!.snapshotHash, d.snapshotHash);
});

test("an on-chain round with a different fingerprint than the stored draft is refused", async () => {
  const rec = load("draft-3600-backdated.json");
  const s = await setup({ startTime: rec.nowSec });
  const store = new RoundStore(mkdtempSync(join(TMP, "mismatch-")));
  const ctx: OracleCtx = { cg: replayCg(rec), arena: s.arena, oracle: s.oracle, store, cluster: "litesvm" };
  const { roundId } = await draftAndCreate(ctx, { cadenceSec: 3600, nowSec: rec.nowSec });
  const f = store.draft(roundId.toString())!;
  store.saveDraft(roundId.toString(), { ...f, snapshot: { ...f.snapshot, sigmaTarget: "0.5" }, snapshotHash: snapshotHash({ ...f.snapshot, sigmaTarget: "0.5" }) });
  await assert.rejects(draftAndCreate(ctx, { cadenceSec: 3600, nowSec: rec.nowSec }), /different snapshot hash/);
});
