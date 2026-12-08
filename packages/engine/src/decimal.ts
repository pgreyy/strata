// Deterministic decimal setup shared by the scoring engine. 40 significant digits, banker's rounding.
import { Decimal as DecimalBase } from "decimal.js";

export const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_EVEN, toExpNeg: -60, toExpPos: 60 });
export type Dec = DecimalBase;

export const D = (x: string | number | bigint | Dec): Dec =>
  new Decimal(typeof x === "bigint" ? x.toString() : (x as string | number | Dec));

export const ZERO = D(0);
export const ONE = D(1);

/** Parse an API value (number or numeric string) into a finite Decimal, or throw. */
export function parseNum(v: unknown, what: string): Dec {
  if (typeof v !== "number" && typeof v !== "string") throw new Error(`${what}: not numeric (${String(v)})`);
  if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`${what}: not finite`);
  const d = D(String(v));
  if (!d.isFinite()) throw new Error(`${what}: not finite`);
  return d;
}

export const I64_MAX = 2n ** 63n - 1n;
export const I64_MIN = -(2n ** 63n);

/** Scale a decimal to an integer (round half to even) and check it fits an i64. */
export function toScaledI64(x: Dec, scale: bigint): bigint {
  const v = BigInt(x.mul(scale.toString()).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0));
  if (v > I64_MAX || v < I64_MIN) throw new Error("MathOverflow: score exceeds i64");
  return v;
}

export const clampDec = (x: Dec, lo: Dec, hi: Dec): Dec => Decimal.min(hi, Decimal.max(lo, x));

export function mean(xs: Dec[]): Dec {
  if (xs.length === 0) throw new Error("mean of empty list");
  return xs.reduce((a, b) => a.add(b), ZERO).div(xs.length);
}

/** Sample standard deviation (n - 1). */
export function stdev(xs: Dec[]): Dec {
  if (xs.length < 2) throw new Error("stdev needs at least 2 values");
  const m = mean(xs);
  return xs.reduce((a, x) => a.add(x.sub(m).pow(2)), ZERO).div(xs.length - 1).sqrt();
}

export function median(xs: Dec[]): Dec {
  if (xs.length === 0) throw new Error("median of empty list");
  const s = [...xs].sort((a, b) => a.cmp(b));
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : s[m - 1].add(s[m]).div(2);
}
