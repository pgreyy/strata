// Server-rendered page. All round data is in the first HTML; app.js only adds the wallet and live countdowns.
import type { PageState, RoundView, TeamView } from "./state.ts";

/** v: short content hash per static file, added to its URL so a deploy is never hidden behind a cached copy. */
export type Site = { url: string; title: string; description: string; v: Record<string, string> };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
function left(t: number, now: number) {
  const s = Math.max(0, t - now), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`;
}
const explorer = (s: PageState, kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}${s.cluster === "mainnet" ? "" : `?cluster=${s.cluster}`}`;

/** Player count without the house entry, plus a "house" label when the house joined that team. */
function players(t: TeamView) {
  const n = `${t.entries} ${t.entries === 1 ? "player" : "players"}`;
  return t.house ? `${n} + house` : n;
}

function assets(r: RoundView, i: number) {
  return r.teams[i].assets.map((a) => `<span title="${esc(a.name)}">${esc(a.symbol)} <small>${a.weightPct}%</small></span>`).join(" ");
}

function openSection(s: PageState) {
  const r = s.open;
  if (!r) return `<section id="open"><h2>Next round</h2><p class="muted">The next round opens in a moment. This page refreshes itself.</p></section>`;
  const total = r.teams.reduce((a, t) => a + t.pool, 0);
  return `<section id="open" data-round="${r.id}">
<h2>Pick a team <span class="when">Entries close in <b data-until="${r.startTs}">${left(r.startTs, s.now)}</b></span></h2>
<p class="muted">Round ${esc(r.id)} races ${utc(r.startTs)} to ${utc(r.endTs)}. ${num(total)} points entered.</p>
<ol class="teams">${r.teams.map((t) => `
<li class="team t${t.idx}">
 <div class="row"><h3>${esc(t.name)}</h3><button class="join" data-team="${t.idx}">Join</button></div>
 <p class="blurb">${esc(t.blurb)}</p>
 <p class="assets">${assets(r, t.idx)}</p>
 <p class="stats">Next race: ${players(t)} · ${num(t.pool)} ${t.pool === 1 ? "point" : "points"}</p>
</li>`).join("")}
</ol>
<p class="fine">One entry per wallet per round, on one team. Free play: we add 100 points to your wallet and pay the network fee.</p>
</section>`;
}

function racingSection(s: PageState) {
  const r = s.racing;
  if (!r) return "";
  const rows = [...r.teams].sort((a, b) => (b.provisionalPct ?? -1e9) - (a.provisionalPct ?? -1e9));
  const max = Math.max(0.01, ...rows.map((t) => Math.abs(t.provisionalPct ?? 0)));
  return `<section id="racing">
<h2>Racing now <span class="when">Ends in <b data-until="${r.endTs}">${left(r.endTs, s.now)}</b></span></h2>
<table class="standings"><thead><tr><th>Team</th><td></td><td class="num">Provisional</td><td class="num">Racing now</td></tr></thead><tbody>${rows.map((t) => {
    const p = t.provisionalPct;
    const w = p == null ? 0 : Math.round((Math.abs(p) / max) * 100);
    return `<tr><th>${esc(t.name)}<small>${t.assets.map((a) => esc(a.symbol)).join(" · ")}</small></th><td class="bar"><i class="${(p ?? 0) < 0 ? "neg" : "pos"}" style="width:${w}%"></i></td><td class="num ${(p ?? 0) < 0 ? "neg" : "pos"}">${p == null ? "n/a" : Math.abs(p) < 0.005 ? "0.00%" : `${p > 0 ? "+" : ""}${p.toFixed(2)}%`}</td><td class="num muted">${players(t)}</td></tr>`;
  }).join("")}</tbody></table>
<p class="fine">Provisional, from live CoinGecko prices since ${s.provisionalFrom ? utc(s.provisionalFrom) : "the start"}, scaled for each team's risk. The final score also subtracts drawdown and uses every 5-minute checkpoint.</p>
</section>`;
}

function lastSection(s: PageState, site: Site) {
  const r = s.last;
  if (!r) return `<section id="last"><h2>Last result</h2><p class="muted">No round has finished yet.</p></section>`;
  const winners = r.refund ? "No winner: entries are refunded (fewer than two teams played, or nobody backed the top team)." : `${r.winners!.map((i) => esc(r.teams[i]?.name)).join(" and ")} won ${num(r.prize ?? 0)} points.`;
  return `<section id="last">
<h2>Last result <span class="when">Round ${esc(r.id)}, ${utc(r.startTs)} to ${utc(r.endTs)}</span></h2>
<p><b>${winners}</b></p>
<table class="scores"><tbody>${r.teams.map((t) => `<tr class="${r.winners?.includes(t.idx) ? "win" : ""}"><th>${esc(t.name)}</th><td class="num">${((r.scores?.[t.idx] ?? 0) * 100).toFixed(3)}</td><td class="num muted">${players(t)} · ${num(t.pool)} pts</td></tr>`).join("")}</tbody></table>
<h3>Check it yourself</h3>
${r.settlementHash ? `<p class="check"><button class="check-result ghost" data-round="${esc(r.id)}" data-hash="${esc(r.settlementHash)}"${r.settleSig ? ` data-tx="${esc(explorer(s, "tx", r.settleSig))}"` : ""}>Check this result</button> <span class="check-out" role="status"></span></p>
<p class="fine">Runs the scoring code in your browser on every saved price and compares the fingerprint with the one on-chain.</p>` : ""}
<ol class="verify">
 <li>Draft fingerprint stored on-chain at creation: <code>${short(r.snapshotHash)}</code>. Teams and weights: <a href="/rounds/${r.id}/snapshot.json">snapshot.json</a></li>
 <li>Settlement fingerprint stored on-chain: <code>${short(r.settlementHash ?? "")}</code>. Every price used: <a href="/rounds/${r.id}/settled.json">settled.json</a>${r.settleSig ? `, <a href="${explorer(s, "tx", r.settleSig)}">settlement transaction</a>` : ""}</li>
 <li>Recompute with no API key: <code>npm run round:verify -- settled.json ${esc(r.settlementHash ?? "")}</code> prints MATCH. <code>npm run oracle -- verify --round ${esc(r.id)}</code> also compares with the program.</li>
</ol>
</section>`;
}

function howTo(s: PageState) {
  const net = s.cluster === "mainnet" ? "Connect a Solana wallet." : `Connect a Solana wallet set to ${esc(s.cluster)}.`;
  return `<section id="how">
<h2>How to play</h2>
<ol class="steps">
 <li>${net}${s.cluster === "devnet" ? `<br><small class="muted">To switch to devnet in Phantom: Settings, Developer Settings, Testnet Mode on, Solana Devnet. In Solflare: Settings, Network, Devnet.</small>` : ""}</li>
 <li>Pick one team before its race starts. It's free.</li>
 <li>Results come a few minutes after the 2-hour race ends. If your team wins, collect your points.</li>
</ol>
<details class="scoring"><summary>How scoring works</summary>
<ul>
 <li>Each team holds up to 3 assets. Jumpier assets get less weight.</li>
 <li>Price gains raise the score and the biggest drop during the race lowers it, adjusted so calm and wild teams can compete.</li>
 <li>The gain is measured at the average of the last 3 price checks (taken every 5 minutes), so a last-minute spike counts less.</li>
 <li>Fade the Crowd does well when its tokens fall. Wall Street Vault gets a small bonus if it barely dips.</li>
 <li>Highest score wins and its players split the points; tied teams share them. If fewer than two teams have entries, or nobody backed the top team, everyone gets their points back. Anyone can recheck the result.</li>
</ul>
</details>
</section>`;
}

export function renderPage(s: PageState, site: Site) {
  const net = s.cluster === "mainnet" ? "Mainnet, free play" : `${s.cluster[0].toUpperCase()}${s.cluster.slice(1)}, free play`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(site.title)}</title>
<meta name="description" content="${esc(site.description)}">
<link rel="canonical" href="${esc(site.url)}/">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(site.title)}"><meta property="og:description" content="${esc(site.description)}">
<meta property="og:url" content="${esc(site.url)}/"><meta property="og:image" content="${esc(site.url)}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(site.title)}"><meta name="twitter:description" content="${esc(site.description)}"><meta name="twitter:image" content="${esc(site.url)}/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css?v=${site.v["style.css"]}">
<script type="importmap">{"imports":{"decimal.js":"/vendor/decimal.mjs","node:crypto":"/engine/node-crypto.js"}}</script>
</head><body>
<header class="top"><a class="mark" href="/">Strata</a><span class="net">${esc(net)}</span><button id="wallet" class="wallet">Connect</button></header>
<main>
<p class="lede">Four teams of three assets, balanced for risk. Pick one before entries close. After two hours the best risk-adjusted return wins and its players split the points.</p>
<p class="fine">Watching needs no wallet: the teams, the race, past results and the replay are all below. You need a wallet only to join.</p>
${s.replayRound ? `<p class="replay-cta"><button id="replay-open" class="ghost" data-round="${esc(s.replayRound)}">Watch last race</button></p>
<dialog id="replay" class="replay" aria-label="Race replay"></dialog>` : ""}
<div id="msg" class="msg" role="status" hidden></div>
<section id="mine" hidden><h2>Your entries</h2><ul id="mine-list"></ul></section>
${howTo(s)}
${openSection(s)}
${racingSection(s)}
${lastSection(s, site)}
</main>
<footer>
<a class="cg" href="https://www.coingecko.com/en/api">Powered by CoinGecko</a>
<span>Program <a href="${explorer(s, "address", s.programId)}"><code>${short(s.programId)}</code></a></span>
<span>Strata is a free market game on Solana ${esc(s.cluster)}, using CoinGecko data. Points have no cash value.</span>
</footer>
<script>window.STRATA=${JSON.stringify({ cluster: s.cluster, open: s.open?.id ?? null, teams: s.open?.teams.map((t) => t.name) ?? [] }).replace(/</g, "\\u003c")}</script>
<script src="/vendor/web3.js" defer></script>
<script src="/app.js?v=${site.v["app.js"]}" defer></script>
<script type="module" src="/check.js?v=${site.v["check.js"]}"></script>${s.replayRound ? `
<script src="/replay.js?v=${site.v["replay.js"]}" defer></script>` : ""}
</body></html>`;
}
