// Typed CoinGecko endpoint wrappers (paths verified live, see SPIKE_NOTES / Phase 1 notes).
import type { CoinGeckoClient } from "./client.ts";
import { parsePools, parseRwaMarkets, parseTokenInfo, solanaMints, type PoolRecord, type RwaMarket, type TokenSafety } from "./parse.ts";

export const RWA_CATEGORIES = ["tokenized-stock", "tokenized-exchange-traded-funds-etfs", "tokenized-gold"] as const;
export type RwaCategory = (typeof RWA_CATEGORIES)[number];

/** Pool OHLCV path for a cadence: 5-minute demo -> minute?aggregate=5, hourly -> hour?aggregate=1. */
export function ohlcvPath(address: string, cadenceSec: number, limit: number, beforeTs?: number): string {
  let tf: string, agg: number;
  if (cadenceSec % 86_400 === 0) { tf = "day"; agg = cadenceSec / 86_400; }
  else if (cadenceSec % 3600 === 0) { tf = "hour"; agg = cadenceSec / 3600; }
  else { tf = "minute"; agg = cadenceSec / 60; }
  const allowed: Record<string, number[]> = { minute: [1, 5, 15], hour: [1, 4, 12], day: [1] };
  if (!allowed[tf].includes(agg)) throw new Error(`no OHLCV timeframe for ${cadenceSec}s`);
  if (limit < 1 || limit > 1000) throw new Error("ohlcv limit 1-1000");
  return `onchain:/networks/solana/pools/${address}/ohlcv/${tf}?aggregate=${agg}&limit=${limit}&currency=usd&token=base${beforeTs ? `&before_timestamp=${beforeTs}` : ""}`;
}

export type MegafilterQuery = {
  sort: "h24_price_change_percentage_desc" | "h24_volume_usd_desc";
  minReserveUsd: number;
  minVolume24hUsd: number;
  minAgeHours: number;
  minTx24h: number;
  page?: number;
};

export function megafilterPath(q: MegafilterQuery): string {
  return `onchain:/pools/megafilter?networks=solana&sort=${q.sort}&reserve_in_usd_min=${q.minReserveUsd}&h24_volume_usd_min=${q.minVolume24hUsd}` +
    `&pool_created_hour_min=${q.minAgeHours}&tx_count_min=${q.minTx24h}&tx_count_duration=24h&include=base_token,quote_token,dex&page=${q.page ?? 1}`;
}

export const api = {
  megafilter: async (cg: CoinGeckoClient, q: MegafilterQuery): Promise<PoolRecord[]> => parsePools(await cg.get(megafilterPath(q))),
  poolsMulti: async (cg: CoinGeckoClient, addresses: string[]): Promise<PoolRecord[]> => {
    const out: PoolRecord[] = [];
    for (let i = 0; i < addresses.length; i += 30) out.push(...parsePools(await cg.get(`onchain:/networks/solana/pools/multi/${addresses.slice(i, i + 30).join(",")}`, { cache: false })));
    return out;
  },
  poolOhlcv: (cg: CoinGeckoClient, address: string, cadenceSec: number, limit: number, beforeTs?: number) => cg.get(ohlcvPath(address, cadenceSec, limit, beforeTs), { cache: false }),
  tokenInfo: async (cg: CoinGeckoClient, address: string): Promise<TokenSafety> => parseTokenInfo(await cg.get(`onchain:/networks/solana/tokens/${address}/info`)),
  rwaMarkets: async (cg: CoinGeckoClient, cat: RwaCategory): Promise<RwaMarket[]> =>
    parseRwaMarkets(await cg.get(`/coins/markets?vs_currency=usd&category=${cat}&order=volume_desc&per_page=50&page=1`)),
  solanaMints: async (cg: CoinGeckoClient) => solanaMints(await cg.get(`/coins/list?include_platform=true`)),
  /** <= 1 day span returns 5-minute points, longer spans hourly (verified live). */
  coinRange: (cg: CoinGeckoClient, coinId: string, fromSec: number, toSec: number) =>
    cg.get(`/coins/${coinId}/market_chart/range?vs_currency=usd&from=${fromSec}&to=${toSec}`, { cache: false }),
};
