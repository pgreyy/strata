// Inverse-volatility (equal risk contribution) weights and cross-squad volatility scaling.
import { type Dec, D, Decimal, ZERO, clampDec, median, stdev } from "./decimal.ts";

/** Weights are integers summing to exactly WEIGHT_SCALE (1e9 = 1.0). */
export const WEIGHT_SCALE = 1_000_000_000n;

/** Trailing per-interval log-return volatility, floored at sigmaMin. */
export function logReturnSigma(price: Dec[], sigmaMin: Dec): Dec {
  if (price.length < 3) throw new Error("need at least 3 prices");
  const lr: Dec[] = [];
  for (let i = 1; i < price.length; i++) lr.push(price[i].div(price[i - 1]).ln());
  return Decimal.max(stdev(lr), sigmaMin);
}

/** w_i = (1/sigma_i) / sum(1/sigma_k) on WEIGHT_SCALE; largest-remainder rounding makes the sum exact. */
export function ercWeights(sigmas: Dec[], sigmaMin: Dec): bigint[] {
  if (sigmas.length === 0) throw new Error("no assets");
  const inv = sigmas.map((s) => {
    if (!s.isFinite() || s.isNaN()) throw new Error("sigma not finite");
    return D(1).div(Decimal.max(s, sigmaMin));
  });
  const total = inv.reduce((a, b) => a.add(b), ZERO);
  const exact = inv.map((x) => x.div(total).mul(WEIGHT_SCALE.toString()));
  const w = exact.map((x) => BigInt(x.floor().toFixed(0)));
  let rem = WEIGHT_SCALE - w.reduce((a, b) => a + b, 0n);
  const order = exact.map((x, i) => ({ i, frac: x.sub(x.floor()) })).sort((a, b) => b.frac.cmp(a.frac) || a.i - b.i);
  for (let k = 0; rem > 0n; k = (k + 1) % order.length, rem--) w[order[k].i] += 1n;
  if (w.some((x) => x <= 0n)) throw new Error("non-positive weight");
  return w;
}

/** r_S,k = sum_i w_i * r_i,k */
export function squadReturns(assetReturns: Dec[][], weights: bigint[]): Dec[] {
  if (assetReturns.length !== weights.length) throw new Error("weights / assets length mismatch");
  const n = assetReturns[0].length;
  if (assetReturns.some((r) => r.length !== n)) throw new Error("return series length mismatch");
  const wd = weights.map((w) => D(w).div(WEIGHT_SCALE.toString()));
  const out: Dec[] = [];
  for (let k = 0; k < n; k++) out.push(assetReturns.reduce((a, r, i) => a.add(wd[i].mul(r[k])), ZERO));
  return out;
}

export type KappaConfig = { sigmaMin: Dec; sigmaLow: Dec; sigmaHigh: Dec; kappaMin: Dec; kappaMax: Dec };

/** sigma_target = clamp(median(squad sigmas), sigmaLow, sigmaHigh); kappa_S = clamp(target / sigma_S, kappaMin, kappaMax). */
export function kappas(squadSigmas: Dec[], c: KappaConfig): { target: Dec; kappa: Dec[] } {
  const target = clampDec(median(squadSigmas), c.sigmaLow, c.sigmaHigh);
  return { target, kappa: squadSigmas.map((s) => clampDec(target.div(Decimal.max(s, c.sigmaMin)), c.kappaMin, c.kappaMax)) };
}
