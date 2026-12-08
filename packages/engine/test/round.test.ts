import { test } from "node:test";
import assert from "node:assert/strict";
import { D } from "../src/decimal.ts";
import { engineConfig, DEMO_5M, HOURLY, type EngineConfig } from "../src/config.ts";
import { canonicalJson, hashBytes, sha256Hex } from "../src/canonical.ts";
import { ARCHETYPES, buildSnapshot, DraftRejection, scoreRound, snapshotHash, type DraftSquad, type SettleAssetData } from "../src/round.ts";
import { pickOutcome } from "../src/score.ts";
import type { Grid } from "../src/series.ts";
import { replayRound, walk } from "./helpers.ts";

const T0 = 1_800_000_000 - (1_800_000_000 % HOURLY);
const grid = (start: number, price: ReturnType<typeof walk>, cadence: number, filledAt: number[] = []): Grid => ({
  t: price.map((_, k) => start + k * cadence), price, filled: price.map((_, k) => filledAt.includes(k)), nFilled: filledAt.length,
});

/** Synthetic 4-squad round, two crypto pools per squad, fixed seeds. */
function synthetic(c: EngineConfig, opts: { settleReserve?: (id: string) => string | null; filledAt?: (id: string) => number[] } = {}) {
  const startTs = T0;
  const sig = Math.sqrt(c.cadenceSec / HOURLY);
  const draft: DraftSquad[] = [];
  const settle = new Map<string, SettleAssetData>();
  ARCHETYPES.forEach((archetype, i) => {
    const assets = [0, 1].map((j) => {
      const id = `pool:solana:SYN${i}${j}`;
      const seed = 100 * i + j + 1;
      const path = walk(seed, c.lookbackCheckpoints + c.roundCheckpoints, [0.003, 0.015, 0.03, 0.015][i] * (j + 1) * sig);
      const look = path.slice(0, c.lookbackCheckpoints + 1);
      const round = path.slice(c.lookbackCheckpoints);
      settle.set(id, { round: grid(startTs, round, c.cadenceSec, opts.filledAt?.(id) ?? []), reserveUsdAtSettle: opts.settleReserve ? opts.settleReserve(id) : "1000000" });
      return { ref: { id, symbol: `S${i}${j}`, name: `Synthetic ${i}${j}`, source: "pool" as const, kind: "crypto" as const, poolAddress: `SYN${i}${j}`, reserveUsdAtDraft: "1000000" }, lookback: grid(startTs - c.lookbackCheckpoints * c.cadenceSec, look, c.cadenceSec) };
    });
    draft.push({ archetype, assets });
  });
  return { startTs, draft, settle };
}

test("canonical JSON: key order, bigint and Decimal independent; hash bytes are 32", () => {
  assert.equal(canonicalJson({ b: 1n, a: [D("1.50"), { d: null, c: true }], z: undefined }), '{"a":["1.5",{"c":true,"d":null}],"b":"1"}');
  assert.equal(canonicalJson({ x: 1, y: 2 }), canonicalJson({ y: 2, x: 1 }));
  assert.throws(() => canonicalJson({ x: NaN }), /non-finite/);
  assert.equal(hashBytes(sha256Hex("strata")).length, 32);
  assert.throws(() => hashBytes("abc"), /sha256/);
});

test("real replay: snapshot freezes weights and kappas, round scores, VAULT basis guard active", () => {
  const { c, startTs, draft, settle } = replayRound();
  const snap = buildSnapshot("7", startTs, draft, c);
  assert.equal(snap.endTs - snap.startTs, 24 * HOURLY);
  assert.equal(snap.squads.length, 4);
  const { payload, hash, scoresScaled } = scoreRound(snap, settle, c);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(payload.snapshotHash, snapshotHash(snap));
  assert.equal(payload.checkpoints.length, 25);
  assert.equal(scoresScaled.length, 4);
  const vault = payload.squads[0];
  assert.ok(vault.assets.some((a) => a.basisClamped > 0), "weekend round: basis guard on a tokenized stock");
  assert.ok(payload.squads.flatMap((s) => s.assets).every((a) => a.liquidity.ok), "reserves unchanged");
  const o = pickOutcome(scoresScaled, [1n, 1n, 1n, 1n]);
  assert.equal(o.kind, "winners");
});

