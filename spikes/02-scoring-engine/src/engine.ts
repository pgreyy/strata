// End-to-end round scoring: lookback -> ERC weights + squad sigma -> kappa -> 24h guarded path -> scores.
import { type Dec, D, Decimal, stdev } from "./decimal.ts";
import { applyBasisGuard, guardedReturns, type MarketKind } from "./guards.ts";
import { ercWeights, kappas, logReturnSigma, squadReturns, type KappaConfig } from "./risk.ts";
import { scoreSquad, type Archetype, type ScoreConfig, type SquadScore } from "./score.ts";

export type EngineConfig = KappaConfig & ScoreConfig & { rMaxBps: number; basisBandBps: number; roundHours: number };

/** Defaults tuned in Spike 02 (see docs/SPIKE_NOTES.md). Hourly sigmas are fractions (0.001 = 0.1% per hour). */
export const DEFAULTS: EngineConfig = {
  sigmaMin: D("0.001"),
  sigmaLow: D("0.0025"),
  sigmaHigh: D("0.05"),
  kappaMin: D("0.25"),
  kappaMax: D("4"),
  lambdaDd: D("0.5"),
  mddMode: "scaled",
  twapHours: 3,
  vaultBonus: D("0.0025"),
  vaultBonusMaxMdd: D("0.01"),
  rMaxBps: 3500,
  basisBandBps: 200,
  roundHours: 24,
};

export type AssetSeries = {
  id: string;
  kind: MarketKind;
  hours: number[]; // shared hourly grid
  price: Dec[];
  /** health[i] for round checkpoints (lookback ignores it); null = all healthy */
  health?: boolean[] | null;
};
export type SquadInput = { archetype: Archetype; assets: AssetSeries[] };

export type SquadResult = SquadScore & {
  archetype: Archetype;
  weights: bigint[];
  assetSigmas: Dec[];
  squadSigma: Dec;
  kappa: Dec;
  flags: { basisClampedHours: number; returnClamps: number; frozenHours: number };
};

/**
 * Score one round. Grid indices [0, roundStart] are the lookback; [roundStart, roundStart + roundHours] the
 * round (roundHours + 1 checkpoints, I_0 at roundStart).
 */
export function scoreRound(squads: SquadInput[], roundStart: number, c: EngineConfig = DEFAULTS): { target: Dec; results: SquadResult[] } {
  const prepared = squads.map((sq) => {
    const assets = sq.assets.map((a) => {
      if (a.price.length < roundStart + c.roundHours + 1) throw new Error(`${a.id}: series too short`);
      const g = applyBasisGuard(a.hours, a.price, a.kind, c.basisBandBps);
      const look = g.price.slice(0, roundStart + 1);
      const sigma = logReturnSigma(look, c.sigmaMin);
      const histR = guardedReturns(look, null, c.rMaxBps).r;
      const roundPx = g.price.slice(roundStart, roundStart + c.roundHours + 1);
      const health = a.health ? a.health.slice(roundStart, roundStart + c.roundHours + 1) : null;
      const rr = guardedReturns(roundPx, health, c.rMaxBps);
      const basisClampedHours = g.clamped.slice(roundStart + 1, roundStart + c.roundHours + 1).filter(Boolean).length;
      return { sigma, histR, rr, basisClampedHours };
    });
    const weights = ercWeights(assets.map((a) => a.sigma), c.sigmaMin);
    const squadSigma = Decimal.max(stdev(squadReturns(assets.map((a) => a.histR), weights)), c.sigmaMin);
    return { sq, assets, weights, squadSigma };
  });
  const { target, kappa } = kappas(prepared.map((p) => p.squadSigma), c);
  const results = prepared.map((p, i): SquadResult => {
    const s = scoreSquad({ archetype: p.sq.archetype, weights: p.weights, kappa: kappa[i], assetReturns: p.assets.map((a) => a.rr.r) }, c);
    return {
      ...s, archetype: p.sq.archetype, weights: p.weights, assetSigmas: p.assets.map((a) => a.sigma), squadSigma: p.squadSigma, kappa: kappa[i],
      flags: {
        basisClampedHours: p.assets.reduce((n, a) => n + a.basisClampedHours, 0),
        returnClamps: p.assets.reduce((n, a) => n + a.rr.clamped.filter(Boolean).length, 0),
        frozenHours: p.assets.reduce((n, a) => n + a.rr.frozen.filter(Boolean).length, 0),
      },
    };
  });
  return { target, results };
}
