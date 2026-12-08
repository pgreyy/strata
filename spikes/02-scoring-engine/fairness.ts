// Monte Carlo fairness: zero-drift random walks with each squad's real volatility. A fair formula gives each
// squad roughly 1/4 of the wins. Deterministic PRNG so results repeat exactly.
import { D, type Dec } from "./src/decimal.ts";
import { DEFAULTS, type EngineConfig } from "./src/engine.ts";
import { kappas, WEIGHT_SCALE } from "./src/risk.ts";
import { pickOutcome, scoreSquad, type Archetype } from "./src/score.ts";

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gaussian(rand: () => number) {
  const u = Math.max(rand(), 1e-12), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Squad hourly sigmas measured in the real-fixture replay (VAULT, TREND, PACK, FADE). */
export const REPLAY_SIGMAS = ["0.00233", "0.01654", "0.03206", "0.01427"];
const ARCH: Archetype[] = ["VAULT", "TREND", "PACK", "FADE"];

export function winShares(c: EngineConfig, rounds: number, seed = 42, sigmas = REPLAY_SIGMAS): number[] {
  const sig = sigmas.map((s) => D(s));
  const { kappa } = kappas(sig, c);
  const rand = mulberry32(seed);
  const wins = [0, 0, 0, 0];
  for (let k = 0; k < rounds; k++) {
    const scores = ARCH.map((a, i) => {
      const r: Dec[] = [];
      for (let h = 0; h < c.roundHours; h++) r.push(D((gaussian(rand) * Number(sigmas[i])).toFixed(10)));
      return scoreSquad({ archetype: a, weights: [WEIGHT_SCALE], kappa: kappa[i], assetReturns: [r] }, c).scoreScaled;
    });
    const o = pickOutcome(scores, [1n, 1n, 1n, 1n]);
    if (o.kind === "winners") for (const f of o.factions) wins[f] += 1 / o.factions.length;
  }
  return wins.map((w) => w / rounds);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const N = Number(process.argv[2] ?? 2000);
  const variants: [string, EngineConfig][] = [
    ["scaled MDD, bonus 0.25%", DEFAULTS],
    ["scaled MDD, no bonus", { ...DEFAULTS, vaultBonus: D(0) }],
    ["raw MDD (spec literal), bonus 0.25%", { ...DEFAULTS, mddMode: "raw" }],
    ["raw MDD, no bonus", { ...DEFAULTS, mddMode: "raw", vaultBonus: D(0) }],
  ];
  console.log(`rounds=${N}  win share VAULT / TREND / PACK / FADE`);
  for (const [name, c] of variants) console.log(name.padEnd(38), winShares(c, N).map((x) => (x * 100).toFixed(1).padStart(5) + "%").join(" "));
}
