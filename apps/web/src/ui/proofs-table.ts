// Finished rounds: every settled round, newest first, 20 to a page. Round (name, end time, id), winning team with its
// assets, final score, gain and worst drop, the settlement transaction with the fingerprint under it, and small Replay,
// Proof and Check actions. Full page width with no sideways scroll; below 1100px each round is a card, same order.
import type { ProofRow } from "../state.ts";
import { COPY, PAGES, PROOFS, TEAMS } from "./copy.ts";
import { Pager, clampPage } from "./pager.ts";
import { esc, explorer, icon, netName, pct, pctAbs, score2, short, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { CheckButton, CheckOut, CopyHash, CopyId } from "./settlement-check.ts";
import { EdgeState } from "./edge-state.ts";

export const PROOFS_PAGE_SIZE = 20;

export function ProofsTable(rows: ProofRow[], cluster: string, page = 1) {
  const H = PROOFS.head, size = PROOFS_PAGE_SIZE;
  const body = rows.map((r, i) => {
    const tx = r.settleSig ? explorer(cluster, "tx", r.settleSig) : "";
    const w = r.winners;
    const win = r.refund || !w.length
      ? `<span class="muted">${esc(PROOFS.noWinner)}</span>`
      : `${w.map((x) => `<span class="team-name" data-team="${TEAMS[x.idx].key}">${icon(TEAMS[x.idx].icon)} ${esc(TEAMS[x.idx].short)}</span>`).join(", ")}<br><span class="muted num fine-inline">${esc(w.map((x) => x.assets.join(" · ")).join(" | "))}</span>`;
    const onPage = Math.floor(i / size) + 1 === page;
    return `<tr data-round="${esc(r.id)}"${onPage ? "" : " hidden"}>
<th scope="row" data-label="${esc(H.round)}"><b>${esc(COPY.roundNo(r.no))}</b><br><span class="muted fine-inline">${esc(PROOFS.ended)} ${new Date(r.endTs * 1000).toUTCString().slice(5, 11)}, ${utc(r.endTs)}</span><br>${CopyId(r.id)}</th>
<td data-label="${esc(H.winner)}">${win}</td>
<td class="num" data-label="${esc(H.score)}">${w.length ? w.map((x) => score2(x.score)).join(", ") : "n/a"}</td>
<td class="num" data-label="${esc(H.gain)}">${w.length ? w.map((x) => `${pct(x.twapReturn)} / ${pctAbs(x.mdd)}`).join(", ") : "n/a"}</td>
<td class="proof-tx" data-label="${esc(H.tx)}">${tx ? `<a class="num" href="${tx}" data-tip="${esc(PROOFS.txTip)}" aria-description="${esc(PROOFS.txTip)}">${esc(short(r.settleSig!))}</a>` : "n/a"}<br>${CopyHash(r.settlementHash, PROOFS.hashTip)}</td>
<td data-label="${esc(H.actions)}"><div class="row-actions">${r.replayable ? `<a class="mini-btn" href="/replay?round=${esc(r.id)}">${icon("fa-play")} Replay</a>` : ""}<a class="mini-btn" href="/rounds/${esc(r.id)}/settled.json">${icon("fa-file-lines")} Proof</a>${CheckButton({ roundId: r.id, settlementHash: r.settlementHash, tx, label: "Check", cls: "mini-btn" })}</div>${CheckOut()}</td>
</tr>`;
  }).join("");
  return `<div class="table-wrap proofs-wrap" id="proofs-top" role="region" aria-label="${esc(PROOFS.region)}"><table class="tbl proofs" id="proofs-table"><thead><tr><th scope="col">${esc(H.round)}</th><th scope="col">${esc(H.winner)}</th><th scope="col" class="num">${esc(H.score)}</th><th scope="col" class="num">${esc(H.gain)}</th><th scope="col">${esc(H.tx)}</th><th scope="col">${esc(H.actions)}</th></tr></thead><tbody>${body}</tbody></table></div>
${Pager({ target: "proofs-table", page, size, total: rows.length, href: (p) => (p > 1 ? `/proofs?page=${p}` : "/proofs") })}`;
}

export function ProofsPage(site: Site, o: { cluster: string; programId: string; rows: ProofRow[]; page?: number }) {
  const page = clampPage(o.page ?? 1, o.rows.length, PROOFS_PAGE_SIZE);
  const body = `<section class="card" aria-labelledby="proofs-h">
<div class="section-head"><div>
<h1 id="proofs-h" class="section-title">${icon("fa-shield-halved")} ${esc(PROOFS.title)}</h1>
<p class="section-note">${esc(PROOFS.note)}</p>
</div><a class="net-pill" href="${explorer(o.cluster, "address", o.programId)}">${icon("fa-circle-nodes")} Program <span class="num">${esc(short(o.programId))}</span></a></div>
${o.rows.length ? ProofsTable(o.rows, o.cluster, page) : EdgeState("no-round", PROOFS.empty, { label: "Go to the arena", href: "/", icon: "fa-bolt" })}
</section>`;
  return Layout(site, { path: "/proofs", ...PAGES.proofs, active: "proofs" }, {
    cluster: o.cluster, programId: o.programId, body, scripts: `<script type="module" src="/check.js?v=${site.v["check.js"]}"></script>`,
  });
}
