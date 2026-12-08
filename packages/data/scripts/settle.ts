// Settle a drafted round from history, then verify the result offline from the snapshot and payload alone.
// Usage: node packages/data/scripts/settle.ts --snapshot <draft json> [--record dir] [--out file]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, pickOutcome, verifySettlement } from "@strata/engine";
import { clientFromEnv, settleFromApi, type FetchLike } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const snapFile = arg("--snapshot");
if (!snapFile) throw new Error("--snapshot <file> required");
const { snapshot } = JSON.parse(readFileSync(snapFile, "utf8"));
const record = arg("--record");
const out = arg("--out") ?? join(dirname(snapFile), basename(snapFile).replace(/^draft/, "settled"));

const recorded: Record<string, string> = {};
const recFetch: FetchLike = async (url, init) => {
  const res = await fetch(url, init);
  const body = await res.text();
  if (res.ok) recorded[url] = body;
  return { status: res.status, ok: res.ok, text: async () => body, headers: res.headers };
};
const cg = clientFromEnv(join(ROOT, ".env"), { fetch: recFetch });
const nowSec = Math.floor(Date.now() / 1000);
const { payload, hash, scoresScaled } = await settleFromApi(cg, snapshot, nowSec);
console.log(`round ${snapshot.roundId}  calls ${cg.calls}  settlement hash ${hash}`);
for (const sq of payload.squads) {
  const flags = sq.assets.map((a) => `${a.id.split(":").at(-1)!.slice(0, 6)}:${a.liquidity.reason}${a.frozenIntervals ? ` frozen ${a.frozenIntervals}` : ""}${a.returnClamps ? ` clamps ${a.returnClamps}` : ""}${a.basisClamped ? ` basis ${a.basisClamped}` : ""}${a.filled.some(Boolean) ? ` filled ${a.filled.filter(Boolean).length}` : ""}`);
  console.log(`${sq.archetype.padEnd(5)} score ${Number(sq.score).toFixed(6).padStart(10)}  twap ${(Number(sq.twapReturn) * 100).toFixed(3)}%  mdd ${(Number(sq.mdd) * 100).toFixed(3)}%  ${flags.join(", ")}`);
}
console.log("outcome if every squad were backed:", JSON.stringify(pickOutcome(scoresScaled, scoresScaled.map(() => 1n))));
const v = verifySettlement(JSON.parse(JSON.stringify(snapshot)), JSON.parse(JSON.stringify(payload)), hash);
console.log("offline verification:", v.ok ? "match" : v.problems.join("; "));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ snapshot, payload, hash }, null, 1));
console.log("payload written to", out.replace(ROOT + "/", ""));
if (record) {
  const file = join(record, basename(out));
  writeFileSync(file, cg.redact(canonicalJson({ nowSec, responses: recorded })));
  console.log(`recorded ${Object.keys(recorded).length} responses to ${file.replace(ROOT + "/", "")}`);
}
