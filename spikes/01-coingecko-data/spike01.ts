// Spike 01: CoinGecko connectivity, response shapes, rate-limit headers and data availability.
// Throwaway spike code. Reads the key from .env and never prints or saves it.
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

// This network answers TCP connects slower than Node's 250 ms happy-eyeballs default, so every fetch failed.
setDefaultAutoSelectFamilyAttemptTimeout(2500);

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));

const KEY = (process.env.COINGECKO_API_KEY ?? "").trim();
const PLAN = (process.env.COINGECKO_PLAN ?? (KEY ? "pro" : "none")).trim() as "pro" | "demo" | "none";
const FIX = join(HERE, "fixtures", PLAN === "none" ? "keyless" : PLAN === "pro" ? "analyst" : "demo");
mkdirSync(FIX, { recursive: true });
if (PLAN !== "none" && !KEY) {
  console.error("COINGECKO_API_KEY is empty in .env (or set COINGECKO_PLAN=none for a keyless dry run).");
  process.exit(2);
}

const CG_BASE = PLAN === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
// Keyless: onchain data comes from the free GeckoTerminal API, which serves the same JSON:API shapes.
const ONCHAIN_BASE = PLAN === "none" ? "https://api.geckoterminal.com/api/v2" : `${CG_BASE}/onchain`;
const HEADERS: Record<string, string> = { accept: "application/json" };
if (PLAN === "pro") HEADERS["x-cg-pro-api-key"] = KEY;
if (PLAN === "demo") HEADERS["x-cg-demo-api-key"] = KEY;
const MIN_GAP_MS = PLAN === "pro" ? 250 : PLAN === "demo" ? 2200 : 6500;

type CallLog = { name: string; path: string; status: number; ms: number; rateHeaders: Record<string, string>; error?: string };
const calls: CallLog[] = [];
let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const redact = (s: string) => (KEY ? s.split(KEY).join("<redacted>") : s);

async function get(name: string, base: string, path: string, save = true): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = last + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetch(base + path, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      calls.push({ name, path, status: 0, ms: Date.now() - t0, rateHeaders: {}, error: redact(String(e)) });
      continue;
    }
    const rateHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      if (/rate|limit|retry|credit|cache|age|expires|x-request/i.test(k)) rateHeaders[k] = redact(v);
    });
    const text = await res.text();
    const log: CallLog = { name, path, status: res.status, ms: Date.now() - t0, rateHeaders };
    calls.push(log);
    if (res.status === 429) { await sleep(15000 * (attempt + 1)); continue; }
    if (!res.ok) { log.error = redact(text.slice(0, 300)); return null; }
    const json = JSON.parse(text);
    if (save) writeFileSync(join(FIX, `${name}.json`), redact(JSON.stringify(json, null, 1)));
    return json;
  }
  return null;
}

// Field-path walker: path -> { types, nulls, count }
type Shape = Record<string, { types: string[]; nulls: number; count: number }>;
function shape(v: any, p = "$", out: Shape = {}): Shape {
  const t = v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
  const e = (out[p] ??= { types: [], nulls: 0, count: 0 });
  e.count++;
  if (!e.types.includes(t)) e.types.push(t);
  if (t === "null") e.nulls++;
  if (t === "array") for (const x of v) shape(x, `${p}[]`, out);
  else if (t === "object") for (const k of Object.keys(v)) shape(v[k], `${p}.${/^0x|^\d|[^A-Za-z0-9_-]/.test(k) ? "<key>" : k}`, out);
  return out;
}
const shapes: Record<string, Shape> = {};
const record = (name: string, json: any) => { if (json) shapes[name] = shape(json); };

const hoursSpan = (tsMs: number[]) => (tsMs.length ? (Math.max(...tsMs) - Math.min(...tsMs)) / 3.6e6 : 0);
function gaps(tsMs: number[]) {
  const s = [...tsMs].sort((a, b) => a - b);
  let missing = 0;
  for (let i = 1; i < s.length; i++) missing += Math.max(0, Math.round((s[i] - s[i - 1]) / 3.6e6) - 1);
  return missing;
}

