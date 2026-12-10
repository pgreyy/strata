// Settled proofs: every settled round, newest first. Round, winning team with its assets, final score, return and max
// drawdown, settlement transaction (devnet explorer, shortened), and small Replay, Proof and Check actions in one row.
// On phones the same table scrolls sideways inside its frame, with the round column kept in view.
import type { ProofRow } from "../state.ts";
import { COPY, PAGES, POSITIONS, TEAMS, TERM } from "./copy.ts";
import { esc, explorer, icon, netName, pct, pctAbs, score2, short, utc, type Site } from "./format.ts";
import { Layout } from "./layout.ts";
import { CheckButton, CheckOut, CopyHash, CopyId } from "./settlement-check.ts";
import { EdgeState } from "./edge-state.ts";

export function ProofsTable(rows: ProofRow[], cluster: string) {
  const body = rows.map((r) => {
    const tx = r.settleSig ? explorer(cluster, "tx", r.settleSig) : "";
    const win = r.refund || !r.winners.length
      ? `<span class="muted">No winner: entries refunded</span>`
      : r.winners.map((w) => `<span class="team-name" data-team="${TEAMS[w.idx].key}">${icon(TEAMS[w.idx].icon)} ${esc(TEAMS[w.idx].short)}</span> <span class="muted num">(${esc(w.assets.join(" · "))})</span>`).join("<br>");
    const w = r.winners;
    return `<tr>
<th scope="row" class="sticky-col"><b>${esc(COPY.roundNo(r.no))}</b><br><span class="muted fine-inline">ended ${new Date(r.endTs * 1000).toUTCString().slice(5, 11)}, ${utc(r.endTs)}</span><br>${CopyId(r.id)}<br>${CopyHash(r.settlementHash)}</th>
<td>${win}</td>
<td class="num">${w.length ? w.map((x) => score2(x.score)).join(", ") : "n/a"}</td>
<td class="num">${w.length ? w.map((x) => `${pct(x.twapReturn)} / ${pctAbs(x.mdd)}`).join(", ") : "n/a"}</td>
<td class="num">${tx ? `<a href="${tx}">${esc(short(r.settleSig!))}</a>` : "n/a"}</td>
<td><div class="row-actions">${r.replayable ? `<a class="mini-btn" href="/replay?round=${esc(r.id)}">${icon("fa-play")} Replay</a>` : ""}<a class="mini-btn" href="/rounds/${esc(r.id)}/settled.json">${icon("fa-file-lines")} Proof</a>${CheckButton({ roundId: r.id, settlementHash: r.settlementHash, tx, label: "Check", cls: "mini-btn" })}</div>${CheckOut()}</td>
</tr>`;
  }).join("");
  return `<div class="table-wrap scroll-x" tabindex="0" role="region" aria-label="Settled rounds"><table class="tbl proofs"><thead><tr><th scope="col">Round</th><th scope="col">Winning ${TERM.one}</th><th scope="col" class="num">Final score</th><th scope="col" class="num">Return / max drawdown</th><th scope="col">Settlement tx</th><th scope="col">Actions</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

export function ProofsPage(site: Site, o: { cluster: string; programId: string; rows: ProofRow[] }) {
  const P = POSITIONS;
  const positions = `<section class="card" id="positions" aria-labelledby="pos-h" hidden>
<div class="section-head"><div><h2 id="pos-h" class="section-title">${icon("fa-list-check")} ${P.title}</h2><p class="section-note">${esc(P.note)}</p></div></div>
<div class="table-wrap scroll-x" id="pos-table" tabindex="0" role="region" aria-label="${P.title}" hidden><table class="tbl positions"><thead><tr>${P.head.map((h, i) => `<th scope="col"${i === 2 || i === 4 ? ` class="num"` : ""}>${h ? esc(h) : `<span class="sr-only">Action</span>`}</th>`).join("")}</tr></thead><tbody id="pos-body"></tbody></table></div>
<p class="prose" id="pos-empty" hidden>${esc(P.empty)} <a href="/">${P.emptyLink}</a>.</p>
<p class="claim-line" id="pos-msg" aria-live="polite"></p>
</section>`;
  const body = `<h1 class="sr-only">Settled Proofs</h1>
${positions}
<section class="card" aria-labelledby="proofs-h">
<div class="section-head"><div>
<h2 id="proofs-h" class="section-title">${icon("fa-shield-halved")} Settled rounds and on-chain proofs</h2>
<p class="section-note">Every settled round stores a SHA-256 fingerprint of every price and score on ${esc(netName(o.cluster))}. Check recomputes it in your browser from the published settled.json.</p>
</div><a class="net-pill" href="${explorer(o.cluster, "address", o.programId)}">${icon("fa-circle-nodes")} Program <span class="num">${esc(short(o.programId))}</span></a></div>
${o.rows.length ? ProofsTable(o.rows, o.cluster) : EdgeState("no-round", "No round has settled yet.", { label: "Go to the arena", href: "/", icon: "fa-bolt" })}
</section>`;
  return Layout(site, { path: "/proofs", ...PAGES.proofs, active: "proofs" }, {
    cluster: o.cluster, programId: o.programId, body, scripts: `<script type="module" src="/check.js?v=${site.v["check.js"]}"></script>`,
  });
}
