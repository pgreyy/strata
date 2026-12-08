// Draft a round (screen, pick squads, freeze the snapshot) and settle it (rebuild prices from history, check
// liquidity, score, hash). No hourly worker: the API is read at draft time and once at settlement.
import {
  ARCHETYPES, buildSnapshot, configFromRecord, engineConfig, fromMarketChart, fromPoolOhlcv, scoreRound, snapshotHash, toGrid,
  type Archetype, type AssetRef, type DraftSquad, type EngineConfig, type Grid, type MarketKind, type RoundSnapshot, type SettleAssetData, type Series,
} from "@strata/engine";
import type { CoinGeckoClient } from "./client.ts";
import { api, RWA_CATEGORIES, type RwaCategory } from "./endpoints.ts";
import type { PoolRecord, RwaMarket, TokenSafety } from "./parse.ts";
import { screenConfig, screenPools, tokenScreen, type Rejection, type ScreenConfig } from "./screen.ts";

export type PickConfig = {
  perSquad: number;
  squads: 3 | 4;
  /** FADE: minimum 24h gain (percent) to count as crowd hype */
  fadeMinChange24h: number;
  /** TREND: mid-cap FDV band (USD) and momentum window in checkpoints */
  trendFdv: [number, number];
  trendMomentumCheckpoints: number;
  trendCandidates: number;
  /** PACK: small-cap FDV band (USD) */
  packFdv: [number, number];
  vaultMinVolumeUsd: number;
  /** private-company tokens have no exchange hours behind them; the basis guard cannot anchor them */
  vaultExcludePatterns: RegExp[];
  /** squads that refuse tokens bridged in from another chain (home platform not Solana) */
  excludeBridged: Archetype[];
};

export const DEFAULT_PICKS: PickConfig = {
  perSquad: 3,
  squads: 4,
  fadeMinChange24h: 5,
  trendFdv: [50e6, 5e9],
  trendMomentumCheckpoints: 72,
  trendCandidates: 14,
  packFdv: [2e6, 50e6],
  vaultMinVolumeUsd: 250_000,
  vaultExcludePatterns: [/spacex/i, /anthropic/i, /openai/i, /pre-?ipo/i, /xai\b/i, /stripe/i],
  excludeBridged: ["TREND", "PACK", "FADE"],
};

/** xStocks naming convention (TSLAx, SPYx, NVDAx): tokenized equities even when outside the top-50 RWA lists. */
export const XSTOCK_SYMBOL = /^[A-Z]{1,6}x$/;

const KIND: Record<RwaCategory, MarketKind> = { "tokenized-stock": "us_equity", "tokenized-exchange-traded-funds-etfs": "us_equity", "tokenized-gold": "commodity" };

export type DraftResult = {
  snapshot: RoundSnapshot;
  snapshotHash: string;
  picks: Record<string, { archetype: Archetype; why: string }>;
  rejected: Rejection[];
  calls: number;
};

/** Squad history: pool OHLCV or coin range, on a lookback grid ending at startTs. */
async function poolLookback(cg: CoinGeckoClient, address: string, startTs: number, nowSec: number, c: EngineConfig): Promise<{ s: Series; g: Grid }> {
  const s = fromPoolOhlcv(await api.poolOhlcv(cg, address, c.cadenceSec, 200), nowSec, c.cadenceSec);
  return { s, g: toGrid(s, startTs, c.lookbackCheckpoints + 1, c.cadenceSec) };
}
async function coinLookback(cg: CoinGeckoClient, coinId: string, startTs: number, nowSec: number, c: EngineConfig): Promise<Grid> {
  const from = startTs - (c.lookbackCheckpoints + 3) * c.cadenceSec;
  const s = fromMarketChart(await api.coinRange(cg, coinId, from, nowSec), nowSec * 1000, c.cadenceSec);
  return toGrid(s, startTs, c.lookbackCheckpoints + 1, c.cadenceSec);
}

