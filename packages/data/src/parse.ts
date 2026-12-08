// Parse CoinGecko onchain and coins payloads into plain records. Onchain numbers arrive as strings; anything missing
// becomes null rather than 0 so the screener can reject it explicitly.

export type PoolRecord = {
  address: string;
  /** network id from relationships (null when the endpoint omits it) */
  network: string | null;
  /** network taken from the "solana_<addr>" id prefix */
  idNetwork: string;
  name: string;
  dex: string | null;
  baseToken: { address: string; network: string; symbol: string | null };
  quoteToken: { address: string; network: string; symbol: string | null };
  reserveUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  change: { h1: number | null; h6: number | null; h24: number | null };
  tx24h: { buys: number; sells: number; buyers: number; sellers: number } | null;
  createdAtSec: number | null;
};

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

function splitId(id: unknown): { network: string; address: string } {
  const s = String(id ?? "");
  const i = s.indexOf("_");
  return i > 0 ? { network: s.slice(0, i), address: s.slice(i + 1) } : { network: "", address: s };
}

/** Parse a list response (`data` + optional `included` tokens) from pools, megafilter, trending or pools/multi. */
export function parsePools(json: any): PoolRecord[] {
  const data = json?.data;
  if (!Array.isArray(data)) throw new Error("pools: data[] missing");
  const symbols = new Map<string, string>();
  for (const inc of json.included ?? []) if (inc?.type === "token" && inc.attributes?.symbol) symbols.set(inc.id, inc.attributes.symbol);
  return data.map((p: any): PoolRecord => {
    const a = p.attributes ?? {};
    const rel = p.relationships ?? {};
    const baseId = rel.base_token?.data?.id, quoteId = rel.quote_token?.data?.id;
    const b = splitId(baseId), q = splitId(quoteId), self = splitId(p.id);
    const t = a.transactions?.h24;
    const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
    return {
      address: String(a.address ?? self.address),
      network: rel.network?.data?.id ?? null,
      idNetwork: self.network,
      name: String(a.name ?? ""),
      dex: rel.dex?.data?.id ?? null,
      baseToken: { ...b, symbol: symbols.get(baseId) ?? (String(a.name ?? "").split(" / ")[0] || null) },
      quoteToken: { ...q, symbol: symbols.get(quoteId) ?? (String(a.name ?? "").split(" / ")[1]?.split(" ")[0] || null) },
      reserveUsd: num(a.reserve_in_usd),
      fdvUsd: num(a.fdv_usd),
      marketCapUsd: num(a.market_cap_usd),
      volume24hUsd: num(a.volume_usd?.h24),
      change: { h1: num(a.price_change_percentage?.h1), h6: num(a.price_change_percentage?.h6), h24: num(a.price_change_percentage?.h24) },
      tx24h: t ? { buys: num(t.buys) ?? 0, sells: num(t.sells) ?? 0, buyers: num(t.buyers) ?? 0, sellers: num(t.sellers) ?? 0 } : null,
      createdAtSec: Number.isFinite(created) ? Math.floor(created / 1000) : null,
    };
  });
}

export type TokenSafety = {
  address: string;
  gtScore: number | null;
  top10Pct: number | null;
  /** "yes" | "no" | "unknown" as CoinGecko reports it */
  honeypot: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** CoinGecko coin id when the token is listed there (null for most launchpad tokens) */
  coingeckoCoinId: string | null;
};

export function parseTokenInfo(json: any): TokenSafety {
  const a = json?.data?.attributes;
  if (!a) throw new Error("token info: data.attributes missing");
  return {
    address: String(a.address),
    gtScore: num(a.gt_score),
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    honeypot: String(a.is_honeypot ?? "unknown"),
    mintAuthority: a.mint_authority == null ? null : String(a.mint_authority),
    freezeAuthority: a.freeze_authority == null ? null : String(a.freeze_authority),
    coingeckoCoinId: a.coingecko_coin_id ? String(a.coingecko_coin_id) : null,
  };
}

export type RwaMarket = { id: string; symbol: string; name: string; volume24hUsd: number | null; marketCapUsd: number | null; priceUsd: number | null };

export function parseRwaMarkets(json: any): RwaMarket[] {
  if (!Array.isArray(json)) throw new Error("coins/markets: array expected");
  return json.map((c: any) => ({ id: String(c.id), symbol: String(c.symbol ?? ""), name: String(c.name ?? ""), volume24hUsd: num(c.total_volume), marketCapUsd: num(c.market_cap), priceUsd: num(c.current_price) }));
}

/** coins/list?include_platform=true -> coin id -> Solana mint (only coins that have one). */
export function solanaMints(json: any): Map<string, string> {
  if (!Array.isArray(json)) throw new Error("coins/list: array expected");
  const m = new Map<string, string>();
  for (const c of json) { const mint = c?.platforms?.solana; if (typeof mint === "string" && mint.length >= 32) m.set(String(c.id), mint); }
  return m;
}
