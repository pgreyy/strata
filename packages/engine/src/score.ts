// Path-dependent squad score: kappa * TWAP end return - lambda * MDD + archetype bonus; winner selection.
import { type Dec, D, ZERO, ONE, Decimal, mean, toScaledI64 } from "./decimal.ts";
import { squadReturns } from "./risk.ts";

export type Archetype = "VAULT" | "TREND" | "PACK" | "FADE";

/** Scores are passed to Anchor as i64 on this scale (1e8 = 1.0). */
export const SCORE_SCALE = 100_000_000n;

export type ScoreConfig = {
  lambdaDd: Dec;
  /** "scaled": score = kappa * (TWAP - lambda * MDD) + bonus, so both terms are volatility-normalized.
   *  "raw": spec-literal score = kappa * TWAP - lambda * MDD + bonus. MDD itself is always the raw path's. */
  mddMode: "scaled" | "raw";
  twapCheckpoints: number; // final N checkpoints averaged (spec: 3)
  vaultBonus: Dec;
  vaultBonusMaxMdd: Dec;
};

export type SquadRoundInput = {
  archetype: Archetype;
  weights: bigint[];
  kappa: Dec;
  /** assetReturns[i][h-1] = guarded return of asset i in interval k, k = 1..roundCheckpoints */
  assetReturns: Dec[][];
};

export type SquadScore = { twapReturn: Dec; mdd: Dec; bonus: Dec; score: Dec; scoreScaled: bigint; path: Dec[] };

/** Peak-to-trough drop over the path, including the starting level I_0 as a peak. */
export function maxDrawdown(path: Dec[]): Dec {
  let peak = path[0];
  let mdd = ZERO;
  for (const v of path) {
    if (v.gt(peak)) peak = v;
    const dd = peak.sub(v).div(peak);
    if (dd.gt(mdd)) mdd = dd;
  }
  return mdd;
}

const MIN_STEP = D("-0.99"); // a squad interval can never lose more than 99%, so the index stays positive

function indexPath(r: Dec[]): Dec[] {
  const path = [ONE];
  for (const x of r) path.push(path[path.length - 1].mul(ONE.add(Decimal.max(x, MIN_STEP))));
  return path;
}

export function scoreSquad(input: SquadRoundInput, c: ScoreConfig): SquadScore {
  let r = squadReturns(input.assetReturns, input.weights);
  if (input.archetype === "FADE") r = r.map((x) => x.neg()); // short basket: cooling hype scores positively
  if (r.length < c.twapCheckpoints) throw new Error("round shorter than TWAP window");
  const path = indexPath(r);
  const twapReturn = mean(path.slice(-c.twapCheckpoints)).sub(ONE);
  const mdd = maxDrawdown(path);
  const bonus = input.archetype === "VAULT" && mdd.lt(c.vaultBonusMaxMdd) ? c.vaultBonus : ZERO;
  const ddPenalty = c.lambdaDd.mul(mdd).mul(c.mddMode === "scaled" ? input.kappa : ONE);
  const score = input.kappa.mul(twapReturn).sub(ddPenalty).add(bonus);
  if (!score.isFinite()) throw new Error("score not finite");
  return { twapReturn, mdd, bonus, score, scoreScaled: toScaledI64(score, SCORE_SCALE), path };
}

export type Outcome =
  | { kind: "winners"; factions: number[]; mask: number }
  | { kind: "refund"; reason: "no_stakes" | "single_faction" | "winner_unbacked" };

/**
 * Winner = every faction holding the top scaled score (exact ties share the win; all-negative rounds pick
 * the least negative). Refund when fewer than 2 factions hold shares, or when the top-scoring faction has
 * no backers.
 */
export function pickOutcome(scoresScaled: bigint[], shares: bigint[]): Outcome {
  if (scoresScaled.length !== shares.length) throw new Error("length mismatch");
  const staked = shares.filter((s) => s > 0n).length;
  if (staked === 0) return { kind: "refund", reason: "no_stakes" };
  if (staked === 1) return { kind: "refund", reason: "single_faction" };
  const top = scoresScaled.reduce((a, b) => (b > a ? b : a));
  const factions = scoresScaled.map((s, i) => (s === top && shares[i] > 0n ? i : -1)).filter((i) => i >= 0);
  if (factions.length === 0) return { kind: "refund", reason: "winner_unbacked" };
  return { kind: "winners", factions, mask: factions.reduce((m, i) => m | (1 << i), 0) };
}