const poolRef = (p: PoolRecord, kind: MarketKind = "crypto"): AssetRef => ({
  id: `pool:solana:${p.address}`, symbol: `${p.baseToken.symbol ?? "?"}/${p.quoteToken.symbol ?? "?"}`, name: p.name, source: "pool", kind,
  poolAddress: p.address, baseTokenAddress: p.baseToken.address, reserveUsdAtDraft: p.reserveUsd === null ? null : String(p.reserveUsd),
});

export async function draftRound(cg: CoinGeckoClient, o: { roundId: string; cadenceSec: number; nowSec: number; startTs?: number; picks?: Partial<PickConfig>; screen?: Partial<ScreenConfig> }): Promise<DraftResult> {
  const c = engineConfig(o.cadenceSec);
  const pc = { ...DEFAULT_PICKS, ...o.picks };
  const sc = { ...screenConfig(c.cadenceSec, c.lookbackCheckpoints, c.roundCheckpoints), ...o.screen };
  // the lookback ends at the latest checkpoint; the round may start later (drafted while the previous round races)
  const lookbackEnd = Math.floor(o.nowSec / c.cadenceSec) * c.cadenceSec;
  const callsBefore = cg.calls;
  const rejected: Rejection[] = [];
  const picks: DraftResult["picks"] = {};
  const usedBase = new Set<string>();
  const safety = new Map<string, TokenSafety>();

  // RWA universe first: its Solana mints are VAULT-only and must never enter a crypto squad.
  const mints = await api.solanaMints(cg);
  const rwa = new Map<RwaCategory, RwaMarket[]>();
  for (const cat of RWA_CATEGORIES) rwa.set(cat, await api.rwaMarkets(cg, cat));
  const rwaMints = new Set([...rwa.values()].flat().map((m) => mints.get(m.id)).filter((x): x is string => !!x));
  const isRwa = (p: PoolRecord) => rwaMints.has(p.baseToken.address) || XSTOCK_SYMBOL.test(p.baseToken.symbol ?? "");
  const notRwa = (list: { passed: PoolRecord[]; rejected: Rejection[] }) => {
    for (const p of list.passed) if (isRwa(p)) list.rejected.push({ address: p.address, name: p.name, reason: "tokenized RWA (VAULT only)" });
    list.passed = list.passed.filter((p) => !isRwa(p));
    return list;
  };

  const mq = { minReserveUsd: sc.minReserveUsd, minVolume24hUsd: sc.minVolume24hUsd, minAgeHours: Math.ceil(sc.minAgeSec / 3600), minTx24h: sc.minTx24h };
  const gainers = notRwa(screenPools([...(await api.megafilter(cg, { ...mq, sort: "h24_price_change_percentage_desc", page: 1 })), ...(await api.megafilter(cg, { ...mq, sort: "h24_price_change_percentage_desc", page: 2 }))], sc, o.nowSec));
  // TREND and PACK each read their own FDV band server-side (a shared top-volume list holds too few small caps).
  const trendList = notRwa(screenPools([
    ...(await api.megafilter(cg, { ...mq, sort: "h24_volume_usd_desc", fdvUsd: pc.trendFdv, page: 1 })),
    ...(await api.megafilter(cg, { ...mq, sort: "h24_volume_usd_desc", fdvUsd: pc.trendFdv, page: 2 })),
  ], sc, o.nowSec));
  const packList = notRwa(screenPools([
    ...(await api.megafilter(cg, { ...mq, sort: "h24_tx_count_desc", fdvUsd: pc.packFdv, page: 1 })),
    ...(await api.megafilter(cg, { ...mq, sort: "h24_tx_count_desc", fdvUsd: pc.packFdv, page: 2 })),
  ], sc, o.nowSec));
  rejected.push(...gainers.rejected, ...trendList.rejected, ...packList.rejected);

  /** Accept a pool if its base token is unused, its token passes safety and its history fills the lookback grid. */
  async function accept(p: PoolRecord, archetype: Archetype, why: string, pre?: Grid): Promise<{ ref: AssetRef; lookback: Grid } | null> {
    if (usedBase.has(p.baseToken.address)) return null;
    let t = safety.get(p.baseToken.address);
    if (!t) { t = await api.tokenInfo(cg, p.baseToken.address); safety.set(p.baseToken.address, t); }
    const bad = tokenScreen(t, sc);
    if (bad) { rejected.push({ address: p.address, name: p.name, reason: bad }); return null; }
    if (pc.excludeBridged.includes(archetype) && t.coingeckoCoinId) {
      const home = await api.coinHomePlatform(cg, t.coingeckoCoinId);
      if (home !== "solana") { rejected.push({ address: p.address, name: p.name, reason: `bridged token (home chain ${home ?? "own L1"})` }); return null; }
    }
    let g = pre;
    if (!g) {
      try { g = (await poolLookback(cg, p.address, lookbackEnd, o.nowSec, c)).g; }
      catch (e: any) { rejected.push({ address: p.address, name: p.name, reason: `history: ${e.message}` }); return null; }
    }
    if (g.nFilled > c.maxFilledLookback) { rejected.push({ address: p.address, name: p.name, reason: `history: ${g.nFilled} missing checkpoints` }); return null; }
    usedBase.add(p.baseToken.address);
    picks[`pool:solana:${p.address}`] = { archetype, why };
    return { ref: poolRef(p), lookback: g };
  }
  async function fill(archetype: Archetype, ordered: { p: PoolRecord; why: string; g?: Grid }[]) {
    const out: { ref: AssetRef; lookback: Grid }[] = [];
    for (const x of ordered) {
      if (out.length >= pc.perSquad) break;
      const a = await accept(x.p, archetype, x.why, x.g);
      if (a) out.push(a);
    }
    return out;
  }

  // FADE first: the crowd's biggest 24h Solana gainers (approved rule: FADE picks before the others).
  const fadeOrder = gainers.passed.filter((p) => (p.change.h24 ?? -Infinity) >= pc.fadeMinChange24h).sort((a, b) => b.change.h24! - a.change.h24!);
  const fade = pc.squads === 4 ? await fill("FADE", fadeOrder.map((p) => ({ p, why: `24h gain ${p.change.h24}%` }))) : [];

  // TREND: mid caps with the strongest multi-checkpoint momentum in their own history.
  const inBand = (p: PoolRecord, [lo, hi]: [number, number]) => p.fdvUsd !== null && p.fdvUsd >= lo && p.fdvUsd <= hi;
  const trendPool = trendList.passed.filter((p) => inBand(p, pc.trendFdv) && !usedBase.has(p.baseToken.address)).slice(0, pc.trendCandidates);
  const trendScored: { p: PoolRecord; why: string; g: Grid; m: number }[] = [];
  for (const p of trendPool) {
    try {
      const { g } = await poolLookback(cg, p.address, lookbackEnd, o.nowSec, c);
      const k = Math.min(pc.trendMomentumCheckpoints, g.price.length - 1);
      const m = g.price.at(-1)!.div(g.price.at(-1 - k)!).sub(1).toNumber();
      trendScored.push({ p, g, m, why: `${k}-checkpoint momentum ${(m * 100).toFixed(2)}%` });
    } catch (e: any) { rejected.push({ address: p.address, name: p.name, reason: `history: ${e.message}` }); }
  }
  const trend = await fill("TREND", trendScored.sort((a, b) => b.m - a.m));

  // PACK: small caps with the most unique wallets trading in 24h.
  const traders = (p: PoolRecord) => (p.tx24h ? p.tx24h.buyers + p.tx24h.sellers : 0);
  const packOrder = packList.passed.filter((p) => inBand(p, pc.packFdv)).sort((a, b) => traders(b) - traders(a));
  const pack = await fill("PACK", packOrder.map((p) => ({ p, why: `${traders(p)} unique traders in 24h` })));

  // VAULT: top-volume tokenized stock, ETF and gold with a Solana mint, one per category.
  const vault: { ref: AssetRef; lookback: Grid }[] = [];
  for (const cat of RWA_CATEGORIES) {
    for (const m of rwa.get(cat)!) {
      if (vault.some((v) => v.ref.coinId === m.id)) continue;
      const reason =
        !mints.has(m.id) ? "no Solana mint" :
        (m.volume24hUsd ?? 0) < pc.vaultMinVolumeUsd ? `24h volume below $${pc.vaultMinVolumeUsd}` :
        pc.vaultExcludePatterns.some((r) => r.test(m.id) || r.test(m.name)) ? "private company token (no exchange hours)" : null;
      if (reason) { if (reason !== "no Solana mint") rejected.push({ address: m.id, name: m.name, reason }); continue; }
      let g: Grid;
      try { g = await coinLookback(cg, m.id, lookbackEnd, o.nowSec, c); }
      catch (e: any) { rejected.push({ address: m.id, name: m.name, reason: `history: ${e.message}` }); continue; }
      if (g.nFilled > c.maxFilledLookback) { rejected.push({ address: m.id, name: m.name, reason: `history: ${g.nFilled} missing checkpoints` }); continue; }
      const id = `coin:${m.id}`;
      picks[id] = { archetype: "VAULT", why: `${cat} top volume on Solana ($${Math.round(m.volume24hUsd ?? 0).toLocaleString("en-US")})` };
      vault.push({ ref: { id, symbol: m.symbol.toUpperCase(), name: m.name, source: "coin", kind: KIND[cat], coinId: m.id, baseTokenAddress: mints.get(m.id), reserveUsdAtDraft: null }, lookback: g });
      break;
    }
  }

  // Draft reserves come from one fresh pools/multi read, so start and settlement use the same source.
  const chosen = [...fade, ...trend, ...pack];
  const fresh = new Map((await api.poolsMulti(cg, chosen.map((a) => a.ref.poolAddress!))).map((p) => [p.address, p.reserveUsd]));
  for (const a of chosen) { const r = fresh.get(a.ref.poolAddress!); if (r != null) a.ref.reserveUsdAtDraft = String(r); }

  const squads: DraftSquad[] = ARCHETYPES.slice(0, pc.squads).map((archetype) => ({ archetype, assets: { VAULT: vault, TREND: trend, PACK: pack, FADE: fade }[archetype] }));
  const snapshot = buildSnapshot(o.roundId, o.startTs ?? lookbackEnd, squads, c, lookbackEnd);
  return { snapshot, snapshotHash: snapshotHash(snapshot), picks, rejected, calls: cg.calls - callsBefore };
}

