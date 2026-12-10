// Rules & Scoring: two cards. Left: the formula (read from the engine config of the newest draft), a plain explanation
// and the README's worked example computed from that round's settled.json. Right: the rules. Below: the rest of the
// former method page (round life, draft rules, missing prices and delistings, ties, oracle and program, limits, verify).
import type { Replay } from "../replay.ts";
import type { ConfigView } from "../state.ts";
import { PAGES, RULES, TEAMS, TERM, type RulesValues } from "./copy.ts";
import { esc, icon, score2, type Site } from "./format.ts";
import { Layout } from "./layout.ts";

/** The README's worked example round. */
export const EXAMPLE_ROUND = "179684550000300";

function values(c: ConfigView | null): RulesValues {
  const p = (s: string | number, d = 3) => `${(Number(s) * 100).toFixed(d).replace(/0+$/, "").replace(/\.$/, "")}%`;
  return {
    lambda: c?.lambdaDd ?? "0.5", twapN: c?.twapCheckpoints ?? 3,
    vaultBonusPct: c ? p(c.vaultBonus) : "n/a", vaultBonusMaxMddPct: c ? p(c.vaultBonusMaxMdd) : "n/a",
    dropPct: c ? `${c.liquidityDropBps / 100}%` : "35%", rMaxPct: c ? `${c.rMaxBps / 100}%` : "35%", basisPct: c ? `${c.basisBandBps / 100}%` : "2%",
  };
}

function example(r: Replay | null) {
  if (!r) return `<p>A worked example appears here once a race with a winner has settled.</p>`;
  const i = r.winners[0], x = r.results[i];
  const ret = Number(x.twapReturn) * 100, dd = Number(x.mdd) * 100, k = Number(x.kappa), b = Number(x.bonus) * 100;
  return `<div class="readout example">
<p class="readout-title">Worked example: Round <span class="num">${esc(r.roundId)}</span>, from its <a href="/rounds/${esc(r.roundId)}/settled.json">settled.json</a></p>
<p>${esc(r.teams[i])}: return <span class="num">${ret.toFixed(4)}%</span>, max drawdown <span class="num">${dd.toFixed(4)}%</span>, risk scale <span class="num">${k.toFixed(3)}</span>${b ? `, bonus <span class="num">${b.toFixed(4)}</span>` : ", no bonus"}.</p>
<p class="num">Score = ${k.toFixed(3)} x (${ret.toFixed(4)}% minus ${esc(r.lambdaDd)} x ${dd.toFixed(4)}%)${b ? ` + ${b.toFixed(4)}` : ""} = ${(Number(x.score) * 100).toFixed(4)}%, shown as ${score2(x.scoreScaled)}.</p>
<p>The other ${TERM.many} scored ${r.teams.map((n, j) => (j === i ? "" : `${esc(n)} <span class="num">${score2(r.results[j].scoreScaled)}</span>`)).filter(Boolean).join(", ")}, so ${esc(r.teams[i])} won.</p>
</div>`;
}

const row = (title: string, text: string) => `<li class="rule"><b>${title}</b><span>${text}</span></li>`;

