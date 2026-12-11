// Rules and scoring in a docs layout: a 220px sidebar that is the contents (the current section marked; an "On this
// page" dropdown under 900px) and a text column right beside it. Prose stays about 70 characters wide; the teams table,
// the formula card, the worked example and the commands take the rest of the width. Numbers come from the engine
// config of the newest draft; the worked example from a real settled.json.
import type { Replay } from "../replay.ts";
import type { ConfigView } from "../state.ts";
import { PAGES, RULES_DOC, TEAMS, TERM, type DocValues, type RulesValues } from "./copy.ts";
import { esc, icon, pct, pctAbs, score2, type Site } from "./format.ts";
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

const R = RULES_DOC;
const p = (t: string) => `<p class="prose">${t}</p>`;
const cmd = (c: string) => `<div class="cmd-row"><code class="cmd">${esc(c)}</code><button type="button" class="mini-btn cmd-copy" data-copy="${esc(c)}" aria-label="${esc(R.copyCmd)}" title="${esc(R.copyCmd)}">${icon("fa-copy")}</button></div>`;

/** The worked example: every team's settled values, the same columns as the replay's final breakdown. */
function example(r: Replay | null) {
  if (!r) return p(esc(R.exampleNone));
  const rows = r.teams.map((name, i) => {
    const x = r.results[i], t = TEAMS[i], win = r.winners.includes(i);
    return `<tr${win ? ` class="win"` : ""}><th scope="row" data-label="${TERM.One}"><span class="team-name" data-team="${t.key}">${icon(t.icon)} ${esc(name)}</span></th>
<td class="num" data-label="Return">${pct(x.twapReturn)}</td><td class="num" data-label="Max drawdown">${pctAbs(x.mdd)}</td>
<td class="num" data-label="Risk scale">x${Number(x.kappa).toFixed(2)}</td><td class="num" data-label="Bonus">${Number(x.bonus) ? `+${(Number(x.bonus) * 100).toFixed(3)}` : "0"}</td>
<td class="num" data-label="Score"><b>${score2(x.scoreScaled)}</b></td><td data-label="Result">${win ? `<b class="win-tag">${icon("fa-trophy")} Winner</b>` : `<span class="muted">Not placed</span>`}</td></tr>`;
  }).join("");
  return `<div class="doc-wide"><p class="doc-caption">${esc(R.exampleTitle(String(r.no ?? ""), r.roundId))}, from its <a href="/rounds/${esc(r.roundId)}/settled.json">settled.json</a></p>
<div class="table-wrap"><table class="tbl stack"><thead><tr><th scope="col">${TERM.One}</th><th scope="col" class="num">Return</th><th scope="col" class="num">Max drawdown</th><th scope="col" class="num">Risk scale</th><th scope="col" class="num">Bonus</th><th scope="col" class="num">Score</th><th scope="col">Result</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

const Toc = (cls: string) => `<ol class="${cls}">${R.sections.map((x) => `<li><a href="#${x.id}">${esc(x.title)}</a></li>`).join("")}</ol>`;

export function RulesPage(site: Site, o: { cluster: string; programId: string; config: ConfigView | null; example: Replay | null }) {
  const v = values(o.config);
  const n = o.config?.checkpoints ?? 24, mins = (o.config?.cadenceSec ?? 300) / 60;
  const d: DocValues = { ...v, n, mins, hours: Math.round((n * mins) / 60) };
  const sec = (id: string, inner: string) => {
    const t = R.sections.find((x) => x.id === id)!;
    return `<section class="doc-sec" id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h" class="doc-h2">${esc(t.title)}</h2>${inner}</section>`;
  };
  const url = site.url;
  const body = `<div class="docs">
<aside class="docs-side" aria-label="${R.onThisPage}"><nav class="docs-nav">${Toc("docs-links")}</nav></aside>
<article class="docs-main">
<h1 class="doc-title">${R.title}</h1>
<p class="doc-lead">${esc(R.lead)}</p>
<details class="docs-mobile"><summary>${R.onThisPage}</summary><nav>${Toc("docs-links")}</nav></details>
${sec("overview", p(esc(R.overview(d))))}
${sec("rounds", `<dl class="doc-steps">${R.rounds(d).map((x) => `<div><dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join("")}</dl>`)}
${sec("boost", `<dl class="doc-steps">${R.boost.map((x) => `<div><dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join("")}</dl>${p(esc(R.boostNote))}`)}
${sec("teams", `<div class="doc-wide table-wrap scroll-x" tabindex="0" role="region" aria-label="${esc(R.sections.find((x) => x.id === "teams")!.title)}"><table class="tbl"><thead><tr>${R.teamsHead.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${R.teams.map((x) => `<tr><th scope="row"><span class="team-name" data-team="${TEAMS[x.key].key}">${icon(TEAMS[x.key].icon)} ${TEAMS[x.key].short}</span></th><td>${esc(x.pick)}</td><td>${esc(x.assets)}</td></tr>`).join("")}</tbody></table></div>`)}
${sec("scoring", `<p class="formula-banner doc-wide">${esc(R.formula(v))}</p><dl class="doc-defs">${R.defs(v).map((x) => `<div><dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join("")}</dl>${example(o.example)}`)}
${sec("gaps", `<ul class="prose-list">${R.gaps(d).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`)}
${sec("settlement", p(esc(R.settlement)) + p(esc(R.badges)))}
${sec("verify", `${p(R.verify.button)}${p(esc(R.verify.cmds))}<div class="doc-wide doc-cmds">${cmd(`curl -O ${url}/rounds/<round id>/settled.json`)}${cmd("npm run round:verify -- settled.json <fingerprint>")}</div>${p(esc(R.verify.oracle))}<div class="doc-wide doc-cmds">${cmd("npm run oracle -- verify --round <round id>")}</div>`)}
${sec("points", p(esc(R.points)) + p(R.pointsCollect))}
${sec("limits", `<ul class="prose-list">${R.limits.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`)}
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