/** Settle from history after the round ends: one OHLCV or range read per asset, one pools/multi read for reserves. */
export async function settleFromApi(cg: CoinGeckoClient, snapshot: RoundSnapshot, nowSec: number) {
  const c = configFromRecord(snapshot.config);
  if (nowSec < snapshot.endTs + 60) throw new Error("round has not ended (wait a minute past the end for the last bar)");
  const assets = snapshot.squads.flatMap((s) => s.assets);
  const pools = assets.filter((a) => a.source === "pool");
  const reserves = new Map((await api.poolsMulti(cg, pools.map((a) => a.poolAddress!))).map((p) => [p.address, p.reserveUsd]));
  const data = new Map<string, SettleAssetData>();
  const n = c.roundCheckpoints + 1;
  for (const a of assets) {
    let s: Series;
    if (a.source === "pool") {
      // bars that close by endTs; before_timestamp keeps a late settlement from scrolling the round out of the window
      const raw = await api.poolOhlcv(cg, a.poolAddress!, c.cadenceSec, c.roundCheckpoints + 10, snapshot.endTs + c.cadenceSec);
      s = fromPoolOhlcv(raw, Math.min(nowSec, snapshot.endTs + c.cadenceSec), c.cadenceSec);
    } else {
      s = fromMarketChart(await api.coinRange(cg, a.coinId!, snapshot.startTs - 3 * c.cadenceSec, snapshot.endTs + c.cadenceSec), nowSec * 1000, c.cadenceSec);
    }
    const r = a.source === "pool" ? reserves.get(a.poolAddress!) : null;
    data.set(a.id, { round: toGrid(s, snapshot.endTs, n, c.cadenceSec), reserveUsdAtSettle: r == null ? null : String(r) });
  }
  return scoreRound(snapshot, data, c);
}
