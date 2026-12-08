// Draft a round live and print the picks. Optional --record <dir> saves every response (key redacted) for offline
// replay tests. --backdate <sec> drafts as if it were that long ago (to settle a finished round right away).
// Usage: node packages/data/scripts/draft.ts [--cadence 3600|300] [--backdate sec] [--record dir] [--out file]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "@strata/engine";
import { clientFromEnv, draftRound, type FetchLike } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const cadence = Number(arg("--cadence") ?? 3600);
const record = arg("--record");
const out = arg("--out") ?? join(ROOT, "packages", "data", ".rounds", `draft-${cadence}.json`);

const recorded: Record<string, string> = {};
const recFetch: FetchLike = async (url, init) => {
  const res = await fetch(url, init);
  const body = await res.text();
  if (res.ok) recorded[url] = body;
  return { status: res.status, ok: res.ok, text: async () => body, headers: res.headers };
};

const cg = clientFromEnv(join(ROOT, ".env"), { fetch: recFetch });
const nowSec = Math.floor(Date.now() / 1000) - Number(arg("--backdate") ?? 0);
const t0 = Date.now();
const r = await draftRound(cg, { roundId: `smoke-${cadence}-${nowSec}`, cadenceSec: cadence, nowSec });
console.log(`cadence ${cadence}s  start ${new Date(r.snapshot.startTs * 1000).toISOString()}  end ${new Date(r.snapshot.endTs * 1000).toISOString()}`);
console.log(`calls ${r.calls}  ${((Date.now() - t0) / 1000).toFixed(1)} s  snapshot ${r.snapshotHash}`);
for (const sq of r.snapshot.squads) {
  console.log(`${sq.archetype.padEnd(5)} kappa ${Number(sq.kappa).toFixed(3)}  sigma ${Number(sq.squadSigma).toFixed(5)}`);
  for (const a of sq.assets) console.log(`   ${a.symbol.padEnd(16)} w ${(Number(a.weight) / 1e7).toFixed(2).padStart(6)}%  reserve ${a.reserveUsdAtDraft ? "$" + Math.round(Number(a.reserveUsdAtDraft)).toLocaleString("en-US") : "-"}  filled ${a.lookbackFilled}  ${r.picks[a.id].why}`);
}
const reasons = new Map<string, number>();
for (const x of r.rejected) { const k = x.reason.replace(/\d+ missing/, "N missing"); reasons.set(k, (reasons.get(k) ?? 0) + 1); }
console.log("rejections:", [...reasons].map(([k, v]) => `${k} x${v}`).join("; "));

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ snapshot: r.snapshot, snapshotHash: r.snapshotHash, picks: r.picks }, null, 1));
console.log("snapshot written to", out.replace(ROOT + "/", ""));
if (record) {
  // coins/list is ~4 MB: keep only coins that appear in a recorded RWA markets response
  const rwaIds = new Set<string>();
  for (const [u, b] of Object.entries(recorded)) if (u.includes("/coins/markets")) for (const c of JSON.parse(b)) rwaIds.add(c.id);
  for (const u of Object.keys(recorded)) if (u.includes("/coins/list")) recorded[u] = JSON.stringify(JSON.parse(recorded[u]).filter((c: any) => rwaIds.has(c.id)));
  mkdirSync(record, { recursive: true });
  const file = join(record, `draft-${cadence}${arg("--backdate") ? "-backdated" : ""}.json`);
  writeFileSync(file, cg.redact(canonicalJson({ nowSec, cadence, responses: recorded })));
  console.log(`recorded ${Object.keys(recorded).length} responses to ${file.replace(ROOT + "/", "")}`);
}
