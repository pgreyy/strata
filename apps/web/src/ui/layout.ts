// Layout: one document per page with its own title and description, canonical equal to og:url, Open Graph and Twitter
// large-image tags with an absolute image URL, favicon, theme colour set before first paint, navbar, footer and the
// shared wallet dialogs.
import { CLIENT_TEXT, COPY } from "./copy.ts";
import { esc, icon, type Site } from "./format.ts";
import { Footer } from "./footer.ts";
import { Navbar } from "./navbar.ts";
import { THEME_BOOT } from "./theme-toggle.ts";
import { SoonButtons } from "./kpis.ts";

export type PageMeta = { path: string; title: string; description: string; active?: string; wide?: boolean };

/** Wallet picker and the devnet help, used from every page. */
function SharedDialogs() {
  return `<dialog class="sheet" id="wallet-dialog" aria-labelledby="wallet-dialog-h">
<div class="sheet-head"><h2 id="wallet-dialog-h">Connect a wallet</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button></div>
<p class="note">${COPY.walletNetwork}. ${COPY.sponsorNote}</p>
<ul class="wallet-list" id="wallet-list"></ul>
<p class="note" id="wallet-none" hidden>No Solana wallet found in this browser. Open this page in the <a id="open-phantom" href="https://phantom.app/">Phantom</a> or <a id="open-solflare" href="https://solflare.com/">Solflare</a> app, or install Phantom, Solflare or Backpack.</p>
</dialog>
<dialog class="sheet" id="wallet-menu" aria-labelledby="wallet-menu-h">
<div class="sheet-head"><h2 id="wallet-menu-h">${COPY.points.menuTitle}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button></div>
<div class="readout">
<p class="readout-row"><span>Address</span><code class="num" id="menu-addr"></code></p>
<p class="readout-row"><span>${COPY.points.balance}</span><b class="num" id="menu-points">0 pts</b></p>
</div>
<button type="button" class="btn btn-primary claim-btn" hidden>${icon("fa-gift")} ${COPY.points.claim}</button>
<div class="menu-soon">${SoonButtons()}</div>
<div class="sheet-actions"><button type="button" class="pill-btn" id="wallet-disconnect">${icon("fa-right-from-bracket")} ${COPY.points.disconnect}</button></div>
</dialog>
<dialog class="sheet" id="network-dialog" aria-labelledby="network-dialog-h">
<div class="sheet-head"><h2 id="network-dialog-h">Switch your wallet to Solana Devnet</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon("fa-xmark")}</button></div>
<p class="note">Strata runs on Solana Devnet. Your wallet is on another network, so it refused the transaction. A website cannot switch it for you:</p>
<ul class="steps">${COPY.networkSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
<p class="note">Then try again.</p>
<div class="sheet-actions"><button type="button" class="btn btn-primary" data-close>Done</button></div>
</dialog>`;
}

export function Layout(site: Site, page: PageMeta, o: { cluster: string; programId: string; body: string; scripts?: string; dialogs?: string }) {
  const url = `${site.url}${page.path}`;
  const img = `${site.url}/og.png`;
  const css = (f: string) => `<link rel="stylesheet" href="/${f}?v=${site.v[f] ?? "0"}">`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Strata">
<meta property="og:title" content="${esc(page.title)}"><meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(page.title)}"><meta name="twitter:description" content="${esc(page.description)}"><meta name="twitter:image" content="${esc(img)}">
<meta name="theme-color" content="#F3F5F7">
<script>${THEME_BOOT}</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/vendor/fonts/inter-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/vendor/fa/css/fontawesome.min.css"><link rel="stylesheet" href="/vendor/fa/css/solid.min.css">
${css("tokens.css")}${css("site.css")}
<script type="importmap">{"imports":{"decimal.js":"/vendor/decimal.mjs","node:crypto":"/engine/node-crypto.js"}}</script>
</head><body>
<a class="skip" href="#main">Skip to content</a>
<div class="app-shell">
${Navbar({ active: page.active, cluster: o.cluster })}
<main id="main" class="page${page.wide ? " page-docs" : ""}">
${o.body}
</main>
${Footer(o)}
</div>
${SharedDialogs()}${o.dialogs ?? ""}
<script>window.STRATA_TEXT=${JSON.stringify(CLIENT_TEXT).replace(/</g, "\\u003c")}</script>
<script src="/vendor/web3.js" defer></script>
<script src="/app.js?v=${site.v["app.js"]}" defer></script>
${o.scripts ?? ""}
</body></html>`;
}
