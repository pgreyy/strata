// Recompute a published settlement from its snapshot and payload alone (no API key, no network) and compare hashes.
// Usage: node packages/engine/scripts/verify.ts <settled.json> [expected hash, e.g. the on-chain settlement_hash hex]
// The file holds { snapshot, payload, hash }. Exit code 0 = match, 1 = mismatch.
import { readFileSync } from "node:fs";
import { pickOutcome, snapshotHash, verifySettlement } from "../src/index.ts";

const [file, expected] = process.argv.slice(2);
if (!file) { console.error("usage: verify.ts <settled.json> [expected-hash]"); process.exit(2); }
const { snapshot, payload, hash } = JSON.parse(readFileSync(file, "utf8"));
const want = (expected ?? hash)?.toLowerCase();
const v = verifySettlement(snapshot, payload, want);
console.log(`round ${snapshot.roundId}  cadence ${snapshot.cadenceSec}s  ${new Date(snapshot.startTs * 1000).toISOString()} -> ${new Date(snapshot.endTs * 1000).toISOString()}`);
console.log(`snapshot hash    ${snapshotHash(snapshot)}`);
console.log(`recomputed hash  ${v.hash}`);
if (want) console.log(`expected hash    ${want}`);
payload.squads.forEach((s: any, i: number) => console.log(`  ${i} ${s.archetype.padEnd(5)} score ${s.scoreScaled}`));
console.log("top score (if every squad was backed):", JSON.stringify(pickOutcome(payload.scoresScaled.slice(0, payload.squads.length).map(BigInt), payload.squads.map(() => 1n))));
console.log(v.ok ? "MATCH" : `MISMATCH: ${v.problems.join("; ")}`);
process.exit(v.ok ? 0 : 1);
