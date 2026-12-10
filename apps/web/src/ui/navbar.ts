// Navbar: logo and wordmark, pill nav (solid dark pill marks the current page), network pill, theme toggle, wallet.
// Phones: logo, theme and wallet on one row; the four pages as a second row of equal tabs, icon above short label.
import { BRAND, COPY, NAV } from "./copy.ts";
import { esc, icon, netName } from "./format.ts";
import { ThemeToggle } from "./theme-toggle.ts";

export const Logo = () => `<a class="brand" href="/" aria-label="${BRAND.name}, home"><img class="brand-mark" src="/favicon.svg" width="36" height="36" alt=""><span class="brand-text"><span class="brand-name">${BRAND.name}</span><span class="brand-tag">${esc(BRAND.tag)}</span></span></a>`;

export function Navbar(o: { active?: string; cluster: string }) {
  const links = NAV.map((n) => `<a class="nav-btn" href="${n.href}"${o.active === n.key ? ` aria-current="page"` : ""}>${icon(n.icon)}<span class="nav-long">${esc(n.label)}</span><span class="nav-short">${esc(n.short)}</span></a>`).join("");
  return `<header class="navbar"><div class="bar-in">
${Logo()}
<nav class="nav-links" aria-label="Pages">${links}</nav>
<div class="nav-right">
<span class="net-pill">${icon("fa-circle-nodes")} ${esc(netName(o.cluster))}</span>
${ThemeToggle()}
<button type="button" class="wallet-btn" id="wallet-btn">${icon("fa-wallet")}<span class="wallet-label">${COPY.connect}</span></button>
</div>
</div></header>`;
}