test("determinism: same inputs give the same snapshot hash and settlement hash, any map order", () => {
  const a = replayRound(), b = replayRound();
  const sa = buildSnapshot("7", a.startTs, a.draft, a.c), sb = buildSnapshot("7", b.startTs, b.draft, b.c);
  assert.equal(snapshotHash(sa), snapshotHash(sb));
  const reversed = new Map([...b.settle].reverse());
  assert.equal(scoreRound(sa, a.settle, a.c).hash, scoreRound(sb, reversed, b.c).hash);
});

test("golden hashes: synthetic hourly round is stable across runs and machines", () => {
  const c = engineConfig(HOURLY);
  const s = synthetic(c);
  const snap = buildSnapshot("1", s.startTs, s.draft, c);
  const r = scoreRound(snap, s.settle, c);
  assert.equal(snapshotHash(snap), "3d897b5ef0ccb57a5c896421fa688a95793c6f94375591f68553924071a8d836");
  assert.equal(r.hash, "21a3c35dc910302e3ee4ec1815c5a82cb258c883609d0b7e2f7843c256ef237e");
});

test("demo cadence: 24 five-minute checkpoints, two hours end to end, sigma-scaled config", () => {
  const c = engineConfig(DEMO_5M);
  const s = synthetic(c);
  const snap = buildSnapshot("2", s.startTs, s.draft, c);
  assert.equal(snap.endTs - snap.startTs, 24 * DEMO_5M);
  assert.equal(snap.config.cadenceSec, DEMO_5M);
  const r = scoreRound(snap, s.settle, c);
  assert.equal(r.payload.checkpoints.at(-1), s.startTs + 7200);
  assert.ok(snap.squads.every((q) => D(q.kappa).gte(c.kappaMin) && D(q.kappa).lte(c.kappaMax)));
  assert.throws(() => scoreRound(snap, s.settle, engineConfig(HOURLY)), /cadence/);
  assert.throws(() => scoreRound(snap, s.settle, { ...c, lambdaDd: D("0.6") }), /config differs/);
});

test("liquidity freeze: a pool whose reserve fell >35% contributes 0 for the whole round", () => {
  const c = engineConfig(HOURLY);
  const base = synthetic(c);
  const drained = synthetic(c, { settleReserve: (id) => (id === "pool:solana:SYN20" ? "600000" : id === "pool:solana:SYN21" ? null : "1000000") });
  const snap = buildSnapshot("3", base.startTs, base.draft, c);
  const r = scoreRound(snap, drained.settle, c);
  const pack = r.payload.squads[2];
  assert.deepEqual(pack.assets.map((a) => [a.liquidity.reason, a.frozenAll, a.frozenIntervals]), [["reserve_drop", true, 24], ["missing_reserve", true, 24]]);
  assert.ok(D(pack.twapReturn).isZero() && D(pack.mdd).isZero(), "fully frozen squad is flat");
  assert.notEqual(r.hash, scoreRound(snap, base.settle, c).hash);
});

test("gap freeze: gap-filled checkpoints in the round freeze only adjacent intervals", () => {
  const c = engineConfig(HOURLY);
  const s = synthetic(c, { filledAt: (id) => (id === "pool:solana:SYN10" ? [5, 6] : []) });
  const r = scoreRound(buildSnapshot("4", s.startTs, s.draft, c), s.settle, c);
  const a = r.payload.squads[1].assets[0];
  assert.equal(a.frozenIntervals, 3, "intervals 4-5, 5-6, 6-7");
  assert.equal(r.payload.squads[1].assets[1].frozenIntervals, 0);
});

