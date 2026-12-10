// Engine configuration per cadence. Volatility constants were tuned on hourly data (docs/SPIKE_NOTES.md, Spike 02) and are
// scaled by sqrt(cadence / 1h) for other cadences, so a 5-minute demo round behaves like an hourly round, faster.
// The VAULT bonus and its MDD threshold are in return units too, so they scale the same way (else VAULT is favored).
import { type Dec, D } from "./decimal.ts";
import type { KappaConfig } from "./risk.ts";
import type { ScoreConfig } from "./score.ts";

export const HOURLY = 3600;
export const DEMO_5M = 300;

export type EngineConfig = KappaConfig & ScoreConfig & {
  cadenceSec: number;
  /** checkpoints in the round after the start (spec: 24) */
  roundCheckpoints: number;
  /** checkpoints of history used for sigma (spec: 168) */
  lookbackCheckpoints: number;
  /** max gap-filled checkpoints allowed in the lookback before an asset is rejected at draft */
  maxFilledLookback: number;
  rMaxBps: number;
  basisBandBps: number;
  liquidityDropBps: number;
};

/** Hourly sigma constants (fractions per hour). */
const HOURLY_SIGMA = { sigmaMin: "0.001", sigmaLow: "0.0025", sigmaHigh: "0.05" };
const HOURLY_VAULT = { vaultBonus: "0.0025", vaultBonusMaxMdd: "0.01" };

export function engineConfig(cadenceSec: number = HOURLY): EngineConfig {
  if (!Number.isInteger(cadenceSec) || cadenceSec < 60 || 86_400 % cadenceSec !== 0) throw new Error(`unsupported cadence ${cadenceSec}s`);
  const scale = D(cadenceSec).div(HOURLY).sqrt();
  const s = (x: string): Dec => D(x).mul(scale).toDecimalPlaces(12);
  return {
    cadenceSec,
    roundCheckpoints: 24,
    lookbackCheckpoints: 168,
    // hourly: 6 of 168; demo: 10% (17 of 168), since small Solana pools often have no trade in a 5-minute bar
    maxFilledLookback: cadenceSec >= HOURLY ? 6 : 17,
    sigmaMin: s(HOURLY_SIGMA.sigmaMin),
    sigmaLow: s(HOURLY_SIGMA.sigmaLow),
    sigmaHigh: s(HOURLY_SIGMA.sigmaHigh),
    kappaMin: D("0.25"),
    kappaMax: D("4"),
    lambdaDd: D("0.5"),
    mddMode: "scaled",
    twapCheckpoints: 3,
    vaultBonus: s(HOURLY_VAULT.vaultBonus),
    vaultBonusMaxMdd: s(HOURLY_VAULT.vaultBonusMaxMdd),
    rMaxBps: 3500,
    basisBandBps: 200,
    liquidityDropBps: 3500,
  };
}

/** Bars a data source must return for one round: lookback + round + slack (Phase 1 rule: at least 200). */
export const BARS_NEEDED = 200;

/** Serializable view of a config, stored in snapshots and payloads so settlement can prove what it used. */
export function configRecord(c: EngineConfig): Record<string, string | number> {
  return {
    cadenceSec: c.cadenceSec, roundCheckpoints: c.roundCheckpoints, lookbackCheckpoints: c.lookbackCheckpoints, maxFilledLookback: c.maxFilledLookback,
    sigmaMin: c.sigmaMin.toString(), sigmaLow: c.sigmaLow.toString(), sigmaHigh: c.sigmaHigh.toString(), kappaMin: c.kappaMin.toString(), kappaMax: c.kappaMax.toString(),
    lambdaDd: c.lambdaDd.toString(), mddMode: c.mddMode, twapCheckpoints: c.twapCheckpoints, vaultBonus: c.vaultBonus.toString(), vaultBonusMaxMdd: c.vaultBonusMaxMdd.toString(),
    rMaxBps: c.rMaxBps, basisBandBps: c.basisBandBps, liquidityDropBps: c.liquidityDropBps,
  };
}

/** Inverse of configRecord: rebuild the exact config a snapshot was drafted with (for offline recomputation). */
export function configFromRecord(r: Record<string, string | number>): EngineConfig {
  const num = (k: string) => { const v = r[k]; if (typeof v !== "number") throw new Error(`config record: ${k} must be a number`); return v; };
  const dec = (k: string) => { const v = r[k]; if (typeof v !== "string") throw new Error(`config record: ${k} must be a string`); return D(v); };
  if (r.mddMode !== "scaled" && r.mddMode !== "raw") throw new Error("config record: bad mddMode");
  const c: EngineConfig = {
    cadenceSec: num("cadenceSec"), roundCheckpoints: num("roundCheckpoints"), lookbackCheckpoints: num("lookbackCheckpoints"), maxFilledLookback: num("maxFilledLookback"),
    sigmaMin: dec("sigmaMin"), sigmaLow: dec("sigmaLow"), sigmaHigh: dec("sigmaHigh"), kappaMin: dec("kappaMin"), kappaMax: dec("kappaMax"),
    lambdaDd: dec("lambdaDd"), mddMode: r.mddMode, twapCheckpoints: num("twapCheckpoints"), vaultBonus: dec("vaultBonus"), vaultBonusMaxMdd: dec("vaultBonusMaxMdd"),
    rMaxBps: num("rMaxBps"), basisBandBps: num("basisBandBps"), liquidityDropBps: num("liquidityDropBps"),
  };
  const back = configRecord(c);
  const keys = Object.keys(back).sort();
  if (keys.join() !== Object.keys(r).sort().join() || keys.some((k) => String(back[k]) !== String(r[k]))) throw new Error("config record does not round-trip");
  return c;
}
