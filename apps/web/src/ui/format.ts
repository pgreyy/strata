// Shared formatting for the server-rendered UI units. Returns: signed percent. Scores: two decimals, in percent of
// risk-scaled return (scaled i64 / 1e6), with a sign.

export type Site = { url: string; v: Record<string, string> };

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
export const short = (h: string, a = 6, b = 6) => (h.length > a + b + 3 ? `${h.slice(0, a)}...${h.slice(-b)}` : h);
export const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** Fraction to a signed percent: 0.01243 -> "+1.24%". */
export function pct(frac: number | string, digits = 2): string {
  const v = Number(frac) * 100;
  if (Math.abs(v) < 0.5 / 10 ** digits) return `${(0).toFixed(digits)}%`;
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}
/** Fraction to an unsigned percent: max drawdown. */
export const pctAbs = (frac: number | string, digits = 2) => `${(Math.abs(Number(frac)) * 100).toFixed(digits)}%`;
/** Scaled score (1e8 = 1.0) to a signed two-decimal percent figure: 3771318 -> "+3.77". */
export function score2(scaled: string | number | bigint): string {
  const v = Number(scaled) / 1e6;
  return `${v > 0.004 ? "+" : ""}${v.toFixed(2)}`;
}
/** A percent number (already x100) with a sign and two decimals. */
export const signed2 = (v: number) => `${v > 0.004 ? "+" : ""}${v.toFixed(2)}`;
export const tone = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : "");

/** Font Awesome icon. Decorative unless a label is given. */
export const icon = (cls: string, label?: string, family = "fa-solid") =>
  label ? `<i class="${family} ${cls}" role="img" aria-label="${esc(label)}"></i>` : `<i class="${family} ${cls}" aria-hidden="true"></i>`;

export const explorer = (cluster: string, kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}${cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;

/** Countdown as hh:mm:ss (app.js keeps it ticking from data-until). */
export function clock(t: number, now: number) {
  const s = Math.max(0, t - now), p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

export const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
export const netName = (cluster: string) => (cluster === "mainnet" ? "Solana Mainnet" : `Solana ${cluster[0].toUpperCase()}${cluster.slice(1)}`);

/** Short date and time of a round, for the replay picker: "Dec 10, 01:45 UTC". */
export const dayTime = (t: number) => `${new Date(t * 1000).toUTCString().slice(8, 11)} ${new Date(t * 1000).getUTCDate()}, ${utc(t)}`;

/** The inspector's one-line score: "x4.00 x +0.46% + 0.07 = +1.87" from the engine's own values (risk scale, combined
 *  return minus drawdown term, bonus, score). Returns null when the rounded pieces do not add up to the shown score
 *  within rounding, so the page shows only the score. */
export function scoreLine(kappa: string, core: string | null, bonus: string, scoreScaled: string): string | null {
  if (core === null) return null;
  const k = Number(kappa), c = Number(core) * 100, b = Number(bonus) * 100, sc = Number(scoreScaled) / 1e6;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const kD = r2(k), cD = r2(c), bD = r2(b), sD = r2(sc);
  const slack = 0.005 * (Math.abs(cD) + Math.abs(kD) + 2) + 1e-9;
  if (Math.abs(kD * cD + bD - sD) > slack) return null;
  return `x${kD.toFixed(2)} x ${signed2(cD)}% + ${bD.toFixed(2)} = ${score2(scoreScaled)}`;
}
