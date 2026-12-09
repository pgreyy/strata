// Layout: one document per page with its own title and description, canonical equal to og:url, Open Graph and
// Twitter large-image tags with an absolute image URL, favicon, theme colour, skip link, header and footer.
import { esc, icon, type Site } from "./format.ts";
import { Footer } from "./footer.ts";

export type PageMeta = { path: string; title: string; description: string; active?: "race" | "method" };

export function Layout(site: Site, page: PageMeta, o: { cluster: string; programId: string; body: string; scripts?: string; status?: string }) {
  const url = `${site.url}${page.path}`;
  const img = `${site.url}/og.png`;
  const css = (f: string) => `<link rel="stylesheet" href="/${f}?v=${site.v[f] ?? "0"}">`;
  const nav = (href: string, label: string, key: string) => `<a href="${href}"${page.active === key ? ` aria-current="page"` : ""}>${label}</a>`;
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
<meta name="theme-color" content="#FAF8F4">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/vendor/fa/css/fontawesome.min.css"><link rel="stylesheet" href="/vendor/fa/css/solid.min.css">
${css("tokens.css")}${css("components.css")}${css("site.css")}
<script type="importmap">{"imports":{"decimal.js":"/vendor/decimal.mjs","node:crypto":"/engine/node-crypto.js"}}</script>
</head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head"><div class="wrap head-row">
<a class="mark" href="/">Strata</a>
<nav aria-label="Main">${nav("/", "Race", "race")}${nav("/method", "Method", "method")}</nav>
<span class="chip">${icon("fa-flask")} ${esc(o.cluster === "mainnet" ? "Mainnet" : o.cluster[0].toUpperCase() + o.cluster.slice(1))}</span>
</div></header>
<main id="main" class="wrap">
${o.body}
</main>
${Footer(o)}
${o.scripts ?? ""}
</body></html>`;
}
