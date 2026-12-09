// Method page: how a round is drafted, scored and settled, the missing price, delisting and tie rules from the code,
// what the program checks and what the oracle supplies, badges, and limits. The worked example uses the latest
// replayed round's settled values when one exists.
import type { Replay } from "../replay.ts";
import { TEAMS } from "../state.ts";
import { esc, icon, pct1, score2, type Site } from "./format.ts";
import { Layout } from "./layout.ts";

function example(r: Replay | null) {
  if (!r) return `<p>A worked example appears here once a race with a winner has settled.</p>`;
  const i = r.winners[0], x = r.results[i];
  const ret = Number(x.twapReturn) * 100, dd = Number(x.mdd) * 100, k = Number(x.kappa), b = Number(x.bonus) * 100;
  return `<p><b>Worked example</b> (round <span class="num">${esc(r.roundId)}</span>, from its settled.json). ${esc(r.teams[i])}: return <span class="num">${ret.toFixed(4)}%</span>, max drawdown <span class="num">${dd.toFixed(4)}%</span>, risk scale <span class="num">${k.toFixed(3)}</span>${b ? `, bonus <span class="num">${b.toFixed(4)}</span>` : ", no bonus"}.
Score = <span class="num">${k.toFixed(3)} x (${ret.toFixed(4)}% minus 0.5 x ${dd.toFixed(4)}%)${b ? ` + ${b.toFixed(4)}` : ""} = ${(Number(x.score) * 100).toFixed(4)}%</span>, shown as <span class="num">${score2(x.scoreScaled)}</span>.
The other teams scored ${r.teams.map((n, j) => (j === i ? "" : `${esc(n)} <span class="num">${score2(r.results[j].scoreScaled)}</span>`)).filter(Boolean).join(", ")}.</p>`;
}

