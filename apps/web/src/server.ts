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
import { ArenaClient, FreePlay, pda, RpcChain, RoundStore, SpendLedger, SpendCapError, UnknownTransactionError, clusterOf, loadStrataEnv, readKeypair, rpcUrl } from "@strata/oracle";
import { StateSource, roundNo } from "./state.ts";
import type { Site } from "./ui/format.ts";
import { COPY } from "./ui/copy.ts";
import { ArenaPage } from "./ui/arena.ts";
import { ReplayPage } from "./ui/replay-page.ts";
import { ProofsPage } from "./ui/proofs-table.ts";
import { PositionsPage } from "./ui/positions-page.ts";
import { EXAMPLE_ROUND, NotFoundPage, RulesPage } from "./ui/rules-page.ts";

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
  v: Object.fromEntries(["tokens.css", "site.css", "app.js", "replay.js", "check.js"].map((f) => [f, createHash("sha256").update(readFileSync(join(PUB, f))).digest("hex").slice(0, 10)])),
};
const DESCRIPTION = "Pick one of four risk-balanced teams of Solana tokens and tokenized stocks. After two hours the best risk-adjusted score wins and its players split the points. Free points on Solana devnet, priced by CoinGecko, verifiable by anyone.";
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
  "/site.css": ["site.css", "text/css; charset=utf-8", "public, max-age=300"],
  "/vendor/fa/css/fontawesome.min.css": ["vendor/fa/css/fontawesome.min.css", "text/css; charset=utf-8", "public, max-age=86400"],
  "/vendor/fa/css/solid.min.css": ["vendor/fa/css/solid.min.css", "text/css; charset=utf-8", "public, max-age=86400"],
  "/vendor/fa/webfonts/fa-solid-900.woff2": ["vendor/fa/webfonts/fa-solid-900.woff2", "font/woff2", "public, max-age=604800"],
  "/vendor/fa/webfonts/fa-solid-900.ttf": ["vendor/fa/webfonts/fa-solid-900.ttf", "font/ttf", "public, max-age=604800"],
  "/vendor/fa/webfonts/fa-brands-400.woff2": ["vendor/fa/webfonts/fa-brands-400.woff2", "font/woff2", "public, max-age=604800"],
  ...Object.fromEntries(readdirSync(join(PUB, "vendor", "fonts")).filter((f) => f.endsWith(".woff2")).map((f) => [`/vendor/fonts/${f}`, [`vendor/fonts/${f}`, "font/woff2", "public, max-age=604800"]])),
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
    const html = (body: string, cache = "public, max-age=10", code = 200) => send(res, code, body, "text/html; charset=utf-8", cache);
    const programId = arena.programId.toBase58();
    if (p === "/") return html(ArenaPage(await state.get(), site));
    if (p === "/replay") {
      const want = url.searchParams.get("round");
      const latest = await state.replay();
      const r = want && /^\d{1,20}$/.test(want) && want !== latest?.roundId ? await state.replayFor(want) : latest;
      if (want && !r) return html(NotFoundPage(site, { cluster, programId }), "no-store", 404);
      const assets = r ? (store.draft(r.roundId)?.snapshot.squads ?? []).map((sq) => sq.assets.map((a) => a.symbol.split("/")[0])) : [];
      return html(ReplayPage(site, { cluster, programId, rounds: await state.replayList(), replay: r, latest: !!r && r.roundId === latest?.roundId, assets, mddMode: state.config()?.mddMode ?? "scaled", autoplay: url.searchParams.get("play") === "1" }), "public, max-age=30");
    }
    if (p === "/positions") return html(PositionsPage(site, { cluster, programId }), "public, max-age=60");
    if (p === "/proofs") return html(ProofsPage(site, { cluster, programId, rows: await state.proofs(), page: Number(url.searchParams.get("page") ?? 1) }), "public, max-age=30");
    if (p === "/rules") return html(RulesPage(site, { cluster, programId, config: state.config(), example: (await state.replayFor(EXAMPLE_ROUND).catch(() => null)) ?? (await state.replay()) }), "public, max-age=60");
    if (p === "/method") { res.writeHead(301, { location: "/rules" }); return res.end(); }
    if (p === "/api/state") return json(res, 200, await state.get());
    if (p === "/api/replay") { const r = await state.replay(); return r ? json(res, 200, r) : json(res, 404, { error: "no settled round with a winner yet" }); }
    if (p === "/api/me") {
      const w = pubkey(url.searchParams.get("wallet"));
      const [entries, bal, claim, prog] = await Promise.all([state.me(w), pointsOf(w), arena.playClaim(w), arena.progression(w)]);
      return json(res, 200, { entries, points: bal.ui, stakeable: Number(bal.raw / POINT), claimed: !!claim, wins: prog ? prog.totalWins : 0 });
    }
    if (p === "/api/positions") return json(res, 200, await positions(pubkey(url.searchParams.get("wallet"))));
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
    if (p === "/sitemap.xml") return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site.url}/</loc><changefreq>hourly</changefreq></url><url><loc>${site.url}/replay</loc><changefreq>hourly</changefreq></url><url><loc>${site.url}/proofs</loc><changefreq>hourly</changefreq></url><url><loc>${site.url}/positions</loc><changefreq>weekly</changefreq></url><url><loc>${site.url}/rules</loc><changefreq>weekly</changefreq></url></urlset>\n`, "application/xml", "public, max-age=3600");
    if (p === "/llms.txt") return send(res, 200, llms(), "text/plain; charset=utf-8", "public, max-age=3600");
    if (p === "/healthz") return json(res, 200, { ok: true, cluster });
    return html(NotFoundPage(site, { cluster, programId }), "no-store", 404);
  }
  if (req.method === "POST" && p.startsWith("/api/")) {
    if (limited(ipOf(req))) return json(res, 429, { error: "Too many requests. Try again in a few minutes." });
    const b = await body(req);
    if (p === "/api/claim") {
      const user = pubkey(b.wallet);
      const who = short(user);
      if (await arena.playClaim(user)) { console.log(`${new Date().toISOString()} claim request ${who}: already claimed`); return json(res, 409, { error: COPY.points.already }); }
      const tx = await freeplay.buildClaim(user);
      console.log(`${new Date().toISOString()} claim request ${who}: built`);
      return json(res, 200, { tx });
    }
    if (p === "/api/stake") {
      const user = pubkey(b.wallet);
      const tag = `${new Date().toISOString()} stake request ${short(user)} team ${b.team} amount ${b.amount}`;
      const refuse = (code: number, error: string) => { console.log(`${tag}: refused, ${error}`); return json(res, code, { error }); };
      const s = await state.get();
      if (!s.open || String(b.round) !== s.open.id) return refuse(409, "Entries for that round are closed. Reload for the next one.");
      if (!s.open.custom) return refuse(409, "This round opened before custom stakes. Wait for the next round.");
      const team = Number(b.team);
      if (!Number.isInteger(team) || team < 0 || team >= s.open.teams.length) return refuse(400, "unknown team");
      const amount = Number(b.amount);
      if (!Number.isSafeInteger(amount) || amount < 1) return refuse(400, "Stake at least 1 point, in whole points.");
      if (await arena.position(BigInt(s.open.id), user)) return refuse(409, "This wallet already staked in this round.");
      const bal = await pointsOf(user);
      if (BigInt(amount) * POINT > bal.raw) return refuse(400, `You have ${Number(bal.raw / POINT)} whole points; stake at most that.`);
      const tx = await freeplay.buildStake(user, BigInt(s.open.id), team, BigInt(amount) * POINT);
      console.log(`${tag}: built`);
      return json(res, 200, { tx });
    }
    if (p === "/api/add") {
      // add whole points to this wallet's existing stake in the open round; the team is the one already backed
      const user = pubkey(b.wallet);
      const tag = `${new Date().toISOString()} add request ${short(user)} amount ${b.amount}`;
      const refuse = (code: number, error: string) => { console.log(`${tag}: refused, ${error}`); return json(res, code, { error }); };
      const s = await state.get();
      if (!s.open || String(b.round) !== s.open.id) return refuse(409, "Entries for that round are closed. Reload for the next one.");
      if (!s.open.custom) return refuse(409, "This round opened before custom stakes.");
      const amount = Number(b.amount);
      if (!Number.isSafeInteger(amount) || amount < 1) return refuse(400, "Top up at least 1 point, in whole points.");
      const pos = await arena.position(BigInt(s.open.id), user);
      if (!pos) return refuse(409, "This wallet has no stake in this round yet. Pick a team first.");
      const bal = await pointsOf(user);
      if (BigInt(amount) * POINT > bal.raw) return refuse(400, `You have ${Number(bal.raw / POINT)} whole points; top up at most that.`);
      const tx = await freeplay.buildAdd(user, BigInt(s.open.id), BigInt(amount) * POINT);
      console.log(`${tag} team ${pos.faction}: built`);
      return json(res, 200, { tx });
    }
    if (p === "/api/move") {
      // one move per position in a version 2 round, from checkpoint 6 to 18: at most half the points on the source team
      const user = pubkey(b.wallet);
      const tag = `${new Date().toISOString()} move request ${short(user)} round ${b.round} ${b.from}->${b.to} amount ${b.amount}`;
      const refuse = (code: number, error: string) => { console.log(`${tag}: refused, ${error}`); return json(res, code, { error }); };
      if (!/^\d{1,20}$/.test(String(b.round))) return refuse(400, "bad round");
      const id = BigInt(b.round), r = await arena.round(id), pos = r ? await arena.position(id, user) : null;
      if (!r || r.version !== 2) return refuse(409, "Moves exist only in rounds with the early boost.");
      if (!pos) return refuse(409, "This wallet has no points in that round.");
      const now = Math.floor(Date.now() / 1000), c = r.cadenceSec;
      if (r.status !== "open" || now < r.startTs + 6 * c || now >= r.startTs + 18 * c) return refuse(409, "The move window is closed. It runs from checkpoint 6 to checkpoint 18 of the race.");
      if (pos.moved) return refuse(409, "This position has already used its one move.");
      const from = Number(b.from), to = Number(b.to), amount = Number(b.amount);
      if (![from, to].every((x) => Number.isInteger(x) && x >= 0 && x < r.factionCount) || from === to) return refuse(400, "Pick two different teams.");
      if (pos.stakes[from] <= 0n) return refuse(400, "There are no points on that team to move.");
      if (!Number.isSafeInteger(amount) || amount < 1) return refuse(400, "Move at least 1 point, in whole points.");
      const max = (pos.stakes[from] * 5_000n) / 10_000n;
      if (BigInt(amount) * POINT > max) return refuse(400, `You can move at most ${Number(max / POINT)} whole points (half the points on that team).`);
      const tx = await freeplay.buildMove(user, id, from, to, BigInt(amount) * POINT);
      console.log(`${tag}: built`);
      return json(res, 200, { tx });
    }
    if (p === "/api/log") {
      // a failure raised inside the wallet (the server never saw the transaction): one short, cleaned line
      const kind = b.kind === "claim" ? "claim" : "join";
      const reason = String(b.reason ?? "").replace(/[^\x20-\x7e]/g, "?").slice(0, 160);
      const code = /^-?\d{1,6}$/.test(String(b.code)) ? ` (code ${b.code})` : "";
      console.log(`${new Date().toISOString()} ${kind} failed in wallet ${short(pubkey(b.wallet))}: ${reason}${code}`);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/collect") {
      if (!/^\d{1,20}$/.test(String(b.round))) return json(res, 400, { error: "bad round" });
      const user = pubkey(b.wallet), id = BigInt(b.round);
      const pos = await arena.position(id, user), r = await arena.round(id);
      if (!pos || !r || pos.claimed) return json(res, 409, { error: "Nothing to collect." });
      if (r.status === "settled" && !pos.shares.some((x, k) => x > 0n && r.winningFactionsMask & (1 << k))) return json(res, 409, { error: "That entry did not win." });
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

/** Points (the arena's token) held by a wallet, summed over its token accounts for the points mint. Only the
 *  associated account can be staked, so `raw` counts that one; `ui` is the total for display. */
const POINT = 1_000_000n;
const short = (k: PublicKey) => `${k.toBase58().slice(0, 4)}...${k.toBase58().slice(-4)}`;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const getAssociatedTokenAddressSync = (mint: PublicKey, owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
async function pointsOf(w: PublicKey): Promise<{ ui: number; raw: bigint }> {
  const r = await chain.connection.getParsedTokenAccountsByOwner(w, { mint: cfg!.stakeMint });
  const ata = getAssociatedTokenAddressSync(cfg!.stakeMint, w).toBase58();
  return {
    ui: r.value.reduce((a, x) => a + Number(x.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0),
    raw: r.value.filter((x) => x.pubkey.toBase58() === ata).reduce((a, x) => a + BigInt(x.account.data.parsed?.info?.tokenAmount?.amount ?? 0), 0n),
  };
}

/** Every position a wallet holds, newest round first, read in one batch from chain (both round layouts). Stakes and
 *  teams come from the position; the result from the round account (which the program fixed from the posted scores);
 *  the payout with the program's own formula, only once settled: version 2, all points x my winning shares / winning
 *  shares; version 1, prize x stake / winning pool; rounded down. Nothing is estimated. For a version 2 round still in
 *  play the round's pools and shares come along, so the move sheet can show the effect of a move. */
async function positions(w: PublicKey) {
  const ids = store.ids();
  const keys = ids.flatMap((id) => [pda.position(BigInt(id), w, arena.programId), pda.position2(BigInt(id), w, arena.programId)]);
  const infos: (import("@solana/web3.js").AccountInfo<Buffer> | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) infos.push(...(await chain.connection.getMultipleAccountsInfo(keys.slice(i, i + 100))));
  const now = Math.floor(Date.now() / 1000);
  const pts = (x: bigint) => Number(x) / 1e6;
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    const v1 = infos[2 * i], v2 = infos[2 * i + 1];
    if (!v1 && !v2) continue;
    const pos = arena.decodePosition((v2 ?? v1)!.data, v2 ? 2 : 1);
    const r = await arena.round(BigInt(ids[i]));
    if (!r || r.version !== pos.version) continue;
    const n = r.factionCount, mask = r.winningFactionsMask;
    let status: "open" | "racing" | "settling" | "won" | "lost" | "refunded", payout: bigint | null = null;
    if (r.status === "settled") {
      const mine = pos.shares.reduce((a, x, k) => (k < n && mask & (1 << k) ? a + x : a), 0n);
      status = mine > 0n ? "won" : "lost";
      payout = mine > 0n && r.winningShares > 0n ? (r.prize * mine) / r.winningShares : 0n;
    } else if (r.status === "cancelledRefundable") { status = "refunded"; payout = pos.deposited; }
    else status = now < r.startTs ? "open" : now < r.endTs ? "racing" : "settling";
    const moveOpen = r.startTs + 6 * r.cadenceSec, moveClose = r.startTs + 18 * r.cadenceSec;
    const teams = pos.stakes.map((x, k) => ({ team: k, stake: pts(x), shares: pts(pos.shares[k]) })).filter((t) => t.stake > 0);
    out.push({
      id: ids[i], no: roundNo(store, ids[i]), version: r.version, team: pos.faction, teams, stake: pts(pos.amount), deposited: pts(pos.deposited),
      status, payout: payout === null ? null : pts(payout), claimed: pos.claimed, moved: pos.moved,
      collectable: !pos.claimed && (status === "won" || status === "refunded"),
      movable: r.version === 2 && r.status === "open" && !pos.moved && now >= moveOpen && now < moveClose,
      move: r.version === 2 && r.status === "open" ? {
        open: moveOpen, close: moveClose, pools: r.factionPools.slice(0, n).map(pts), shares: r.factionShares.slice(0, n).map(pts),
        total: pts(r.factionPools.slice(0, n).reduce((a, x) => a + x, 0n) + r.moveFees),
      } : null,
    });
  }
  const prog = await arena.progression(w);
  return { positions: out, wins: prog ? prog.totalWins : 0 };
}

function llms() {
  return `# Strata

