// Integration: replay real recorded API responses (both cadences) through the production draft and settle code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, verifySettlement, WEIGHT_SCALE } from "@strata/engine";
import { draftRound, settleFromApi, XSTOCK_SYMBOL } from "../src/arena.ts";
import { loadJson, replayClient, FAKE_KEY, type Recording } from "./helpers.ts";

const CASES = [
  { cadence: 3600, draft: "draft-3600-backdated", settle: "settled-3600-backdated", snapshotHash: "4a73db0e6c6191924a48c6d4112ea408748a03e76cac1f277d62d0e4cc4654d1", settlementHash: "a53d3f5e231607b0cda09ffd3990c2a9f81f20b34b180d680ce681bb5c52547e" },
  { cadence: 300, draft: "draft-300-backdated", settle: "settled-300-backdated", snapshotHash: "2a8ab8146949fa72eb0b2920914a02fb1b3602b4232c2fde0fedf5e395e829d4", settlementHash: "8e72958a8808a52b512cdd597874cc22600f75865101848e2a542507b7f7813c" },
];
const rec = (name: string): Recording => loadJson(`fixtures/recorded/${name}.json`);

async function draft(cs: (typeof CASES)[number]) {
  const r = rec(cs.draft);
  const { cg, fetch } = replayClient(r);
  const d = await draftRound(cg, { roundId: `smoke-${cs.cadence}-${r.nowSec}`, cadenceSec: cs.cadence, nowSec: r.nowSec });
  return { d, fetch };
}

for (const cs of CASES) {
  test(`${cs.cadence}s replay: draft reproduces the live snapshot hash exactly`, async () => {
    const { d, fetch } = await draft(cs);
    assert.equal(d.snapshotHash, cs.snapshotHash);
    assert.ok(fetch.headers.every((h) => h["x-cg-pro-api-key"] === FAKE_KEY));
    assert.ok(d.calls <= 45, `${d.calls} calls`);
  });

  test(`${cs.cadence}s replay: squads obey the Solana, quote, RWA and dedupe rules`, async () => {
    const { d } = await draft(cs);
    const s = d.snapshot;
    assert.deepEqual(s.squads.map((q) => q.archetype), ["VAULT", "TREND", "PACK", "FADE"]);
    assert.equal(s.endTs - s.startTs, 24 * cs.cadence);
    const bases = new Set<string>();
    for (const q of s.squads) {
      assert.ok(q.assets.length >= 1 && q.assets.length <= 3, q.archetype);
      assert.equal(q.assets.reduce((a, x) => a + BigInt(x.weight), 0n), WEIGHT_SCALE);
      for (const a of q.assets) {
        assert.ok(a.baseTokenAddress && !bases.has(a.baseTokenAddress), `${a.symbol} base token used once`);
        bases.add(a.baseTokenAddress);
        assert.ok(a.lookbackFilled <= 6);
        if (q.archetype === "VAULT") { assert.equal(a.source, "coin"); assert.notEqual(a.kind, "crypto"); assert.equal(a.reserveUsdAtDraft, null); }
        else {
          assert.equal(a.source, "pool"); assert.equal(a.kind, "crypto");
          assert.ok(Number(a.reserveUsdAtDraft) >= 150_000, `${a.symbol} reserve`);
          assert.ok(!XSTOCK_SYMBOL.test(a.symbol.split("/")[0]), `${a.symbol} is not a tokenized stock`);
          assert.match(a.symbol, /\/(SOL|USDC|USDT)$/);
        }
      }
    }
    const fade = s.squads[3].assets.map((a) => d.picks[a.id].why);
    assert.ok(fade.every((w) => /^24h gain/.test(w) && parseFloat(w.slice(9)) >= 5), fade.join(", "));
  });

  test(`${cs.cadence}s replay: settlement reproduces the live hash and verifies offline`, async () => {
    const { d } = await draft(cs);
    const { cg } = replayClient(rec(cs.settle));
    const r = await settleFromApi(cg, d.snapshot, rec(cs.settle).nowSec);
    assert.equal(r.hash, cs.settlementHash);
    assert.equal(verifySettlement(JSON.parse(canonicalJson(d.snapshot)), JSON.parse(JSON.stringify(r.payload)), r.hash).ok, true);
  });
}

test("liquidity rug at settlement: a pool whose reserve fell 60% is frozen and the hash changes", async () => {
  const cs = CASES[0];
  const { d } = await draft(cs);
  const victim = d.snapshot.squads[2].assets[0];
  const { cg } = replayClient(rec(cs.settle), (url, body) => {
    if (!url.includes("/pools/multi/")) return body;
    const j = JSON.parse(body);
    for (const p of j.data) if (p.attributes.address === victim.poolAddress) p.attributes.reserve_in_usd = String(Number(victim.reserveUsdAtDraft) * 0.4);
    return JSON.stringify(j);
  });
  const r = await settleFromApi(cg, d.snapshot, rec(cs.settle).nowSec);
  const a = r.payload.squads[2].assets.find((x) => x.id === victim.id)!;
  assert.deepEqual([a.liquidity.reason, a.frozenAll, a.frozenIntervals], ["reserve_drop", true, 24]);
  assert.notEqual(r.hash, cs.settlementHash);
  assert.equal(verifySettlement(d.snapshot, r.payload, r.hash).ok, true, "a frozen round still verifies offline");
});

test("two missing settlement bars leave one gap-filled checkpoint, carried forward, never invented", async () => {
  const cs = CASES[0];
  const { d } = await draft(cs);
  const victim = d.snapshot.squads[1].assets[0];
  const dropOpen = d.snapshot.startTs + 10 * cs.cadence;
  const { cg } = replayClient(rec(cs.settle), (url, body) => {
    if (!url.includes(`/pools/${victim.poolAddress}/ohlcv`)) return body;
    const j = JSON.parse(body);
    j.data.attributes.ohlcv_list = j.data.attributes.ohlcv_list.filter((row: number[]) => row[0] !== dropOpen && row[0] !== dropOpen + cs.cadence);
    return JSON.stringify(j);
  });
  const r = await settleFromApi(cg, d.snapshot, rec(cs.settle).nowSec);
  const a = r.payload.squads[1].assets.find((x) => x.id === victim.id)!;
  assert.deepEqual(a.filled.map((f, k) => (f ? k : -1)).filter((k) => k >= 0), [11]);
  assert.equal(a.prices[11], a.prices[10], "carried forward");
  assert.equal(a.frozenIntervals, 2);
});

test("settlement before the round ends is refused", async () => {
  const { d } = await draft(CASES[1]);
  const { cg } = replayClient(rec(CASES[1].settle));
  await assert.rejects(settleFromApi(cg, d.snapshot, d.snapshot.endTs + 10), /has not ended/);
});
