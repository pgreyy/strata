import { test } from "node:test";
import assert from "node:assert/strict";
import { CoinGeckoClient, CoinGeckoError, type FetchLike } from "../src/client.ts";
import { ohlcvPath, megafilterPath } from "../src/endpoints.ts";
import { FAKE_KEY } from "./helpers.ts";

type Step = { status: number; body?: string; retryAfter?: string } | "throw" | "hang";
function scripted(steps: Step[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const s = steps.shift() ?? { status: 200, body: "{}" };
    if (s === "throw") throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
    if (s === "hang") return new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    return { status: s.status, ok: s.status < 400, text: async () => s.body ?? "{}", headers: { get: (k: string) => (k === "retry-after" ? s.retryAfter ?? null : null) } };
  };
  return { f, calls };
}
const mk = (f: FetchLike, extra: Partial<ConstructorParameters<typeof CoinGeckoClient>[0]> = {}) => {
  const sleeps: number[] = [];
  const cg = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: f, sleep: async (ms) => { sleeps.push(ms); }, ...extra });
  return { cg, sleeps };
};

test("key goes in the pro header only, never the URL", async () => {
  const { f, calls } = scripted([{ status: 200, body: '{"a":1}' }]);
  const { cg } = mk(f);
  assert.deepEqual(await cg.get("/ping"), { a: 1 });
  assert.equal(calls[0].url, "https://pro-api.coingecko.com/api/v3/ping");
  assert.equal(calls[0].headers["x-cg-pro-api-key"], FAKE_KEY);
  assert.ok(!calls[0].url.includes(FAKE_KEY));
  const onchain = scripted([{ status: 200 }]);
  await mk(onchain.f).cg.get("onchain:/networks/solana/pools");
  assert.equal(onchain.calls[0].url, "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools");
});

test("empty key refused; errors are redacted even if the server echoes the key", async () => {
  assert.throws(() => new CoinGeckoClient({ apiKey: "  " }), /empty/);
  const { f } = scripted([{ status: 401, body: `{"error":"bad key ${FAKE_KEY}"}` }]);
  const { cg } = mk(f);
  await assert.rejects(cg.get("/ping"), (e: any) => e instanceof CoinGeckoError && e.status === 401 && !e.message.includes(FAKE_KEY) && e.message.includes("<redacted>"));
});

test("429 and 5xx retry with backoff, honoring Retry-After; 4xx does not retry", async () => {
  const a = scripted([{ status: 429, retryAfter: "7" }, { status: 503 }, "throw", { status: 200, body: '{"ok":true}' }]);
  const { cg, sleeps } = mk(a.f);
  assert.deepEqual(await cg.get("/x"), { ok: true });
  assert.equal(a.calls.length, 4);
  assert.deepEqual(sleeps, [7000, 2000, 4000]);
  const b = scripted([{ status: 400 }, { status: 200 }]);
  await assert.rejects(mk(b.f).cg.get("/bad"), (e: any) => e.status === 400);
  assert.equal(b.calls.length, 1);
  const c = scripted([{ status: 500 }, { status: 500 }, { status: 500 }]);
  await assert.rejects(mk(c.f, { retries: 2 }).cg.get("/down"), (e: any) => e.status === 500);
  assert.equal(c.calls.length, 3);
});

test("timeout aborts a hung request and retries", async () => {
  const s = scripted(["hang", { status: 200, body: "[]" }]);
  const { cg } = mk(s.f, { timeoutMs: 20 });
  assert.deepEqual(await cg.get("/slow"), []);
  assert.equal(s.calls.length, 2);
});

test("throttle: no more than perMinute requests in any rolling minute", async () => {
  let t = 0;
  const s = scripted([]);
  const waits: number[] = [];
  const cg = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: s.f, perMinute: 3, now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } });
  await Promise.all([1, 2, 3, 4, 5].map((i) => cg.get(`/p${i}`, { cache: false })));
  assert.equal(s.calls.length, 5);
  assert.equal(waits.length, 1, "the 4th request waited for the window");
  assert.ok(t >= 60_000);
});

test("cache: repeat reads within the TTL are free; cache:false always fetches", async () => {
  let t = 0;
  const s = scripted([{ status: 200, body: "1" }, { status: 200, body: "2" }, { status: 200, body: "3" }]);
  const cg = new CoinGeckoClient({ apiKey: FAKE_KEY, fetch: s.f, now: () => t, cacheTtlMs: 1000, sleep: async () => {} });
  assert.equal(await cg.get("/c"), 1);
  assert.equal(await cg.get("/c"), 1);
  t = 1500;
  assert.equal(await cg.get("/c"), 2);
  assert.equal(await cg.get("/c", { cache: false }), 3);
  assert.equal(cg.calls, 3);
});

test("endpoint paths: OHLCV timeframe per cadence, megafilter filters are server side", () => {
  assert.match(ohlcvPath("P", 300, 200), /\/ohlcv\/minute\?aggregate=5&limit=200/);
  assert.match(ohlcvPath("P", 3600, 200, 123), /\/ohlcv\/hour\?aggregate=1&limit=200.*before_timestamp=123/);
  assert.throws(() => ohlcvPath("P", 600, 200), /no OHLCV timeframe/);
  const m = megafilterPath({ sort: "h24_price_change_percentage_desc", minReserveUsd: 150000, minVolume24hUsd: 100000, minAgeHours: 216, minTx24h: 500 });
  for (const part of ["networks=solana", "reserve_in_usd_min=150000", "pool_created_hour_min=216", "tx_count_min=500", "page=1"]) assert.ok(m.includes(part), part);
});
