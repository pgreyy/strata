// Replay check: the last replay frame must equal the settled scores exactly, and (with --round) the winner computed
// from those scores and the on-chain team pools must equal the program's stored winner mask.
//   node apps/web/scripts/replay-check.ts <settled.json>... [--round <id>]
import { readFileSync } from "node:fs";
import { pickOutcome } from "@strata/engine";
import { ArenaClient, RpcChain } from "@strata/oracle";
import { checkpointScores } from "../src/replay.ts";

const args = process.argv.slice(2);
const ri = args.indexOf("--round");
const files = args.filter((a, i) => a !== "--round" && i !== ri + 1);
let ok = true;
for (const f of files) {
  const j = JSON.parse(readFileSync(f, "utf8"));
  const { snapshot, payload } = j.snapshot ? j : { snapshot: j.snapshot, payload: j.payload };
  const frames = checkpointScores(snapshot, payload);
  const last = frames[frames.length - 1];
  const settled = payload.scoresScaled.slice(0, snapshot.squads.length);
  const same = last.k === payload.checkpoints.length - 1 && last.scores.every((s, i) => s.toString() === settled[i]);
  ok &&= same;
  console.log(`${same ? "MATCH" : "MISMATCH"} ${f}: ${frames.length} frames (price checks ${frames[0].k}-${last.k}), final ${last.scores.join(" ")} vs settled ${settled.join(" ")}`);
  if (ri >= 0 && payload.roundId === args[ri + 1]) {
    const arena = new ArenaClient(RpcChain.fromUrl(process.env.STRATA_RPC_URL ?? "https://api.devnet.solana.com"));
    const r = (await arena.round(BigInt(payload.roundId)))!;
    const o = pickOutcome(last.scores, r.factionPools.slice(0, r.factionCount));
    const mask = o.kind === "winners" ? o.mask : 0;
    const w = mask === r.winningFactionsMask;
    ok &&= w;
    console.log(`${w ? "MATCH" : "MISMATCH"} winner: replay ${o.kind === "winners" ? `teams ${o.factions.join(",")}` : `refund (${o.reason})`}, mask ${mask}; on-chain mask ${r.winningFactionsMask}, status ${r.status}`);
  }
}
process.exit(ok ? 0 : 1);
