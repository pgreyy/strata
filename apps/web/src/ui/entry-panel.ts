// Entry panel: joining is a second step. Wallet-less by default: the open round's teams are listed for reading, and the
// join buttons appear only after "Connect wallet to join". Devnet chip and "Points have no cash value" sit next to it.
import type { PageState } from "../state.ts";
import { esc, icon, num } from "./format.ts";
import { RoundHeader } from "./round-header.ts";
import { Lanes, TeamLane } from "./team-lane.ts";
import { EdgeState } from "./edge-state.ts";

export function EntryPanel(s: PageState) {
  const r = s.open;
  const net = s.cluster === "mainnet" ? "Mainnet" : s.cluster[0].toUpperCase() + s.cluster.slice(1);
  const body = r
    ? `${RoundHeader({ id: r.id, state: "open", startTs: r.startTs, endTs: r.endTs, now: s.now, heading: "Next race", level: 3 })}
${Lanes(r.teams.map((t) => TeamLane({
      key: t.key, icon: t.icon, name: t.name, idx: t.idx, assetsLabel: `${t.name} assets and weights`,
      assets: t.assets.map((a) => ({ symbol: a.symbol, name: a.name, value: `${a.weightPct}%` })),
      entries: t.entries, pool: t.pool, house: t.house, note: t.blurb, join: true,
    })), "Teams in the next race")}
<p class="fine">${num(r.teams.reduce((a, t) => a + t.pool, 0))} points entered. One entry per wallet per round, on one team. The house puts 1 point on every team.</p>`
    : EdgeState("no-round", "No race is open for entries right now. The next one opens when the current race starts.", { label: "Reload the page", href: "/", icon: "fa-rotate-right" });
  return `<section class="panel entry" id="entry" aria-labelledby="entry-h">
<div class="entry-head"><h2 id="entry-h">Play the next race</h2><span class="chip">${icon("fa-flask")} ${esc(net)}</span></div>
<p class="entry-note"><b>Points have no cash value.</b> Free play: we add 100 points to your wallet and pay the network fee.</p>
<ol class="steps">
<li><span>Connect a Solana wallet set to ${esc(s.cluster)}.</span>${s.cluster === "devnet" ? ` <small class="muted">Phantom: Settings, Developer Settings, Testnet Mode on, Solana Devnet. Solflare: Settings, Network, Devnet.</small>` : ""}</li>
<li><span>Pick one team before its race starts.</span></li>
<li><span>Results come a few minutes after the 2-hour race. If your team wins, collect your points.</span></li>
</ol>
<p><button id="wallet" class="btn btn-primary">${icon("fa-wallet")} Connect wallet to join</button></p>
<div id="msg" class="msg" role="status" hidden></div>
<section id="mine" hidden><h3>Your entries</h3><ul id="mine-list"></ul></section>
${body}
</section>`;
}
