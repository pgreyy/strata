// Footer: logo with a three-line explainer under it and two social buttons, a hairline, then copyright and CoinGecko attribution on the left and two rows of
// links on the right. Present on every page, including 404.
import { BRAND, LINKS, NAV } from "./copy.ts";
import { esc, explorer, icon, netName } from "./format.ts";
import { Logo } from "./navbar.ts";
import { ThemeToggle } from "./theme-toggle.ts";

export function Footer(o: { cluster: string; programId: string }) {
  const year = new Date().getUTCFullYear();
  return `<footer class="site-foot"><div class="foot-in">
<div class="foot-top">
<div class="foot-brand">${Logo()}<p class="foot-about">${esc(BRAND.about)}</p></div>
<div class="foot-social">
<a class="icon-btn" href="${LINKS.repo}" aria-label="Strata on GitHub">${icon("fa-github", undefined, "fa-brands")}</a>
<a class="icon-btn" href="${LINKS.x}" aria-label="Strata on X">${icon("fa-x-twitter", undefined, "fa-brands")}</a>
</div>
</div>
<div class="foot-bottom">
<p class="foot-legal">&copy; ${year} ${BRAND.name}<br><a href="${LINKS.coingecko}">Data provided by CoinGecko</a></p>
<nav class="foot-links" aria-label="Footer">
<p>${NAV.map((n) => `<a href="${n.href}">${esc(n.short === "Arena" ? n.label : n.short)}</a>`).join("")}</p>
<p class="muted-links"><a href="${LINKS.repo}">Source code</a><a href="/rules#verify">Verify a round</a>${o.programId ? `<a href="${explorer(o.cluster, "address", o.programId)}">Devnet program</a>` : ""}</p>
</nav>
</div>
<div class="foot-meta"><span class="net-chip">${icon("fa-circle-nodes")} ${esc(netName(o.cluster))}</span>${ThemeToggle()}</div>
</div></footer>`;
}
