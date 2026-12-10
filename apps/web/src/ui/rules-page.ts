// Rules & Scoring in a docs layout: a left sidebar with the current section marked (an "On this page" dropdown under
// 900px), a wide content column with large headings, hairline dividers, a numbered contents list and small mono labels.
// The formula is read from the engine config of the newest draft; the worked example from that round's settled.json.
import type { Replay } from "../replay.ts";
import type { ConfigView } from "../state.ts";
import { PAGES, RULES, RULES_DOC, TEAMS, TERM, type DocValues, type RulesValues } from "./copy.ts";
import { esc, icon, score2, type Site } from "./format.ts";
import { Layout } from "./layout.ts";

/** The README's worked example round. */
export const EXAMPLE_ROUND = "179684550000300";

function values(c: ConfigView | null): RulesValues {
  const p = (s: string | number, d = 3) => `${(Number(s) * 100).toFixed(d).replace(/0+$/, "").replace(/\.$/, "")}%`;
  return {
    lambda: c?.lambdaDd ?? "0.5", twapN: c?.twapCheckpoints ?? 3,
    vaultBonusPct: c ? p(c.vaultBonus) : "n/a", vaultBonusMaxMddPct: c ? p(c.vaultBonusMaxMdd) : "n/a",
    dropPct: c ? `${c.liquidityDropBps / 100}%` : "35%", rMaxPct: c ? `${c.rMaxBps / 100}%` : "35%", basisPct: c ? `${c.basisBandBps / 100}%` : "2%",
  };
}

function example(r: Replay | null) {
  if (!r) return `<p class="prose">${RULES_DOC.exampleNone}</p>`;
  const i = r.winners[0], x = r.results[i];
  const ret = Number(x.twapReturn) * 100, dd = Number(x.mdd) * 100, k = Number(x.kappa), b = Number(x.bonus) * 100;
  return `<div class="readout example">
<p class="readout-title">${RULES_DOC.exampleTitle}: Round #${r.no ?? ""} (<span class="num">${esc(r.roundId)}</span>), from its <a href="/rounds/${esc(r.roundId)}/settled.json">settled.json</a></p>
<p>${esc(r.teams[i])}: return <span class="num">${ret.toFixed(4)}%</span>, max drawdown <span class="num">${dd.toFixed(4)}%</span>, risk scale <span class="num">${k.toFixed(3)}</span>${b ? `, bonus <span class="num">${b.toFixed(4)}</span>` : ", no bonus"}.</p>
<p class="num">Score = ${k.toFixed(3)} x (${ret.toFixed(4)}% minus ${esc(r.lambdaDd)} x ${dd.toFixed(4)}%)${b ? ` + ${b.toFixed(4)}` : ""} = ${(Number(x.score) * 100).toFixed(4)}%, shown as ${score2(x.scoreScaled)}.</p>
<p>The other ${TERM.many} scored ${r.teams.map((n, j) => (j === i ? "" : `${esc(n)} <span class="num">${score2(r.results[j].scoreScaled)}</span>`)).filter(Boolean).join(", ")}, so ${esc(r.teams[i])} won.</p>
</div>`;
}

const cmd = (c: string) => `<div class="cmd-row"><code class="cmd">${esc(c)}</code><button type="button" class="mini-btn cmd-copy" data-copy="${esc(c)}" aria-label="${esc(RULES_DOC.copyCmd)}" title="${esc(RULES_DOC.copyCmd)}">${icon("fa-copy")}</button></div>`;
const tag = (k: string) => (k ? `<span class="doc-tag">${esc((RULES_DOC.label as Record<string, string>)[k])}</span>` : "");

function Toc(cls: string) {
  return `<ol class="${cls}">${RULES_DOC.sections.map((x) => `<li><a href="#${x.id}">${esc(x.title)}</a></li>`).join("")}</ol>`;
}