> ${DESCRIPTION}

Strata runs back-to-back two-hour rounds on Solana. Each round has four teams of up to three assets drafted from CoinGecko
data: Vault (tokenized stocks, ETFs, gold), Trend (mid-cap Solana momentum), Micro (busy small-cap Solana tokens) and Fade
(top gainers, scored in reverse). Asset weights equalize risk inside a team, and each
team's score is scaled to the same volatility target, so no team is favored. A player picks one team per round before
entries close; after two hours the team with the best score (return minus half its drawdown) wins, and its players
split the points, pro rata. Each wallet can claim 500 free play points once and stake any amount of them on one team per
round. Play points have no cash value and cannot be withdrawn; the site pays network fees.

Every round stores two SHA-256 fingerprints on-chain: the draft (teams, weights, risk scales, config) at creation and the
settlement (every price used, guards, scores) at settlement. Anyone can recompute the scores from the published files.

- Live arena: ${site.url}/
- Race replay (latest, or ?round=<round id>): ${site.url}/replay
- Settled rounds and proofs: ${site.url}/proofs
- Rules and scoring: ${site.url}/rules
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
    if (e instanceof UnknownTransactionError) console.log(`${new Date().toISOString()} refused submit: ${e.reason}`);
    else if (code !== 500 && req.method === "POST") console.log(`${new Date().toISOString()} ${req.url} ${code}: ${e.message}`);
    const friendly = /already in use/.test(`${e.message} ${(e.logs ?? []).join(" ")}`) ? "This wallet already joined this round." : /EntriesClosed/.test((e.logs ?? []).join(" ")) ? "Entries just closed." : e.message;
    if (!res.headersSent) json(res, code, { error: code === 500 && friendly === e.message ? "Something went wrong. Try again." : friendly });
  });
}).listen(port, () => console.log(`strata web on :${port} (${cluster}, program ${arena.programId.toBase58()}, sponsor cap ${capLamports / 1e9} SOL/day)`));
