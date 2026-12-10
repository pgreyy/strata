// CoinGecko Analyst (pro) client: key from env only, request throttle, retry with backoff on 429/5xx, timeouts,
// short TTL cache, injectable fetch for tests. The key is never placed in a URL, error or log line.
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { existsSync } from "node:fs";

// WSL / slow networks: Node's 250 ms happy-eyeballs default makes fetch fail with ETIMEDOUT (docs/SPIKE_NOTES.md, Spike 01).
setDefaultAutoSelectFamilyAttemptTimeout(2500);

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; ok: boolean; text(): Promise<string>; headers?: { get(k: string): string | null } }>;

export type ClientOptions = {
  apiKey: string;
  plan?: "pro" | "demo";
  fetch?: FetchLike;
  /** max requests per rolling minute (Analyst allows 500; stay under) */
  perMinute?: number;
  timeoutMs?: number;
  retries?: number;
  cacheTtlMs?: number;
  /** clock and sleep, injectable for tests */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export class CoinGeckoError extends Error {
  status: number;
  path: string;
  constructor(message: string, status: number, path: string) {
    super(message);
    this.status = status;
    this.path = path;
  }
}

export class CoinGeckoClient {
  readonly base: string;
  readonly onchain: string;
  private readonly key: string;
  private readonly header: string;
  private readonly fetchFn: FetchLike;
  private readonly perMinute: number;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly ttl: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly sent: number[] = [];
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private chain: Promise<void> = Promise.resolve();
  /** requests actually sent over the network (cache hits excluded) */
  calls = 0;

  constructor(o: ClientOptions) {
    if (!o.apiKey || !o.apiKey.trim()) throw new Error("CoinGecko API key is empty");
    this.key = o.apiKey.trim();
    const pro = (o.plan ?? "pro") === "pro";
    this.base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
    this.onchain = `${this.base}/onchain`;
    this.header = pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
    this.perMinute = o.perMinute ?? 400;
    this.timeoutMs = o.timeoutMs ?? 15_000;
    this.retries = o.retries ?? 4;
    this.ttl = o.cacheTtlMs ?? 30_000;
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Remove the key from any text before it leaves the client. */
  redact(s: string): string {
    return s.split(this.key).join("<redacted>");
  }

  /** GET a JSON path under the coins API ("/coins/...") or the onchain API ("onchain:/networks/..."). */
  async get<T = any>(path: string, opts: { cache?: boolean } = {}): Promise<T> {
    const url = path.startsWith("onchain:") ? this.onchain + path.slice(8) : this.base + path;
    const useCache = opts.cache ?? true;
    const hit = useCache ? this.cache.get(url) : undefined;
    if (hit && this.now() - hit.at < this.ttl) return hit.value as T;
    let lastErr: CoinGeckoError | null = null;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      await this.throttle();
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      let status = 0, body = "", retryAfter: string | null = null;
      try {
        this.calls++;
        const res = await this.fetchFn(url, { headers: { accept: "application/json", [this.header]: this.key }, signal: ctl.signal });
        status = res.status;
        body = await res.text();
        retryAfter = res.headers?.get("retry-after") ?? null;
        if (res.ok) {
          const value = JSON.parse(body);
          if (useCache) this.cache.set(url, { at: this.now(), value });
          return value as T;
        }
      } catch (e: any) {
        body = e?.name === "AbortError" ? `timeout after ${this.timeoutMs} ms` : String(e?.cause?.code ?? e?.message ?? e);
      } finally {
        clearTimeout(timer);
      }
      lastErr = new CoinGeckoError(this.redact(`CoinGecko ${status || "network error"} on ${path}: ${body.slice(0, 200)}`), status, path);
      const retryable = status === 0 || status === 429 || status >= 500;
      if (!retryable || attempt === this.retries) break;
      const ra = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 0;
      await this.sleep(Math.max(ra, Math.min(30_000, 1000 * 2 ** attempt)));
    }
    throw lastErr!;
  }

  /** Rolling one-minute window; requests are serialized through `chain` so concurrent callers queue fairly. */
  private throttle(): Promise<void> {
    const next = this.chain.then(async () => {
      for (;;) {
        const t = this.now();
        while (this.sent.length && t - this.sent[0] >= 60_000) this.sent.shift();
        if (this.sent.length < this.perMinute) { this.sent.push(t); return; }
        await this.sleep(60_000 - (t - this.sent[0]) + 5);
      }
    });
    this.chain = next.catch(() => {});
    return next;
  }
}

/** Build a client from the repo .env / process env. Throws with a plain message when the key is missing. */
export function clientFromEnv(envFile?: string, overrides: Partial<ClientOptions> = {}): CoinGeckoClient {
  if (envFile && existsSync(envFile)) process.loadEnvFile(envFile);
  const key = (process.env.COINGECKO_API_KEY ?? "").trim();
  if (!key) throw new Error("COINGECKO_API_KEY is not set (add it to .env)");
  const plan = (process.env.COINGECKO_PLAN ?? "pro").trim() === "demo" ? "demo" : "pro";
  return new CoinGeckoClient({ apiKey: key, plan, ...overrides });
}