export function RulesPage(site: Site, o: { cluster: string; programId: string; config: ConfigView | null; example: Replay | null }) {
  const v = values(o.config);
  const n = o.config?.checkpoints ?? 24, mins = (o.config?.cadenceSec ?? 300) / 60;
  const d: DocValues = { ...v, n, mins, hours: Math.round((n * mins) / 60) };
  const formula = o.config?.mddMode === "raw"
    ? `Score = risk scale x average return of the last ${v.twapN} checkpoints minus ${v.lambda} x max drawdown + Vault bonus`
    : `Score = ${RULES.formulaWords(v)} + Vault bonus`;
  const R = RULES_DOC;
  const sec = (id: string, labels: string[], inner: string) => {
    const t = R.sections.find((x) => x.id === id)!;
    const i = R.sections.indexOf(t) + 1;
    return `<section class="doc-sec" id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h" class="doc-h2"><span class="doc-num num">${String(i).padStart(2, "0")}</span> ${esc(t.title)}</h2>${labels.length ? `<p class="doc-tags">${labels.map(tag).join("")}</p>` : ""}${inner}</section>`;
  };
  const p = (t: string) => `<p class="prose">${t}</p>`;
  const body = `<div class="docs">
<aside class="docs-side" aria-label="${R.onThisPage}">
<p class="docs-kicker">${R.docs}</p>
<nav class="docs-nav">${Toc("docs-links")}</nav>
</aside>
<article class="docs-main">
<h1 class="doc-title">${R.title}</h1>
<p class="doc-lead">${esc(R.lead)}</p>
<details class="docs-mobile"><summary>${R.onThisPage}</summary><nav>${Toc("docs-links")}</nav></details>
<section class="doc-sec doc-contents" aria-labelledby="contents-h"><h2 id="contents-h" class="doc-h2">${R.contents}</h2>${Toc("doc-toc")}</section>
${sec("overview", [], R.overview(d).map(p).join(""))}
${sec("round", ["draft", "chain"], `<ol class="prose-list">${R.round(d).map((x) => `<li><b>${x.b}</b> ${esc(x.t)} ${tag(x.label ?? "")}</li>`).join("")}</ol>${p(esc(R.roundNote))}`)}
${sec("teams", ["draft"], `<ul class="prose-list">${R.teams.map((x) => `<li>${icon(TEAMS[x.key].icon)} <b>${TEAMS[x.key].short}</b>: ${esc(x.t)}</li>`).join("")}</ul>${p(esc(R.screens))}`)}
${sec("scoring", ["offchain"], `<p class="formula-banner num">${esc(formula)}</p><p class="prose">${R.scoringIntro}</p><ul class="prose-list">${RULES.plain(v).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>${p(esc(R.replayNote(d)))}${example(o.example)}`)}
${sec("missing", ["offchain"], R.missing(d).map((x) => p(esc(x))).join(""))}
${sec("settlement", ["oracle", "chain"], `${R.settlement.map((x) => p(esc(x))).join("")}
<div class="table-wrap scroll-x" tabindex="0" role="region" aria-label="${esc(R.sections[5].title)}"><table class="tbl who"><thead><tr>${R.whoHead.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${R.who.map((x) => `<tr><th scope="row">${esc(x.what)}</th><td>${esc(x.who)}</td><td>${tag(x.label)}</td></tr>`).join("")}</tbody></table></div>
<p class="prose" id="ties">${esc(R.ties)}</p>`)}
${sec("verify", ["offchain"], `${p(esc(R.verifyIds))}${[`curl -O ${site.url}/rounds/<round id>/settled.json`, "npm run round:verify -- settled.json <settlement hash>"].map(cmd).join("")}${R.verify.map(p).join("")}`)}
${sec("points", ["chain"], `<ul class="prose-list">${R.points.map((x) => `<li>${x.t} ${tag(x.label)}</li>`).join("")}</ul>`)}
${sec("limits", [], `<ul class="prose-list">${R.limits.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`)}
</article>
</div>`;
  return Layout(site, { path: "/rules", ...PAGES.rules, active: "rules", wide: true }, { cluster: o.cluster, programId: o.programId, body });
}

export function NotFoundPage(site: Site, o: { cluster: string; programId: string }) {
  return Layout(site, { path: "/404", ...PAGES.notFound }, {
    cluster: o.cluster, programId: o.programId,
    body: `<section class="card"><h1 class="page-title">Page not found</h1><p class="prose">There is nothing at this address.</p><p><a class="btn btn-primary" href="/">${icon("fa-bolt")} Go to the arena</a></p></section>`,
  });
}
