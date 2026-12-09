// Strata web: one server-rendered page plus a small JSON API for sponsored free play.
//   node apps/web/src/server.ts [--mainnet]
// Env (or .env): STRATA_RPC_URL / STRATA_MAINNET_RPC_URL, STRATA_SPONSOR_KEYPAIR, STRATA_ROUNDS_DIR (shared with the
// round runner), STRATA_DAILY_SOL_CAP (default 0.5), STRATA_SITE_URL, PORT (default 8787), COINGECKO_API_KEY.
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PublicKey } from "@solana/web3.js";
import { clientFromEnv, type CoinGeckoClient } from "@strata/data";
import { ArenaClient, FreePlay, RpcChain, RoundStore, SpendLedger, SpendCapError, UnknownTransactionError, clusterOf, loadStrataEnv, readKeypair, rpcUrl } from "@strata/oracle";
import { StateSource } from "./state.ts";
import type { Site } from "./ui/format.ts";
import { HomePage } from "./ui/home.ts";
import { MethodPage, NotFoundPage } from "./ui/method.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..");
const PUB = join(HERE, "..", "public");
loadStrataEnv(join(ROOT, ".env"));
const mainnet = process.argv.includes("--mainnet");
const chain = RpcChain.fromUrl(rpcUrl(mainnet));
const cluster = await clusterOf(chain.connection, mainnet);
const arena = new ArenaClient(chain);
const cfg = await arena.config();
if (!cfg) throw new Error(`arena config is not initialized on ${cluster}`);
const store = new RoundStore(resolve(ROOT, process.env.STRATA_ROUNDS_DIR ?? ".rounds", cluster));
let cg: CoinGeckoClient | null = null;
try { cg = clientFromEnv(join(ROOT, ".env"), { perMinute: 60 }); } catch { console.log("no CoinGecko key: provisional standings off"); }
const sponsor = readKeypair(resolve(ROOT, process.env.STRATA_SPONSOR_KEYPAIR ?? ".keys/sponsor.json"));
const capLamports = Math.round(Number(process.env.STRATA_DAILY_SOL_CAP ?? "0.5") * 1e9);
const freeplay = new FreePlay({ arena, chain, sponsor, stakeMint: cfg.stakeMint, ledger: new SpendLedger(join(store.dir, "spend.json"), capLamports) });
const state = new StateSource({ arena, store, cg, cluster });
const site: Site = {
  url: (process.env.STRATA_SITE_URL ?? "https://strata.greyy.cc").replace(/\/$/, ""),
  title: "Strata: four teams, two hours, winners take the points",
  v: Object.fromEntries(["tokens.css", "components.css", "site.css", "app.js", "replay.js", "check.js"].map((f) => [f, createHash("sha256").update(readFileSync(join(PUB, f))).digest("hex").slice(0, 10)])),
  description: "Pick one of four risk-balanced teams of Solana tokens and tokenized stocks. After two hours the best risk-adjusted return wins and its players split the points. Free play on Solana, priced by CoinGecko, verifiable by anyone.",
};
// The scoring engine's own modules, served to the browser with type annotations removed (no other change), so the
// page can recompute a settlement fingerprint with the same code that settled the round.
const ENGINE_SRC = join(ROOT, "packages", "engine", "src");
const engineJs = new Map(readdirSync(ENGINE_SRC).filter((f) => f.endsWith(".ts")).map((f) => [f, stripTypeScriptTypes(readFileSync(join(ENGINE_SRC, f), "utf8"))]));
const decimalMjs = join(dirname(createRequire(import.meta.url).resolve("decimal.js")), "decimal.mjs");
const web3Path = (() => { const d = dirname(createRequire(import.meta.url).resolve("@solana/web3.js/package.json")); return [join(d, "lib", "index.iife.min.js"), join(d, "lib", "index.iife.js")].find(existsSync)!; })();

// per-IP limit on transaction building and submission
const hits = new Map<string, number[]>();
function limited(ip: string, max = 30, windowMs = 600_000) {
  const now = Date.now(), h = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
  h.push(now); hits.set(ip, h);
  return h.length > max;
}
const ipOf = (req: IncomingMessage) => String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "?");

