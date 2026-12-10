// Navbar: three-column grid from 768px (logo left, tabs in the exact middle, controls right). Logo: three bars in
// currentColor (black in light mode, white in dark), wordmark and subtitle; four page tabs (Live Arena, Race Replay, Settled Proofs, Positions); a help icon to the Rules page; the
// wallet control. Not connected: one "Connect wallet" button. Connected (app.js): the primary button (claim, or a grey
// Deposit that is not live yet) and the address button with a chevron that opens the wallet dropdown.
// Under 768px the four tabs move to a fixed bottom bar (TabBar); the header keeps the logo, the help icon and the wallet.
import { BRAND, COPY, HEADER, NAV, POSITIONS } from "./copy.ts";
import { esc, icon } from "./format.ts";

export const Logo = () => `<a class="brand" href="/" aria-label="${BRAND.name}, home"><svg class="brand-mark" viewBox="6 8 20 16" width="28" height="22" aria-hidden="true" focusable="false"><rect x="6" y="8" width="20" height="3" fill="currentColor"/><rect x="6" y="14.5" width="14" height="3" fill="currentColor"/><rect x="6" y="21" width="8" height="3" fill="currentColor"/></svg><span class="brand-text"><span class="brand-name">${BRAND.name}</span><span class="brand-tag">${esc(BRAND.tag)}</span></span></a>`;

const TABS = NAV.filter((n) => n.key !== "rules");
const tabLinks = (active: string | undefined, cls: string) =>
  TABS.map((n) => `<a class="${cls}" href="${n.href}"${active === n.key ? ` aria-current="page"` : ""}>${icon(n.icon)}<span class="nav-long">${esc(n.label)}</span><span class="nav-short">${esc(n.short)}</span></a>`).join("");

/** The wallet dropdown: play points balance, address with copy, Withdraw (not live), the play-only line, Explorer and
 *  Disconnect. A disclosure: the address button toggles it, Escape and an outside click close it. */
function WalletDrop() {
  const P = COPY.points;
  return `<div class="wallet-drop" id="wallet-drop" hidden>
<a class="drop-collect" id="drop-collect" href="/positions" hidden>${icon("fa-hand-holding-dollar")} <span id="drop-collect-text"></span></a>
<p class="drop-head">${icon("fa-coins")} ${P.menuTitle}</p>
<p class="drop-row"><span>${P.available}</span><b class="num" id="drop-points">0 pts</b></p>
<p class="drop-row"><span>${POSITIONS.wins}</span><b class="num" id="drop-wins">0</b></p>
<a class="drop-item" href="/positions">${icon("fa-list-check")} ${POSITIONS.link}</a>
<p class="drop-row"><span>${P.address}</span><span class="drop-addr"><code class="num" id="drop-addr"></code><button type="button" class="mini-btn" id="drop-copy" aria-label="${esc(COPY.copyId.replace("round id", "wallet address"))}">${icon("fa-copy")}</button></span></p>
<button type="button" class="drop-item drop-deposit" aria-disabled="true" aria-label="${esc(P.depositSoon)}">${icon("fa-arrow-down")} ${P.deposit2} <span class="soon-tag">${P.soon}</span></button>
<button type="button" class="drop-item" aria-disabled="true" aria-label="${esc(P.withdraw)}, ${esc(P.soon.toLowerCase())}">${icon("fa-arrow-up")} ${P.withdraw} <span class="soon-tag">${P.soon}</span></button>
<p class="drop-note">${P.playOnly}</p>
<a class="drop-item" id="drop-explorer" href="#" target="_blank" rel="noopener">${icon("fa-up-right-from-square")} ${P.explorer}</a>
<button type="button" class="drop-item" id="wallet-disconnect">${icon("fa-right-from-bracket")} ${P.disconnect}</button>
</div>`;
}

export function Navbar(o: { active?: string; cluster: string }) {
  const P = COPY.points;
  return `<header class="navbar"><div class="bar-in">
${Logo()}
<nav class="nav-links" aria-label="Pages">${tabLinks(o.active, "nav-btn")}</nav>
<div class="nav-right">
<div class="wallet-wrap" data-cluster="${esc(o.cluster)}">
<button type="button" class="btn btn-primary btn-sm primary-btn" id="primary-btn" hidden><span class="pb-long"></span><span class="pb-short"></span></button>
<button type="button" class="wallet-btn" id="wallet-btn" aria-haspopup="false">${icon("fa-wallet")}<span class="wallet-label">${COPY.connect}</span><i class="fa-solid fa-chevron-down chev" aria-hidden="true"></i><span class="wallet-badge num" id="wallet-badge" aria-hidden="true" hidden></span></button>
${WalletDrop()}
<p class="claim-line header-claim-line" id="claim-msg" aria-live="polite"></p>
</div>
<a class="icon-btn help-btn" href="/rules" aria-label="${HEADER.help}" title="${HEADER.help}"${o.active === "rules" ? ` aria-current="page"` : ""}>${icon("fa-circle-question")}</a>
</div>
</div></header>`;
}

/** Phones (under 768px): the four page tabs as a fixed bottom bar, icon over label. */
export function TabBar(o: { active?: string }) {
  return `<nav class="tabbar" aria-label="Pages">${TABS.map((n) => `<a class="tab" href="${n.href}"${o.active === n.key ? ` aria-current="page"` : ""}>${icon(n.icon)}<span>${esc(n.short)}</span></a>`).join("")}</nav>`;
}
export { COPY };