async function main() {
  const summary: any = { plan: PLAN, cgBase: CG_BASE, onchainBase: ONCHAIN_BASE, startedAt: new Date().toISOString() };

  record("ping", await get("ping", CG_BASE, "/ping"));
  if (PLAN === "pro") record("key_usage", await get("key_usage", CG_BASE, "/key"));

  // ---------- 1. Tokenized RWAs ----------
  const cats = await get("categories_list", CG_BASE, "/coins/categories/list");
  record("categories_list", cats);
  const rwaCats = (cats ?? []).filter((c: any) => /tokeniz|real-world|rwa|gold|stock|etf|commod/i.test(c.category_id + " " + c.name));
  summary.rwaCategoryCandidates = rwaCats.map((c: any) => c.category_id);
  const wanted = ["tokenized-stock", "tokenized-gold", "tokenized-commodities", "tokenized-exchange-traded-funds-etfs", "tokenized-etfs"];
  const rwaCatIds = wanted.filter((w) => rwaCats.some((c: any) => c.category_id === w));
  summary.rwaCategoriesUsed = rwaCatIds;

  const rwaMarkets: any[] = [];
  for (const cat of rwaCatIds) {
    const m = await get(`rwa_markets_${cat}`, CG_BASE, `/coins/markets?vs_currency=usd&category=${cat}&order=volume_desc&per_page=50&page=1&price_change_percentage=1h,24h,7d`);
    record(`rwa_markets_${cat}`, m);
    for (const x of m ?? []) rwaMarkets.push({ ...x, _cat: cat });
  }
  const rwaLiquid = rwaMarkets.filter((x) => (x.total_volume ?? 0) >= 250_000 && (x.current_price ?? 0) > 0);
  summary.rwa = { listed: rwaMarkets.length, passVolumeFloor: rwaLiquid.length, nullPrice: rwaMarkets.filter((x) => x.current_price == null).length, nullVolume: rwaMarkets.filter((x) => x.total_volume == null).length };

  // Hourly history for the top liquid RWA from each category (round-robin), up to 6.
  const picks: any[] = [];
  for (let i = 0; picks.length < 6 && i < 20; i++) for (const cat of rwaCatIds) {
    const x = rwaLiquid.filter((y) => y._cat === cat)[i];
    if (x && !picks.some((p) => p.id === x.id) && picks.length < 6) picks.push(x);
  }
  summary.rwa.history = [];
  for (const x of picks) {
    const q = PLAN === "pro" ? "&interval=hourly" : ""; // keyless/demo: days=2..90 returns hourly automatically
    const h = await get(`rwa_chart_${x.id}`, CG_BASE, `/coins/${x.id}/market_chart?vs_currency=usd&days=7${q}`);
    record("rwa_market_chart", h);
    const ts = (h?.prices ?? []).map((p: any) => p[0]);
    summary.rwa.history.push({ id: x.id, symbol: x.symbol, cat: x._cat, points: ts.length, spanHours: +hoursSpan(ts).toFixed(1), missingHours: gaps(ts), nullPrices: (h?.prices ?? []).filter((p: any) => p[1] == null).length, lastPointAgeMin: ts.length ? Math.round((Date.now() - Math.max(...ts)) / 60000) : null });
  }
  // Ticker detail for one RWA (to see exchange coverage and stale flags).
  if (picks[0]) {
    const t = await get(`rwa_tickers_${picks[0].id}`, CG_BASE, `/coins/${picks[0].id}/tickers?depth=true&order=volume_desc`);
    record("rwa_tickers", t);
    summary.rwa.tickerSample = { id: picks[0].id, tickers: t?.tickers?.length ?? 0, stale: (t?.tickers ?? []).filter((k: any) => k.is_stale).length, anomaly: (t?.tickers ?? []).filter((k: any) => k.is_anomaly).length };
  }

  // ---------- 2. Gainers (for FADE) and Solana category coins ----------
  if (PLAN === "pro") record("top_gainers_losers", await get("top_gainers_losers", CG_BASE, "/coins/top_gainers_losers?vs_currency=usd&duration=24h&top_coins=1000"));
  const solCat = await get("solana_ecosystem_markets", CG_BASE, "/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=100&page=1&price_change_percentage=24h,7d");
  record("solana_ecosystem_markets", solCat);
  summary.solanaEcosystemCoins = solCat?.length ?? 0;

  // ---------- 3. Solana onchain pools ----------
  const trending = await get("sol_trending_pools", ONCHAIN_BASE, "/networks/solana/trending_pools?include=base_token,quote_token,dex&duration=24h");
  record("sol_trending_pools", trending);
  const top = await get("sol_top_pools", ONCHAIN_BASE, "/networks/solana/pools?include=base_token,quote_token,dex&sort=h24_volume_usd_desc");
  record("sol_top_pools", top);
  if (PLAN !== "none") {
    const oc = await get("onchain_categories", ONCHAIN_BASE, "/categories?sort=h24_volume_usd_desc");
    record("onchain_categories", oc);
    const firstSolCat = (oc?.data ?? [])[0]?.id;
    if (firstSolCat) record("onchain_category_pools", await get("onchain_category_pools", ONCHAIN_BASE, `/categories/${firstSolCat}/pools?network=solana&include=base_token`));
  }
  const pools = [...(trending?.data ?? []), ...(top?.data ?? [])].filter((p, i, a) => a.findIndex((q) => q.id === p.id) === i);
  const num = (v: any) => (v == null ? null : Number(v));
  const poolRows = pools.map((p: any) => ({
    id: p.id, address: p.attributes?.address, name: p.attributes?.name,
    reserveUsd: num(p.attributes?.reserve_in_usd), vol24: num(p.attributes?.volume_usd?.h24),
    tx24: (p.attributes?.transactions?.h24?.buys ?? 0) + (p.attributes?.transactions?.h24?.sells ?? 0),
    created: p.attributes?.pool_created_at, baseToken: p.relationships?.base_token?.data?.id,
  }));
  const liquid = poolRows.filter((p) => (p.reserveUsd ?? 0) >= 150_000);
  summary.solPools = {
    unique: poolRows.length, passLiquidity150k: liquid.length,
    nullReserve: poolRows.filter((p) => p.reserveUsd == null).length,
    turnoverOver20x: poolRows.filter((p) => p.reserveUsd && p.vol24 && p.vol24 / p.reserveUsd > 20).map((p) => p.name),
    youngerThan7d: poolRows.filter((p) => p.created && Date.now() - Date.parse(p.created) < 7 * 864e5).length,
  };

  // Hourly OHLCV, 168 bars, for up to 14 liquid pools.
  summary.solPools.ohlcv = [];
  for (const p of liquid.slice(0, 14)) {
    const o = await get(`sol_ohlcv_${p.address}`, ONCHAIN_BASE, `/networks/solana/pools/${p.address}/ohlcv/hour?aggregate=1&limit=168&currency=usd&token=base`);
    record("sol_pool_ohlcv_hour", o);
    const list: any[] = o?.data?.attributes?.ohlcv_list ?? [];
    const ts = list.map((r) => r[0] * 1000);
    summary.solPools.ohlcv.push({ name: p.name, address: p.address, reserveUsd: Math.round(p.reserveUsd ?? 0), bars: list.length, spanHours: +hoursSpan(ts).toFixed(0), missingHours: gaps(ts), zeroVolumeBars: list.filter((r) => Number(r[5]) === 0).length, newestFirst: ts.length > 1 ? ts[0] > ts[1] : null, lastBarAgeMin: ts.length ? Math.round((Date.now() - Math.max(...ts)) / 60000) : null });
  }
  // Token info + recent trades for the first liquid pool (wash/turnover gate inputs).
  if (liquid[0]) {
    const tok = liquid[0].baseToken?.replace(/^solana_/, "");
    if (tok) record("sol_token_info", await get("sol_token_info", ONCHAIN_BASE, `/networks/solana/tokens/${tok}/info`));
    record("sol_pool_trades", await get("sol_pool_trades", ONCHAIN_BASE, `/networks/solana/pools/${liquid[0].address}/trades`));
    if (tok) record("sol_simple_token_price", await get("sol_simple_token_price", ONCHAIN_BASE, `/simple/networks/solana/token_price/${tok}?include_market_cap=true&include_24hr_vol=true&include_total_reserve_in_usd=true`));
  }

  // ---------- Verdict ----------
  const rwaOk = summary.rwa.history.filter((h: any) => h.points >= 160 && h.spanHours >= 160).length;
  const solOk = summary.solPools.ohlcv.filter((h: any) => h.bars >= 168).length;
  summary.verdict = { rwaWith7dHourly: rwaOk, solPoolsWith168Bars: solOk, pass: rwaOk >= 3 && solOk >= 10, keyless: PLAN === "none" };
  summary.calls = calls.map((c) => ({ ...c, path: c.path.replace(/\/pools\/[A-Za-z0-9]{30,}/, "/pools/<addr>") }));
  summary.finishedAt = new Date().toISOString();

  writeFileSync(join(FIX, "_shapes.json"), JSON.stringify(shapes, null, 1));
  writeFileSync(join(FIX, "_summary.json"), redact(JSON.stringify(summary, null, 1)));
  const { calls: _c, ...brief } = summary;
  console.log(JSON.stringify(brief, null, 1));
  console.log("calls:", calls.length, "non-200:", calls.filter((c) => c.status !== 200).map((c) => `${c.status} ${c.name}`));
  console.log("sample rate headers:", JSON.stringify(calls.find((c) => c.status === 200)?.rateHeaders));
}

main().catch((e) => { console.error(redact(String(e?.stack ?? e))); process.exit(1); });
