// Positions (/positions): the connected wallet's stakes, newest round first. The page is server-rendered with the
// heading, the note and the "connect a wallet" state; app.js fills the table from /api/positions (on-chain positions
// and rounds, payouts with the program's own formula) and wires Collect, which sends the real collect transaction.
import { COPY, PAGES, POSITIONS } from "./copy.ts";
import { MoveDialog } from "./move-dialog.ts";
import { esc, icon, type Site } from "./format.ts";
import { Layout } from "./layout.ts";

export function PositionsPage(site: Site, o: { cluster: string; programId: string }) {
  const P = POSITIONS;
  const body = `<section class="card" id="positions" aria-labelledby="pos-h">
<div class="section-head"><div><h1 id="pos-h" class="section-title">${icon("fa-list-check")} ${P.title}</h1><p class="section-note">${esc(P.note)}</p></div></div>
<div class="pos-state" id="pos-nowallet"><p class="prose">${esc(P.noWallet)}</p><button type="button" class="btn btn-primary" id="pos-connect">${icon("fa-wallet")} ${COPY.connect}</button></div>
<div class="table-wrap scroll-x" id="pos-table" tabindex="0" role="region" aria-label="${P.title}" hidden><table class="tbl positions"><thead><tr>${P.head.map((h, i) => `<th scope="col"${i === 2 || i === 4 ? ` class="num"` : ""}>${h ? esc(h) : `<span class="sr-only">Action</span>`}</th>`).join("")}</tr></thead><tbody id="pos-body"></tbody></table></div>
<p class="prose" id="pos-empty" hidden>${esc(P.empty)} <a href="/">${P.emptyLink}</a>.</p>
<p class="claim-line" id="pos-msg" aria-live="polite"></p>
</section>`;
  return Layout(site, { path: "/positions", ...PAGES.positions, active: "positions" }, { cluster: o.cluster, programId: o.programId, body, dialogs: MoveDialog() });
}
