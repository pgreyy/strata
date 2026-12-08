// Integration: replay real recorded API responses (both cadences) through the production draft and settle code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, verifySettlement, WEIGHT_SCALE } from "@strata/engine";
import { draftRound, settleFromApi, XSTOCK_SYMBOL } from "../src/arena.ts";
import { loadJson, replayClient, FAKE_KEY, type Recording } from "./helpers.ts";

const CASES = [
  { cadence: 3600, draft: "draft-3600-backdated", settle: "settled-3600-backdated", snapshotHash: "a8c37f23a4dd07a9031f32e7f81628d989f57b323f96640edcc0b39f3a6542cb", settlementHash: "345d16fde480888659ebc4a193af0831ff265421177a7c60fec9288ae6c9c520" },
  { cadence: 300, draft: "draft-300-backdated", settle: "settled-300-backdated", snapshotHash: "49544cec95daea0c546f3918f860c4f7205c539e44a88ccd48761b331b2a4705", settlementHash: "9818b4424633b99c8183c08a05716a34ac6a61c12f1428760d34ac335dfd8886" },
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
    assert.ok(d.calls <= 55, `${d.calls} calls`);
  });

  test(`${cs.cadence}s replay: squads obey the Solana, quote, RWA and dedupe rules`, async () => {
    const { d } = await draft(cs);
    const s = d.snapshot;
    assert.deepEqual(s.squads.map((q) => q.archetype), ["VAULT", "TREND", "PACK", "FADE"]);
    assert.equal(s.endTs - s.startTs, 24 * cs.cadence);
    const bases = new Set<string>();
    for (const q of s.squads) {
      assert.equal(q.assets.length, 3, `${q.archetype} filled`);
      assert.ok(q.assets.every((a) => a.lookbackFilled <= (cs.cadence === 300 ? 17 : 6)));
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

test("bridged tokens are refused in every crypto squad (STRK, home chain Ethereum, in the recorded hourly draft)", async () => {
  const { d } = await draft(CASES[0]);
  const bridged = d.rejected.filter((x) => /^bridged token/.test(x.reason));
  assert.ok(bridged.some((x) => /STRK/.test(x.name)), JSON.stringify(bridged));
  const coinCalls = Object.entries(loadJson("fixtures/recorded/draft-3600-backdated.json").responses as Record<string, string>).filter(([u]) => /\/coins\/[^/?]+\?localization/.test(u));
  const chosen = new Set(d.snapshot.squads.slice(1).flatMap((q) => q.assets.map((a) => a.baseTokenAddress)));
  for (const [, body] of coinCalls) {
    const c = JSON.parse(body);
    if (c.platforms?.solana && chosen.has(c.platforms.solana)) assert.equal(c.asset_platform_id, "solana", `${c.id} picked but not Solana-native`);
  }
});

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
