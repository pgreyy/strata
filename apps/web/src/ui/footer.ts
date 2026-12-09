// Footer: CoinGecko attribution on every page, program link, points note.
import { esc, explorer, icon, short } from "./format.ts";

export function Footer(o: { cluster: string; programId: string }) {
  return `<footer class="site-foot"><div class="wrap foot-row">
<a class="cg" href="https://www.coingecko.com/en/api">${icon("fa-chart-line")} Data provided by CoinGecko</a>
${o.programId ? `<span>Program <a href="${explorer(o.cluster, "address", o.programId)}"><code class="num">${esc(short(o.programId))}</code></a></span>` : ""}
<a href="/method">How Strata works</a>
<span>A free market game on Solana ${esc(o.cluster)}. Points have no cash value.</span>
</div></footer>`;
}