export function MethodPage(site: Site, o: { cluster: string; programId: string; replay: Replay | null }) {
  const body = `<h1 class="page-title">How Strata works</h1>
<p class="lede">How each round is drafted, scored and settled, written from the code that runs it.</p>

<section aria-labelledby="m-round"><h2 id="m-round">${icon("fa-route")} A round</h2>
<ol class="prose-list">
<li><b>Draft.</b> The round runner reads CoinGecko, screens Solana pools and tokenized assets and picks up to 3 assets per team. Weights and risk scales come from each asset's last 168 five-minute prices (14 hours).</li>
<li><b>Create.</b> The round goes on-chain with a SHA-256 fingerprint of the full draft, published as snapshot.json. Entries open at once and the draft never changes after this.</li>
<li><b>Enter.</b> Until the start, any wallet may join one team, once. The program enforces both.</li>
<li><b>Race.</b> 24 checkpoints, 5 minutes apart: 2 hours.</li>
<li><b>Settle.</b> After the end the runner rebuilds every checkpoint price from CoinGecko history, scores each team and settles on-chain with a fingerprint of every price and score, published as settled.json.</li>
<li><b>Collect.</b> Winners split all points entered, pro rata, with no fees.</li>
</ol>
<p>Rounds overlap: when one starts racing, the next is drafted and opens, so a draft is fixed about 2 hours before its entries close. The house puts 1 point on every team of each open round. It never changes a score, but because every team has an entry, the top team always has backers and the house takes its pro rata share.</p>
</section>

<section aria-labelledby="m-teams"><h2 id="m-teams">${icon("fa-people-group")} Teams and draft rules</h2>
<ul class="prose-list">
<li>${icon(TEAMS[0].icon)} <b>Wall Street Vault</b>: the top-volume tokenized stock, ETF and gold, one each, with a Solana mint and at least $250,000 of 24h volume.</li>
<li>${icon(TEAMS[1].icon)} <b>Trend Leaders</b>: FDV $50M to $5B; of the 14 top-volume pools, the strongest price momentum over the last 6 hours.</li>
<li>${icon(TEAMS[2].icon)} <b>Micro-Cap Pack</b>: FDV $2M to $50M; the most unique wallets trading in 24h.</li>
<li>${icon(TEAMS[3].icon)} <b>Fade the Crowd</b>: the biggest 24h gainers with at least +5%. Its returns count in reverse, like a short position: it gains if the hype cools.</li>
</ul>
<p>Every pool: quoted in SOL, USDC or USDT; reserve at least $150,000; 24h volume at least $100,000 and at most 40 times the reserve; at least 500 trades and 2 unique traders per 100 trades in 24h; at least 2 days old. Every token: not a honeypot, mint and freeze authority renounced, GeckoTerminal score at least 50, top 10 holders at most 90%, home chain Solana.</p>
</section>

<section aria-labelledby="m-score"><h2 id="m-score">${icon("fa-calculator")} Scoring</h2>
<ul class="prose-list">
<li><b>Return</b>: the average of the team's path over the last 3 checkpoints, against the start.</li>
<li><b>Max drawdown</b>: the biggest fall from a high during the race.</li>
<li><b>Score</b> = risk scale x (return minus 0.5 x max drawdown), plus a small Wall Street Vault bonus when its drawdown stays under 0.289%.</li>
</ul>
<p>Inside a team each asset's weight is proportional to 1 / its volatility. Across teams the risk scale (0.25 to 4) brings every team to the same volatility target, so the score measures return per unit of risk rather than which team holds the wildest assets.</p>
${example(o.replay)}
</section>

<section aria-labelledby="m-missing"><h2 id="missing">${icon("fa-circle-question")} Missing prices and delistings</h2>
<p>A checkpoint with no price takes the last earlier price and is flagged, and both 5-minute steps touching it count as no change. A coin price only counts within 60 seconds of its checkpoint. A pool whose reserve is missing at settlement or fell more than 35% since the draft counts as no change for the whole race. Single 5-minute moves are capped at 35%, and stock and gold prices are held within 2% while their market is closed.</p>
<p>If an asset's price history cannot be read at all at settlement, the runner stops and retries. There is no automatic fallback or refund for that case.</p>
</section>

<section aria-labelledby="m-ties"><h2 id="ties">${icon("fa-equals")} Ties and refunds</h2>
<p>Scores are compared as whole numbers in units of 0.00000001. Every top-scoring team with entries wins and they share the points pro rata. If no top-scoring team has entries, or fewer than two teams have entries, everyone is refunded.</p>
</section>

<section aria-labelledby="m-oracle"><h2 id="m-oracle">${icon("fa-scale-balanced")} The oracle and the program</h2>
<p>The oracle key supplies what the program cannot see: the draft fingerprint at creation, and the four scores and settlement fingerprint at settlement. The program checks who may create and settle, the timing, that the winner equals its own computation from the posted scores and the on-chain entries, and computes every payout itself. It cannot tell whether the scores are right; anyone can rebuild them from snapshot.json and settled.json and compare the fingerprint stored on-chain.</p>
<p>Badges are cosmetic: a collected win adds one to a per-wallet counter on-chain, with tiers at 1, 3 and 7 wins. Wallet identity is not verified.</p>
</section>

<section aria-labelledby="m-limits"><h2 id="m-limits">${icon("fa-triangle-exclamation")} Limits</h2>
<ul class="prose-list">
<li>The oracle's scores are trusted on-chain; a wrong score is detectable by anyone but not reversible.</li>
<li>No settlement timeout: a round that is never settled keeps its points locked.</li>
<li>One price source, CoinGecko. US market holidays are not modelled in the stock guard.</li>
<li>The risk scale is limited to 0.25 to 4, so very calm or very wild teams are not fully equalized.</li>
<li>Devnet only. Points have no cash value.</li>
</ul>
</section>

<section aria-labelledby="m-verify"><h2 id="m-verify">${icon("fa-magnifying-glass")} Verify a round yourself</h2>
<code class="cmd">curl -O https://strata.greyy.cc/rounds/&lt;round id&gt;/settled.json</code>
<code class="cmd">npm run round:verify -- settled.json &lt;settlement hash&gt;</code>
<p>The second command, run in a copy of the Strata source, prints MATCH and needs no API key.</p>
</section>`;
  return Layout(site, {
    path: "/method", active: "method", title: "How Strata works: drafting, scoring and settlement",
    description: "How Strata drafts four risk-balanced teams from CoinGecko data, scores two-hour races, settles them on Solana devnet, and how anyone can verify a result.",
  }, { cluster: o.cluster, programId: o.programId, body });
}

export function NotFoundPage(site: Site, o: { cluster: string; programId: string }) {
  return Layout(site, { path: "/404", title: "Page not found: Strata", description: "This page does not exist. The race, the replay and the method are one click away." }, {
    cluster: o.cluster, programId: o.programId,
    body: `<h1 class="page-title">Page not found</h1><p class="lede">There is nothing at this address.</p><p><a class="btn btn-primary" href="/">${icon("fa-house")} Go to the race</a></p>`,
  });
}