function send(res: ServerResponse, code: number, body: string | Buffer, type: string, cache = "no-store") {
  res.writeHead(code, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
  res.end(body);
}
const json = (res: ServerResponse, code: number, v: unknown) => send(res, code, JSON.stringify(v), "application/json; charset=utf-8");
async function body(req: IncomingMessage): Promise<any> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) { size += c.length; if (size > 16_384) throw new Error("request too large"); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
const pubkey = (s: unknown) => { try { return new PublicKey(String(s)); } catch { throw new Error("invalid wallet address"); } };

const STATIC: Record<string, [string, string, string]> = {
  "/tokens.css": ["tokens.css", "text/css; charset=utf-8", "public, max-age=300"],
  "/components.css": ["components.css", "text/css; charset=utf-8", "public, max-age=300"],
  "/site.css": ["site.css", "text/css; charset=utf-8", "public, max-age=300"],
  "/vendor/fa/css/fontawesome.min.css": ["vendor/fa/css/fontawesome.min.css", "text/css; charset=utf-8", "public, max-age=86400"],
  "/vendor/fa/css/solid.min.css": ["vendor/fa/css/solid.min.css", "text/css; charset=utf-8", "public, max-age=86400"],
  "/vendor/fa/webfonts/fa-solid-900.woff2": ["vendor/fa/webfonts/fa-solid-900.woff2", "font/woff2", "public, max-age=604800"],
  "/vendor/fa/webfonts/fa-solid-900.ttf": ["vendor/fa/webfonts/fa-solid-900.ttf", "font/ttf", "public, max-age=604800"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8", "public, max-age=300"],
  "/replay.js": ["replay.js", "text/javascript; charset=utf-8", "public, max-age=300"],
  "/check.js": ["check.js", "text/javascript; charset=utf-8", "public, max-age=300"],
  "/engine/node-crypto.js": ["sha256.js", "text/javascript; charset=utf-8", "public, max-age=3600"],
  "/og.png": ["og.png", "image/png", "public, max-age=86400"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml", "public, max-age=86400"],
};
const AI_BOTS = ["GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "PerplexityBot", "Google-Extended", "CCBot", "Applebot-Extended", "Bytespider", "Amazonbot", "meta-externalagent"];

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  if (req.method === "GET") {
    if (p === "/") return send(res, 200, HomePage(await state.get(), site), "text/html; charset=utf-8", "public, max-age=10");
    if (p === "/method") { const st = await state.get(); return send(res, 200, MethodPage(site, { cluster, programId: st.programId, replay: st.replay }), "text/html; charset=utf-8", "public, max-age=60"); }
    if (p === "/api/state") return json(res, 200, await state.get());
    if (p === "/api/replay") { const r = await state.replay(); return r ? json(res, 200, r) : json(res, 404, { error: "no settled round with a winner yet" }); }
    if (p === "/api/me") return json(res, 200, { entries: await state.me(pubkey(url.searchParams.get("wallet"))) });
    if (p === "/vendor/web3.js") return send(res, 200, readFileSync(web3Path), "text/javascript; charset=utf-8", "public, max-age=86400");
    if (p === "/vendor/decimal.mjs") return send(res, 200, readFileSync(decimalMjs), "text/javascript; charset=utf-8", "public, max-age=86400");
    const em = /^\/engine\/([a-z]+\.ts)$/.exec(p);
    if (em && engineJs.has(em[1])) return send(res, 200, engineJs.get(em[1])!, "text/javascript; charset=utf-8", "public, max-age=300");
    if (STATIC[p]) { const [f, t, c] = STATIC[p]; return send(res, 200, readFileSync(join(PUB, f)), t, c); }
    const m = /^\/rounds\/(\d{1,20})\/(snapshot|settled)\.json$/.exec(p);
    if (m) {
      const f = join(store.dir, m[1], `${m[2]}.json`);
      return existsSync(f) ? send(res, 200, readFileSync(f), "application/json; charset=utf-8", "public, max-age=60") : json(res, 404, { error: "not published" });
    }
    if (p === "/robots.txt") return send(res, 200, ["User-agent: *", "Allow: /", "", ...AI_BOTS.flatMap((b) => [`User-agent: ${b}`, "Allow: /", ""]), `Sitemap: ${site.url}/sitemap.xml`].join("\n"), "text/plain; charset=utf-8", "public, max-age=3600");
    if (p === "/sitemap.xml") return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site.url}/</loc><changefreq>hourly</changefreq></url><url><loc>${site.url}/method</loc><changefreq>weekly</changefreq></url></urlset>\n`, "application/xml", "public, max-age=3600");
    if (p === "/llms.txt") return send(res, 200, llms(), "text/plain; charset=utf-8", "public, max-age=3600");
    if (p === "/healthz") return json(res, 200, { ok: true, cluster });
    return send(res, 404, NotFoundPage(site, { cluster, programId: arena.programId.toBase58() }), "text/html; charset=utf-8");
  }
  if (req.method === "POST" && p.startsWith("/api/")) {
    if (limited(ipOf(req))) return json(res, 429, { error: "Too many requests. Try again in a few minutes." });
    const b = await body(req);
    if (p === "/api/join") {
      const s = await state.get();
      if (!s.open || String(b.round) !== s.open.id) return json(res, 409, { error: "Entries for that round are closed. Reload for the next one." });
      const team = Number(b.team);
      if (!Number.isInteger(team) || team < 0 || team >= s.open.teams.length) return json(res, 400, { error: "unknown team" });
      const user = pubkey(b.wallet);
      if (await arena.position(BigInt(s.open.id), user)) return json(res, 409, { error: "This wallet already joined this round." });
      return json(res, 200, { tx: await freeplay.buildJoin(user, BigInt(s.open.id), team) });
    }
    if (p === "/api/collect") {
      if (!/^\d{1,20}$/.test(String(b.round))) return json(res, 400, { error: "bad round" });
      const user = pubkey(b.wallet), id = BigInt(b.round);
      const pos = await arena.position(id, user), r = await arena.round(id);
      if (!pos || !r || pos.claimed) return json(res, 409, { error: "Nothing to collect." });
      if (r.status === "settled" && !(r.winningFactionsMask & (1 << pos.faction))) return json(res, 409, { error: "That entry did not win." });
      if (r.status === "open") return json(res, 409, { error: "That round has not been settled yet." });
      return json(res, 200, { tx: await freeplay.buildCollect(user, id) });
    }
    if (p === "/api/submit") {
      if (typeof b.tx !== "string") return json(res, 400, { error: "missing transaction" });
      const r = await freeplay.submit(b.tx);
      console.log(`${new Date().toISOString()} ${r.kind} ${r.signature} ${r.lamports} lamports`);
      return json(res, 200, { signature: r.signature });
    }
  }
  return send(res, 405, "Method not allowed", "text/plain; charset=utf-8");
}

function llms() {
  return `# Strata

> ${site.description}

Strata runs back-to-back two-hour rounds on Solana. Each round has four teams of three assets drafted from CoinGecko data:
Wall Street Vault (tokenized stocks, ETFs, gold), Trend Leaders (mid-cap Solana momentum), Micro-Cap Pack (busy small-cap
Solana tokens) and Fade the Crowd (top gainers, scored in reverse). Asset weights equalize risk inside a team, and each
team's score is scaled to the same volatility target, so no team is favored. A player picks one team per round before
entries close; after two hours the team with the best score (return minus half its drawdown) wins, and its players
split the points, pro rata. Free play uses points with no cash value; the site pays network fees.

Every round stores two SHA-256 fingerprints on-chain: the draft (teams, weights, risk scales, config) at creation and the
settlement (every price used, guards, scores) at settlement. Anyone can recompute the scores from the published files.

- Page: ${site.url}/
- How it works: ${site.url}/method
- Live state (JSON): ${site.url}/api/state
- Published round files: ${site.url}/rounds/<round id>/snapshot.json and settled.json
- Program on Solana ${cluster}: ${cfg!.stakeMint ? arena.programId.toBase58() : ""}
- Price data: CoinGecko API (onchain pools, OHLCV, coin market charts)
`;
}

// keep state warm so each round's provisional baseline is taken right after its start
setInterval(() => { state.get().catch(() => {}); }, 30_000);

const port = Number(process.env.PORT ?? 8787);
createServer((req, res) => {
  handle(req, res).catch((e: any) => {
    const code = e instanceof SpendCapError ? 503 : e instanceof UnknownTransactionError ? 400 : /invalid wallet|too large|JSON/.test(e.message) ? 400 : 500;
    if (code === 500) console.error(new Date().toISOString(), e.message, e.logs?.slice(-3) ?? "");
    const friendly = /already in use/.test(`${e.message} ${(e.logs ?? []).join(" ")}`) ? "This wallet already joined this round." : /EntriesClosed/.test((e.logs ?? []).join(" ")) ? "Entries just closed." : e.message;
    if (!res.headersSent) json(res, code, { error: code === 500 && friendly === e.message ? "Something went wrong. Try again." : friendly });
  });
}).listen(port, () => console.log(`strata web on :${port} (${cluster}, program ${arena.programId.toBase58()}, sponsor cap ${capLamports / 1e9} SOL/day)`));