export function RulesPage(site: Site, o: { cluster: string; programId: string; config: ConfigView | null; example: Replay | null }) {
  const v = values(o.config);
  const formula = o.config?.mddMode === "raw"
    ? `Score = risk scale x average return of the last ${v.twapN} checkpoints minus ${v.lambda} x max drawdown + Vault bonus`
    : `Score = ${RULES.formulaWords(v)} + Vault bonus`;
  const n = o.config?.checkpoints ?? 24, mins = (o.config?.cadenceSec ?? 300) / 60;
  const body = `<h1 class="page-title">Rules and scoring</h1>
<div class="grid-12">
<section class="card col-6 stack-gap" aria-labelledby="score-h">
<h2 id="score-h" class="section-title">${icon("fa-calculator")} Risk-balanced scoring</h2>
<p class="formula-banner num">${esc(formula)}</p>
${RULES.plain(v).map((p) => `<p class="prose">${esc(p)}</p>`).join("")}
${example(o.example)}
</section>
<section class="card col-6 stack-gap" aria-labelledby="rules-h">
<h2 id="rules-h" class="section-title">${icon("fa-lock")} Rules</h2>
<ul class="rules readout">
${row("Entries lock at the start", `Join until the race starts. No switching ${TERM.many}, no late entries.`)}
${row("One position per wallet", `One ${TERM.one} per wallet per round, 100 points, no top-ups. The program enforces both.`)}
${row("Free points only", "Joining mints 100 points in the same transaction and the site pays the fee. Points have no cash value.")}
${row("Race", `${n} checkpoints, ${mins} minutes apart, about ${Math.round((n * mins) / 60)} hours.`)}
${row("Settlement", "The oracle posts the four scores and a fingerprint of every price; the program recomputes the winners from those scores and the on-chain entries, and computes every payout itself.")}
${row("House entries", `The house puts 1 point on every ${TERM.one} of each open round, labelled "house" wherever pools are shown. It never changes a score.`)}
${row("Badges are cosmetic", "A collected win adds one to a per-wallet counter on-chain, with tiers at 1, 3 and 7 wins. They do not change points or odds.")}
${row("Replay and verify", `The replay recomputes every checkpoint from the published prices; "Check this result" rebuilds the fingerprint in your browser. From a terminal: <code class="num">npm run round:verify -- settled.json &lt;hash&gt;</code>`)}
${row("Known limits", "The oracle's scores are trusted on-chain. If an asset's price history cannot be read at all at settlement (for example a delisted asset), the runner stops and retries; there is no automatic fallback or refund. One price source, CoinGecko.")}
</ul>
</section>
</div>

<section class="card prose-card" aria-labelledby="m-round">
<h2 id="m-round" class="section-title">${icon("fa-route")} A round</h2>
<ol class="prose-list">
<li><b>Draft.</b> The round runner reads CoinGecko, screens Solana pools and tokenized assets and picks up to 3 assets per ${TERM.one}. Weights and risk scales come from each asset's last 168 five-minute prices (14 hours).</li>
<li><b>Create.</b> The round goes on-chain with a SHA-256 fingerprint of the full draft, published as snapshot.json. Entries open at once and the draft never changes after this.</li>
<li><b>Enter.</b> Until the start, any wallet may join one ${TERM.one}, once.</li>
<li><b>Race.</b> ${n} checkpoints, ${mins} minutes apart.</li>
<li><b>Settle.</b> After the end the runner rebuilds every checkpoint price from CoinGecko history, scores each ${TERM.one} and settles on-chain with a fingerprint of every price and score, published as settled.json.</li>
<li><b>Collect.</b> Winners split all points entered, pro rata, with no fees.</li>
</ol>
<p class="prose">Rounds overlap: when one starts racing, the next is drafted and opens, so a draft is fixed about 2 hours before its entries close.</p>

<h2 id="m-teams" class="section-title">${icon("fa-people-group")} ${TERM.Many} and draft rules</h2>
<ul class="prose-list">
<li>${icon(TEAMS[0].icon)} <b>Vault</b>: the top-volume tokenized stock, ETF and gold, one each, with a Solana mint and at least $250,000 of 24h volume.</li>
<li>${icon(TEAMS[1].icon)} <b>Trend</b>: FDV $50M to $5B; of the 14 top-volume pools, the strongest price momentum over the last 6 hours.</li>
<li>${icon(TEAMS[2].icon)} <b>Micro</b>: FDV $2M to $50M; the most unique wallets trading in 24h.</li>
<li>${icon(TEAMS[3].icon)} <b>Fade</b>: the biggest 24h gainers with at least +5%. Its returns count in reverse, like a short position: it gains if the hype cools.</li>
</ul>
<p class="prose">Every pool: quoted in SOL, USDC or USDT; reserve at least $150,000; 24h volume at least $100,000 and at most 40 times the reserve; at least 500 trades and 2 unique traders per 100 trades in 24h; at least 2 days old. Every token: not a honeypot, mint and freeze authority renounced, GeckoTerminal score at least 50, top 10 holders at most 90%, home chain Solana.</p>

<h2 id="missing" class="section-title">${icon("fa-circle-question")} Missing prices, drained pools and delistings</h2>
<p class="prose">A checkpoint with no price takes the last earlier price and is flagged, and both steps touching it count as no change. A coin price only counts within 60 seconds of its checkpoint. A pool whose reserve is missing at settlement or fell more than ${v.dropPct} since the draft is excluded as a drained pool and counts as no change for the whole race. Single ${mins}-minute moves are capped at ${v.rMaxPct}, and stock and gold prices are held within ${v.basisPct} while their market is closed.</p>
<p class="prose">If an asset's price history cannot be read at all at settlement, the runner stops and retries. There is no automatic fallback or refund for that case.</p>

<h2 id="ties" class="section-title">${icon("fa-equals")} Ties and refunds</h2>
<p class="prose">Scores are compared as whole numbers in units of 0.00000001. Every top-scoring ${TERM.one} with entries wins and they share the points pro rata. If no top-scoring ${TERM.one} has entries, or fewer than two ${TERM.many} have entries, everyone is refunded.</p>

<h2 id="m-oracle" class="section-title">${icon("fa-scale-balanced")} The oracle and the program</h2>
<p class="prose">The oracle key supplies what the program cannot see: the draft fingerprint at creation, and the four scores and settlement fingerprint at settlement. The program checks who may create and settle, the timing, that the winner equals its own computation from the posted scores and the on-chain entries, and computes every payout itself. It cannot tell whether the scores are right; anyone can rebuild them from snapshot.json and settled.json and compare the fingerprint stored on-chain.</p>

<h2 id="m-limits" class="section-title">${icon("fa-triangle-exclamation")} Limits</h2>
<ul class="prose-list">
<li>The oracle's scores are trusted on-chain; a wrong score is detectable by anyone but not reversible.</li>
<li>No settlement timeout: a round that is never settled keeps its points locked.</li>
<li>One price source, CoinGecko. US market holidays are not modelled in the stock guard.</li>
<li>The risk scale is limited to 0.25 to 4, so very calm or very wild ${TERM.many} are not fully equalized.</li>
<li>Devnet only. Points have no cash value. Wallet identity is not verified.</li>
</ul>

<h2 id="verify" class="section-title">${icon("fa-magnifying-glass")} Verify a round yourself</h2>
<code class="cmd">curl -O ${esc(site.url)}/rounds/&lt;round id&gt;/settled.json</code>
<code class="cmd">npm run round:verify -- settled.json &lt;settlement hash&gt;</code>
<p class="prose">The second command, run in a copy of the Strata source, prints MATCH and needs no API key. Or press Check on the <a href="/proofs">Settled Proofs</a> page.</p>
</section>`;
  return Layout(site, { path: "/rules", ...PAGES.rules, active: "rules" }, { cluster: o.cluster, programId: o.programId, body });
}

export function NotFoundPage(site: Site, o: { cluster: string; programId: string }) {
  return Layout(site, { path: "/404", ...PAGES.notFound }, {
    cluster: o.cluster, programId: o.programId,
    body: `<section class="card"><h1 class="page-title">Page not found</h1><p class="prose">There is nothing at this address.</p><p><a class="btn btn-primary" href="/">${icon("fa-bolt")} Go to the arena</a></p></section>`,
  });
}
