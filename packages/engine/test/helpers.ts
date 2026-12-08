// Shared test helpers: Spike 01 Analyst fixtures (read in place), a seeded RNG, and replay drafts.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { D, type Dec } from "../src/decimal.ts";
import { fromMarketChart, fromPoolOhlcv, lastT, toGrid, type Series } from "../src/series.ts";
import { engineConfig, HOURLY, type EngineConfig } from "../src/config.ts";
import { type AssetRef, type DraftSquad, type SettleAssetData, ARCHETYPES } from "../src/round.ts";
import type { MarketKind } from "../src/guards.ts";
import type { Archetype } from "../src/score.ts";

export const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "spikes", "01-coingecko-data", "fixtures", "analyst");
/** The Analyst run started 2026-12-06T02:30:21Z; "now" for the fixtures. */
export const RUN_NOW_SEC = Date.parse("2026-12-06T02:30:21Z") / 1000;
export const load = (name: string) => JSON.parse(readFileSync(join(FIX, `${name}.json`), "utf8"));

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gaussian(rand: () => number) {
  const u = Math.max(rand(), 1e-12), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Reserve values below are illustrative test inputs, not live data.
type Pick = { id: string; symbol: string; kind: MarketKind; src: "coin" | "pool"; file: string; reserve?: string };
const pool = (symbol: string, addr: string, reserve: string): Pick => ({ id: `pool:solana:${addr}`, symbol, kind: "crypto", src: "pool", file: `sol_ohlcv_${addr}`, reserve });
const coin = (symbol: string, cg: string, kind: MarketKind): Pick => ({ id: `coin:${cg}`, symbol, kind, src: "coin", file: `rwa_chart_${cg}` });

export const PICKS: Record<Archetype, Pick[]> = {
  VAULT: [coin("NVDAx", "nvidia-coinbase-tokenized-stock", "us_equity"), coin("SPYx", "spdr-s-p-500-etf-trust-robinhood-tokenized-stock", "us_equity"), coin("PAXG", "pax-gold", "commodity")],
  TREND: [pool("ZEC/SOL", "2TAgfogn8JRwwTnsGKUa6WUT5Xdv1iMEzfEDMor68X9C", "2400000"), pool("TRUMP/USDC", "3C5YE97HADPDxZehYq9Cis8AXr9aNyrUsczKzE1nDbW9", "9000000"), pool("Fartcoin/SOL", "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw", "5100000")],
  PACK: [pool("CLAUDIA/SOL", "Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr", "310000"), pool("mihao/SOL", "Ho1aSG6WGH1FfXdEHrK2f4Ggt1Hoxo9s5jcLMDqeyeBz", "260000"), pool("STONK/SOL", "zxTpi4BtaWX3mgdAPoezkMD1hxx8CdeCfrqXMWvSCLX", "450000")],
  FADE: [pool("ZEREBRO/SOL", "3sjNoCnkkhWPVXYGDtem8rCciHSGc9jSFZuUAzKbvRVp", "700000"), pool("ACT/SOL", "B4PHSkL6CeZbxVqm1aUPQuVpc5ERFcaZj7u9dhtphmVX", "1200000"), pool("TROLL/SOL", "4w2cysotX6czaUGmmWg13hDpY4QEMG2CzeKYEQyK9Ama", "800000")],
};

export function loadSeries(p: Pick): Series {
  return p.src === "coin" ? fromMarketChart(load(p.file), RUN_NOW_SEC * 1000, HOURLY) : fromPoolOhlcv(load(p.file), RUN_NOW_SEC, HOURLY);
}

export function refOf(p: Pick): AssetRef {
  return {
    id: p.id, symbol: p.symbol, name: p.symbol, source: p.src, kind: p.kind,
    ...(p.src === "coin" ? { coinId: p.id.slice(5) } : { poolAddress: p.id.split(":")[2] }),
    reserveUsdAtDraft: p.reserve ?? null,
  };
}

/**
 * Real-fixture replay: the fixtures hold 168 hourly points, so the replay uses a 120-checkpoint lookback and the final
 * 24 hours as the round. Returns the config it used plus draft inputs and settlement data (reserves unchanged).
 */
export function replayRound(): { c: EngineConfig; startTs: number; draft: DraftSquad[]; settle: Map<string, SettleAssetData> } {
  const c = { ...engineConfig(HOURLY), lookbackCheckpoints: 120 };
  const all = ARCHETYPES.flatMap((a) => PICKS[a].map((p) => ({ a, p, s: loadSeries(p) })));
  const endTs = Math.min(...all.map((x) => lastT(x.s)));
  const startTs = endTs - c.roundCheckpoints * c.cadenceSec;
  const draft: DraftSquad[] = ARCHETYPES.map((archetype) => ({
    archetype,
    assets: all.filter((x) => x.a === archetype).map((x) => ({ ref: refOf(x.p), lookback: toGrid(x.s, startTs, c.lookbackCheckpoints + 1, c.cadenceSec) })),
  }));
  const settle = new Map<string, SettleAssetData>(all.map((x) => [x.p.id, { round: toGrid(x.s, endTs, c.roundCheckpoints + 1, c.cadenceSec), reserveUsdAtSettle: x.p.reserve ?? null }]));
  return { c, startTs, draft, settle };
}

/**
 * Deterministic synthetic price path: n+1 prices, uniform steps in +/- sigma*sqrt(3) (std dev = sigma). Uses only
 * exact IEEE ops and decimal math (no Math.exp / Math.cos), so golden hashes match on every machine.
 */
export function walk(seed: number, n: number, sigma: number, p0 = 1): Dec[] {
  const rand = mulberry32(seed);
  const out = [D(p0)];
  for (let i = 0; i < n; i++) out.push(out[i].mul(D(1).add(D(((rand() * 2 - 1) * sigma * 1.7320508075688772).toFixed(12)))).toDecimalPlaces(18));
  return out;
}
