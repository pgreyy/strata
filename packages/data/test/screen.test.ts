import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePools, parseRwaMarkets, parseTokenInfo, solanaMints, type PoolRecord, type TokenSafety } from "../src/parse.ts";
import { dedupeByBase, poolScreen, screenConfig, screenPools, tokenScreen, SOL_MINT, USDC_MINT } from "../src/screen.ts";
import { loadJson } from "./helpers.ts";

const NOW = Date.parse("2026-12-08T04:00:00Z") / 1000;
const C = screenConfig(3600);
const pool = (o: Partial<PoolRecord> = {}): PoolRecord => ({
  address: "Pool1111", network: "solana", idNetwork: "solana", name: "MEME / SOL", dex: "raydium",
  baseToken: { address: "Meme1111", network: "solana", symbol: "MEME" }, quoteToken: { address: SOL_MINT, network: "solana", symbol: "SOL" },
  reserveUsd: 500_000, fdvUsd: 20e6, marketCapUsd: 20e6, volume24hUsd: 800_000, change: { h1: 1, h6: 3, h24: 12 },
  tx24h: { buys: 3000, sells: 2800, buyers: 900, sellers: 800 }, createdAtSec: NOW - 60 * 86_400, ...o,
});
const token = (o: Partial<TokenSafety> = {}): TokenSafety => ({ address: "Meme1111", gtScore: 80, top10Pct: 70, honeypot: "unknown", mintAuthority: "no", freezeAuthority: "no", coingeckoCoinId: null, ...o });

test("real megafilter page parses: Solana ids, string numbers to numbers, symbols from included", () => {
  const pools = parsePools(loadJson("fixtures/live/megafilter_fade.json"));
  assert.equal(pools.length, 20);
  for (const p of pools) {
    assert.equal(p.idNetwork, "solana");
    assert.equal(p.network, "solana");
    assert.equal(typeof p.reserveUsd, "number");
    assert.ok(p.baseToken.symbol && p.quoteToken.symbol);
    assert.ok(p.createdAtSec! > 1.5e9);
  }
});

test("pools/multi omits relationships.network: the id prefix still proves the chain", () => {
  const pools = parsePools(loadJson("fixtures/live/pools_multi.json"));
  assert.equal(pools.length, 2);
  assert.ok(pools.every((p) => p.network === null && p.idNetwork === "solana" && p.reserveUsd! > 0));
});

test("real token info, RWA markets and coins list parse", () => {
  const t = parseTokenInfo(loadJson("fixtures/live/token_info.json"));
  assert.ok(t.gtScore! > 50 && t.top10Pct! > 0 && t.mintAuthority === "no" && t.honeypot === "unknown");
  const m = parseRwaMarkets(loadJson("fixtures/live/rwa_markets_tokenized-gold.json"));
  assert.ok(m.length > 5 && m[0].volume24hUsd! >= m[1].volume24hUsd!, "volume ordered");
  const mints = solanaMints(loadJson("fixtures/live/coins_list_solana_rwa.json"));
  assert.ok(mints.has("pax-gold") && mints.has("nvidia-xstock"));
  assert.ok(!mints.has("tether-gold"), "XAUT has no Solana mint");
});

test("a healthy Solana pool passes every screen", () => {
  assert.equal(poolScreen(pool(), C, NOW), null);
  assert.equal(tokenScreen(token(), C), null);
});

test("adversarial pools are rejected with a stated reason", () => {
  const cases: [Partial<PoolRecord>, RegExp][] = [
    [{ idNetwork: "eth" }, /not a Solana pool/],
    [{ network: "base" }, /not a Solana pool/],
    [{ baseToken: { address: "x", network: "eth", symbol: "X" } }, /token not on Solana/],
    [{ quoteToken: { address: "Other", network: "solana", symbol: "BONK" } }, /quote token/],
    [{ baseToken: { address: USDC_MINT, network: "solana", symbol: "USDC" } }, /major or stable/],
    [{ baseToken: { address: "J1to", network: "solana", symbol: "JitoSOL" } }, /major or stable/],
    [{ baseToken: { address: "JupU", network: "solana", symbol: "JupUSD" } }, /major or stable/],
    [{ reserveUsd: 149_999 }, /reserve below/],
    [{ reserveUsd: null }, /reserve below/],
    [{ volume24hUsd: 5_000 }, /volume below/],
    [{ createdAtSec: NOW - 3 * 86_400 }, /too young/],
    [{ createdAtSec: null }, /too young/],
    [{ tx24h: { buys: 100, sells: 100, buyers: 90, sellers: 90 } }, /fewer than 500 trades/],
    [{ reserveUsd: 200_000, volume24hUsd: 20_000_000 }, /turnover too high/],
    [{ tx24h: { buys: 40_000, sells: 40_000, buyers: 50, sellers: 50 } }, /unique traders/],
  ];
  for (const [o, re] of cases) assert.match(poolScreen(pool(o), C, NOW) ?? "passed", re, JSON.stringify(o));
});

test("token safety: honeypot, live mint or freeze authority, low GT score, concentrated holders", () => {
  assert.match(tokenScreen(token({ honeypot: "yes" }), C)!, /honeypot/);
  assert.match(tokenScreen(token({ mintAuthority: "AuthKey111" }), C)!, /mint authority/);
  assert.match(tokenScreen(token({ freezeAuthority: "yes" }), C)!, /freeze authority/);
  assert.match(tokenScreen(token({ gtScore: 31 }), C)!, /GT score/);
  assert.match(tokenScreen(token({ gtScore: null }), C)!, /GT score/);
  assert.match(tokenScreen(token({ top10Pct: 95 }), C)!, /top 10/);
  assert.equal(tokenScreen(token({ honeypot: "unknown", top10Pct: null }), C), null, "unknown is not a fail");
});

test("dedupe keeps the deepest pool per base token; screenPools reports the duplicate", () => {
  const a = pool({ address: "A", reserveUsd: 300_000 }), b = pool({ address: "B", reserveUsd: 900_000 }), c = pool({ address: "C", baseToken: { address: "Other", network: "solana", symbol: "OTH" } });
  assert.deepEqual(dedupeByBase([a, b, c]).map((p) => p.address), ["B", "C"]);
  const r = screenPools([a, b, c, pool({ address: "D", idNetwork: "bsc" })], C, NOW);
  assert.deepEqual(r.passed.map((p) => p.address), ["B", "C"]);
  assert.deepEqual(r.rejected.map((x) => x.reason).sort(), ["not a Solana pool", "shallower duplicate of the same base token"]);
});

test("age floor follows the cadence: 9 days hourly, 2 days for the 5-minute demo", () => {
  assert.equal(screenConfig(3600).minAgeSec, 192 * 3600 + 86_400);
  assert.equal(screenConfig(300).minAgeSec, 2 * 86_400);
});
