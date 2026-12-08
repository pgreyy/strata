// Replay the last 24 completed hours of the Spike 01 Analyst fixtures as a round (first 144 hours = lookback).
import { DEFAULTS, scoreRound, type EngineConfig } from "./src/engine.ts";
import { replaySquads } from "./src/fixtures.ts";
import { pickOutcome } from "./src/score.ts";
import { WEIGHT_SCALE } from "./src/risk.ts";

export function replay(c: EngineConfig = DEFAULTS) {
  const { squads, endHour } = replaySquads(168);
  const roundStart = 168 - 1 - c.roundHours;
  return { endHour, roundStart, ...scoreRound(squads, roundStart, c), squads };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pct = (x: any, dp = 3) => `${x.mul(100).toFixed(dp)}%`;
  for (const mode of ["scaled", "raw"] as const) {
    const r = replay({ ...DEFAULTS, mddMode: mode });
    console.log(`\nmddMode=${mode}  round ends ${new Date(r.endHour * 1000).toISOString()}  sigma_target=${pct(r.target)}/h`);
    for (const s of r.results) {
      const w = s.weights.map((x) => (Number(x) / Number(WEIGHT_SCALE)).toFixed(3)).join("/");
      console.log(`${s.archetype.padEnd(5)} w=${w.padEnd(17)} sigma_S=${pct(s.squadSigma).padEnd(8)} kappa=${s.kappa.toFixed(3).padEnd(6)} twap=${pct(s.twapReturn).padEnd(9)} mdd=${pct(s.mdd).padEnd(8)} bonus=${pct(s.bonus, 2).padEnd(6)} score=${s.scoreScaled} flags=${JSON.stringify(s.flags)}`);
    }
    const scores = r.results.map((s) => s.scoreScaled);
    console.log("outcome (all factions staked):", JSON.stringify(pickOutcome(scores, scores.map(() => 1n))));
  }
}
