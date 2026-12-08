// Solana Actions server for Strata rounds (spec section 2.5). Plain node:http, no framework.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Connection, PublicKey } from "@solana/web3.js";
import { ACTIONS_CORS_HEADERS, BLOCKCHAIN_IDS } from "@solana/actions";
import type { ActionGetResponse, ActionsJson, Action, LinkedAction, TransactionResponse, NextActionPostRequest, ActionError, ExternalLinkResponse } from "@solana/actions-spec";
import { ActionInputError, buildStakeTx, chainNow, configPda, fetchRound, fmtUsdc, makeProgram, parseUsdc, payoutMultiple, phaseOf, positionPda, type RoundView } from "./chain.ts";
import { PHASE_COPY, SQUADS, TITLE } from "./squads.ts";

export const ACTION_VERSION = "2.4";
export type ServerOptions = { rpcUrl: string; publicBaseUrl: string; cluster: "localnet" | "devnet" | "mainnet"; quickStakeUsdc?: number };

export function createActionsServer(o: ServerOptions) {
  const connection = new Connection(o.rpcUrl, "confirmed");
  const program = makeProgram(connection);
  const quick = o.quickStakeUsdc ?? 10;
  const base = o.publicBaseUrl.replace(/\/$/, "");
  const headers: Record<string, string> = { ...ACTIONS_CORS_HEADERS, "X-Action-Version": ACTION_VERSION };
  if (o.cluster !== "localnet") headers["X-Blockchain-Ids"] = BLOCKCHAIN_IDS[o.cluster];

  const send = (res: ServerResponse, status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { ...headers, "Content-Type": type, "Cache-Control": "no-store" });
    res.end(type === "application/json" ? JSON.stringify(body) : String(body));
  };
  const fail = (res: ServerResponse, status: number, message: string) => send(res, status, { message } satisfies ActionError);

  async function readJson(req: IncomingMessage): Promise<any> {
    let raw = "";
    for await (const chunk of req) { raw += chunk; if (raw.length > 10_000) throw new ActionInputError("Request body too large."); }
    try { return raw ? JSON.parse(raw) : {}; } catch { throw new ActionInputError("Request body must be JSON."); }
  }
  const parseAccount = (v: unknown) => {
    try { return new PublicKey(String(v)); } catch { throw new ActionInputError("Invalid account: expected a base58 public key."); }
  };
  const parseRoundId = (s: string) => {
    if (!/^\d{1,19}$/.test(s)) throw new ActionInputError("Invalid round id.");
    return BigInt(s);
  };
  async function protocolFeeBps(): Promise<number> {
    return (await program.account.arenaConfig.fetch(configPda())).protocolFeeBps;
  }

  async function getAction(id: bigint, r: RoundView): Promise<ActionGetResponse> {
    const now = await chainNow(connection);
    const phase = phaseOf(r, now);
    const fee = await protocolFeeBps();
    const squads = SQUADS.slice(0, r.factionCount);
    const pool = r.pools.reduce((a, b) => a + b, 0n) + r.pivotFees;
    const open = phase === "early" || phase === "pivot";
    const lines = squads.map((s, i) => `${s.callsign}: ${s.name}. ${fmtUsdc(r.pools[i])} USDC staked, about ${payoutMultiple(r, i, now, fee).toFixed(2)}x if it wins.`);
    const description = [`${PHASE_COPY[phase].label}. ${PHASE_COPY[phase].line}`, `Prize pool: ${fmtUsdc(pool)} USDC.`, ...lines].join("\n");
    const href = (q: string) => `/api/actions/round/${id}?${q}`;
    const actions: LinkedAction[] = open
      ? [
          ...squads.map((s, i): LinkedAction => ({ type: "transaction", label: `Stake ${quick} USDC on ${s.short}`, href: href(`faction=${i}&amount=${quick}`) })),
          {
            type: "transaction", label: "Back your squad", href: href("faction={faction}&amount={amount}"),
            parameters: [
              { type: "select", name: "faction", label: "Pick a squad", required: true, options: squads.map((s, i) => ({ label: s.name, value: String(i) })) },
              { type: "number", name: "amount", label: "USDC amount", required: true, min: 1, max: 10_000 },
            ],
          },
        ]
      : [];
    return {
      type: "action",
      icon: `${base}/icon.svg`,
      title: TITLE,
      description,
      label: open ? `Stake ${quick} USDC` : "Wait for next round",
      disabled: !open,
      links: { actions },
    };
  }

  async function postStake(id: bigint, url: URL, body: any): Promise<TransactionResponse> {
    const account = parseAccount(body?.account);
    const data = body?.data ?? {};
    const factionRaw = url.searchParams.get("faction") ?? data.faction;
    if (!/^\d$/.test(String(factionRaw ?? ""))) throw new ActionInputError("Pick a squad.");
    const faction = Number(factionRaw);
    const r = await fetchRound(program, id);
    if (!r) throw new ActionInputError("Round not found.");
    if (faction >= r.factionCount) throw new ActionInputError("That squad is not in this round.");
    const phase = phaseOf(r, await chainNow(connection));
    if (phase !== "early" && phase !== "pivot") throw new ActionInputError("Staking is closed for this round.");
    const amount = parseUsdc(url.searchParams.get("amount") ?? data.amount);
    const tx = await buildStakeTx(connection, program, id, account, faction, amount);
    const boost = (Number(tx.weightBps) / 10_000).toFixed(2);
    return {
      type: "transaction",
      transaction: tx.base64,
      message: `Back ${SQUADS[faction].name} with ${fmtUsdc(amount)} USDC at about ${boost}x shares.`,
      links: { next: { type: "post", href: `/api/actions/round/${id}/next?faction=${faction}` } },
    };
  }

  async function postNext(id: bigint, url: URL, body: NextActionPostRequest): Promise<Action<"action"> | Action<"completed">> {
    const account = parseAccount(body?.account);
    const sig = String(body?.signature ?? "");
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig)) throw new ActionInputError("Missing or invalid transaction signature.");
    const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (!st || st.err || !st.confirmationStatus || st.confirmationStatus === "processed") throw new ActionInputError("The stake transaction is not confirmed yet.");
    const pos = await program.account.userPosition.fetchNullable(positionPda(id, account));
    const r = await fetchRound(program, id);
    if (!pos || !r) throw new ActionInputError("No stake found for this wallet in this round.");
    const faction = Number(url.searchParams.get("faction") ?? 0);
    const squad = SQUADS[faction] ?? SQUADS[0];
    const stakes = pos.factionStakes.map((x: any) => BigInt(x.toString()));
    const mine = SQUADS.slice(0, r.factionCount).map((s, i) => (stakes[i] > 0n ? `${fmtUsdc(stakes[i])} USDC on ${s.name}` : null)).filter(Boolean).join(", ");
    return {
      type: "action",
      icon: `${base}/icon.svg`,
      title: `You backed ${squad.name}`,
      description: `Stake confirmed. Your position: ${mine}. Pivots open from hour 6 to hour 18 (one per round, up to 50%, 4% fee).`,
      label: "Stake placed",
      links: {
        actions: [
          { type: "transaction", label: `Stake ${quick} USDC more`, href: `/api/actions/round/${id}?faction=${faction}&amount=${quick}` },
          { type: "external-link", label: "Share this round", href: `/api/actions/round/${id}/share?faction=${faction}` },
        ],
      },
    };
  }

  function shareLink(id: bigint, url: URL): ExternalLinkResponse {
    const squad = SQUADS[Number(url.searchParams.get("faction") ?? 0)] ?? SQUADS[0];
    const text = `I backed ${squad.name} in Strata round ${id}. Pick your squad:`;
    const blink = `${base}/round/${id}`;
    return { type: "external-link", externalLink: `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(blink)}` };
  }

  async function roundPage(id: bigint, r: RoundView | null): Promise<string> {
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    if (!r) return `<!doctype html><html><head><title>Round not found | Strata</title><meta name="robots" content="noindex"></head><body><h1>Round ${id} not found</h1></body></html>`;
    const a = await getAction(id, r);
    const desc = esc(a.description.split("\n")[0]);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Round ${id} | ${esc(TITLE)}</title><meta name="description" content="${desc}">
<link rel="canonical" href="${base}/round/${id}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(TITLE)}: round ${id}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${base}/icon.svg"><meta property="og:url" content="${base}/round/${id}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(TITLE)}: round ${id}"><meta name="twitter:description" content="${desc}"><meta name="twitter:image" content="${base}/icon.svg">
</head><body><main><h1>${esc(TITLE)}: round ${id}</h1>${a.description.split("\n").map((l) => `<p>${esc(l)}</p>`).join("")}
<p>Open this link in a Blink-enabled client or wallet to stake. Wallet connect on this page comes in Phase 3.</p></main></body></html>`;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    const path = url.pathname;
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, headers); return res.end(); }
      if (req.method === "GET" && path === "/actions.json") {
        return send(res, 200, { rules: [{ pathPattern: "/round/*", apiPath: "/api/actions/round/*" }, { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] } satisfies ActionsJson);
      }
      if (req.method === "GET" && path === "/icon.svg") return send(res, 200, ICON_SVG, "image/svg+xml");
      if (req.method === "GET" && path === "/robots.txt") return send(res, 200, "User-agent: *\nAllow: /\n\nSitemap: " + base + "/sitemap.xml\n", "text/plain");
      if (req.method === "GET" && path === "/llms.txt") return send(res, 200, `# ${TITLE}\n\n> 24-hour squad arena on Solana. Back one of four risk-balanced squads with USDC; Solana Actions under /api/actions/.\n\n- [Actions rules](${base}/actions.json)\n`, "text/plain");
      if (req.method === "GET" && path === "/sitemap.xml") return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/round/1</loc></url></urlset>`, "application/xml");

      let m = path.match(/^\/round\/([^/]+)$/);
      if (req.method === "GET" && m) { const id = parseRoundId(m[1]); return send(res, 200, await roundPage(id, await fetchRound(program, id)), "text/html; charset=utf-8"); }

      m = path.match(/^\/api\/actions\/round\/([^/]+)(\/next|\/share)?$/);
      if (m) {
        const id = parseRoundId(m[1]);
        if (req.method === "GET" && !m[2]) {
          const r = await fetchRound(program, id);
          return r ? send(res, 200, await getAction(id, r)) : fail(res, 404, "Round not found.");
        }
        if (req.method === "POST" && !m[2]) return send(res, 200, await postStake(id, url, await readJson(req)));
        if (req.method === "POST" && m[2] === "/next") return send(res, 200, await postNext(id, url, await readJson(req)));
        if (req.method === "POST" && m[2] === "/share") { await readJson(req); return send(res, 200, shareLink(id, url)); }
      }
      return fail(res, 404, "Not found.");
    } catch (e) {
      if (e instanceof ActionInputError) return fail(res, 400, e.message);
      console.error(e);
      return fail(res, 500, "Something went wrong building this action. Try again.");
    }
  });
  return server;
}

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><rect width="600" height="600" fill="#0b1020"/><g fill="none" stroke-width="28"><path d="M90 420h420" stroke="#f2c14e"/><path d="M90 330h420" stroke="#4ecdc4"/><path d="M90 240h420" stroke="#9b5de5"/><path d="M90 150h420" stroke="#f15bb5"/></g><text x="300" y="540" fill="#ffffff" font-family="Helvetica,Arial,sans-serif" font-size="64" font-weight="700" text-anchor="middle">STRATA</text></svg>`;