test("draft rejections: misaligned start, wrong order, duplicate asset, short or gappy lookback", () => {
  const c = engineConfig(HOURLY);
  const s = synthetic(c);
  assert.throws(() => buildSnapshot("x", s.startTs + 1, s.draft, c), DraftRejection);
  assert.throws(() => buildSnapshot("x", s.startTs, [s.draft[1], s.draft[0]], c), /must be VAULT/);
  assert.throws(() => buildSnapshot("x", s.startTs, [s.draft[0]], c), /2-4 squads/);
  const dup = [s.draft[0], { ...s.draft[1], assets: [s.draft[0].assets[0]] }];
  assert.throws(() => buildSnapshot("x", s.startTs, dup, c), /two squads/);
  const short = [{ ...s.draft[0], assets: [{ ...s.draft[0].assets[0], lookback: { ...s.draft[0].assets[0].lookback, t: s.draft[0].assets[0].lookback.t.slice(1) } }] }, s.draft[1]];
  assert.throws(() => buildSnapshot("x", s.startTs, short, c), /lookback grid/);
  const gappy = [{ ...s.draft[0], assets: [{ ...s.draft[0].assets[0], lookback: { ...s.draft[0].assets[0].lookback, nFilled: 7 } }] }, s.draft[1]];
  assert.throws(() => buildSnapshot("x", s.startTs, gappy, c), /gap-filled/);
  assert.ok(buildSnapshot("x", s.startTs, s.draft.slice(0, 3), c).squads.length === 3, "3-squad round without FADE");
});

test("settlement refuses missing or misaligned asset data", () => {
  const c = engineConfig(HOURLY);
  const s = synthetic(c);
  const snap = buildSnapshot("5", s.startTs, s.draft, c);
  const missing = new Map(s.settle); missing.delete("pool:solana:SYN00");
  assert.throws(() => scoreRound(snap, missing, c), /missing settlement data/);
  const shifted = new Map(s.settle);
  const g = s.settle.get("pool:solana:SYN00")!;
  shifted.set("pool:solana:SYN00", { ...g, round: { ...g.round, t: g.round.t.map((t) => t + HOURLY) } });
  assert.throws(() => scoreRound(snap, shifted, c), /does not match checkpoints/);
});

test("offline verification: snapshot + payload alone reproduce the hash; any tampering is caught", async () => {
  const { verifySettlement } = await import("../src/round.ts");
  const c = engineConfig(DEMO_5M);
  const s = synthetic(c, { settleReserve: (id) => (id === "pool:solana:SYN30" ? "500000" : "1000000") });
  const snap = buildSnapshot("6", s.startTs, s.draft, c);
  const { payload, hash } = scoreRound(snap, s.settle, c);
  const roundTrip = JSON.parse(JSON.stringify(payload));
  assert.deepEqual(verifySettlement(JSON.parse(JSON.stringify(snap)), roundTrip, hash), { ok: true, hash, problems: [] });
  const tampered = JSON.parse(JSON.stringify(payload));
  tampered.squads[1].assets[0].prices[12] = String(D(tampered.squads[1].assets[0].prices[12]).mul("1.01"));
  assert.equal(verifySettlement(snap, tampered, hash).ok, false, "edited price");
  const score = JSON.parse(JSON.stringify(payload)); score.scoresScaled[0] = "1";
  assert.equal(verifySettlement(snap, score).ok, false, "edited score");
  const snap2 = { ...snap, squads: snap.squads.map((q, i) => (i === 0 ? { ...q, kappa: q.kappa === "3.5" ? "3" : "3.5" } : q)) };
  assert.ok(verifySettlement(snap2, payload).problems.includes("payload.snapshotHash does not match the snapshot"));
  assert.equal(verifySettlement(snap, payload, "0".repeat(64)).ok, false, "wrong published hash");
});
