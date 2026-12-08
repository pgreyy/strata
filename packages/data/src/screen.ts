// Solana-only pool screening. Pure functions over parsed records so every rejection has a stated reason.
import type { PoolRecord, TokenSafety } from "./parse.ts";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const QUOTE_MINTS = new Set([SOL_MINT, USDC_MINT, USDT_MINT]);

/** Base tokens that are majors, stables or liquid-staked SOL: not squad material. Symbol match is case-insensitive. */
export const EXCLUDED_BASE_SYMBOLS = new Set([
  "SOL", "WSOL", "MSOL", "JITOSOL", "BSOL", "JUPSOL", "INF", "BNSOL", "HSOL", "DSOL", "VSOL",
  "USDC", "USDT", "PYUSD", "USDS", "USDE", "USDG", "FDUSD", "DAI", "EURC", "USD1", "USDY", "UXD", "USDH",
  "BTC", "WBTC", "CBBTC", "TBTC", "ZBTC", "ETH", "WETH", "CBETH",
]);

/** Stablecoin-like names not in the list above (JupUSD, USDai, EURt...). */
export const STABLE_LIKE = /usd|^eur/i;

export type ScreenConfig = {
  minReserveUsd: number;
  minVolume24hUsd: number;
  minTx24h: number;
  /** pool must be at least this old (seconds): lookback + round + margin, so history exists */
  minAgeSec: number;
  /** volume / reserve over 24h above this looks like wash trading */
  maxTurnover: number;
  /** (buyers + sellers) / (buys + sells) below this means few wallets churning many trades */
  minUniqueRatio: number;
  minGtScore: number;
  maxTop10Pct: number;
};

export function screenConfig(cadenceSec: number, lookbackCheckpoints = 168, roundCheckpoints = 24): ScreenConfig {
  return {
    minReserveUsd: 150_000,
    minVolume24hUsd: 100_000,
    minTx24h: 500,
    minAgeSec: Math.max(2 * 86_400, (lookbackCheckpoints + roundCheckpoints) * cadenceSec + 86_400),
    maxTurnover: 40,
    minUniqueRatio: 0.02,
    minGtScore: 50,
    maxTop10Pct: 90,
  };
}

export type Rejection = { address: string; name: string; reason: string };

/** Structural and market screens (no token-safety call needed). */
export function poolScreen(p: PoolRecord, c: ScreenConfig, nowSec: number): string | null {
  if (p.idNetwork !== "solana" || (p.network !== null && p.network !== "solana")) return "not a Solana pool";
  if (p.baseToken.network !== "solana" || p.quoteToken.network !== "solana") return "token not on Solana";
  if (!QUOTE_MINTS.has(p.quoteToken.address)) return "quote token not SOL/USDC/USDT";
  if (QUOTE_MINTS.has(p.baseToken.address) || EXCLUDED_BASE_SYMBOLS.has((p.baseToken.symbol ?? "").toUpperCase()) || STABLE_LIKE.test(p.baseToken.symbol ?? "")) return "base token is a major or stable";
  if (p.reserveUsd === null || p.reserveUsd < c.minReserveUsd) return `reserve below $${c.minReserveUsd}`;
  if (p.volume24hUsd === null || p.volume24hUsd < c.minVolume24hUsd) return `24h volume below $${c.minVolume24hUsd}`;
  if (p.createdAtSec === null || nowSec - p.createdAtSec < c.minAgeSec) return "pool too young for the lookback";
  const tx = p.tx24h;
  if (!tx || tx.buys + tx.sells < c.minTx24h) return `fewer than ${c.minTx24h} trades in 24h`;
  if (p.volume24hUsd / p.reserveUsd > c.maxTurnover) return "turnover too high (wash trading)";
  if ((tx.buyers + tx.sellers) / (tx.buys + tx.sells) < c.minUniqueRatio) return "too few unique traders per trade";
  return null;
}

/** Token-safety screen from tokens/{addr}/info. */
export function tokenScreen(t: TokenSafety, c: ScreenConfig): string | null {
  if (t.honeypot === "yes") return "honeypot";
  if (t.mintAuthority !== null && t.mintAuthority !== "no") return "mint authority not renounced";
  if (t.freezeAuthority !== null && t.freezeAuthority !== "no") return "freeze authority not renounced";
  if (t.gtScore === null || t.gtScore < c.minGtScore) return `GT score below ${c.minGtScore}`;
  if (t.top10Pct !== null && t.top10Pct > c.maxTop10Pct) return `top 10 holders above ${c.maxTop10Pct}%`;
  return null;
}

/** Keep the deepest pool per base token, preserving the input order of the survivors. */
export function dedupeByBase(pools: PoolRecord[]): PoolRecord[] {
  const best = new Map<string, PoolRecord>();
  for (const p of pools) {
    const cur = best.get(p.baseToken.address);
    if (!cur || (p.reserveUsd ?? 0) > (cur.reserveUsd ?? 0)) best.set(p.baseToken.address, p);
  }
  return pools.filter((p) => best.get(p.baseToken.address) === p);
}

export function screenPools(pools: PoolRecord[], c: ScreenConfig, nowSec: number): { passed: PoolRecord[]; rejected: Rejection[] } {
  const passed: PoolRecord[] = [], rejected: Rejection[] = [];
  for (const p of pools) {
    const why = poolScreen(p, c, nowSec);
    if (why) rejected.push({ address: p.address, name: p.name, reason: why });
    else passed.push(p);
  }
  const deduped = dedupeByBase(passed);
  for (const p of passed) if (!deduped.includes(p)) rejected.push({ address: p.address, name: p.name, reason: "shallower duplicate of the same base token" });
  return { passed: deduped, rejected };
}
