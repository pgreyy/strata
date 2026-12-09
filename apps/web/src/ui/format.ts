// Shared formatting for the server-rendered UI units. Returns: sign and one decimal, as a percent. Scores: two
// decimals, in percent of risk-scaled return (scaled i64 / 1e6), unit named once in the chart title.

export type Site = { url: string; title: string; description: string; v: Record<string, string> };

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const utc = (t: number) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
export const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
export const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Fraction to a signed percent with one decimal: 0.01243 -> "+1.2%". */
export function pct1(frac: number | string): string {
  const v = Number(frac) * 100;
  if (Math.abs(v) < 0.05) return "0.0%";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}
/** Scaled score (1e8 = 1.0) to two decimals in percent: 3771318 -> "3.77". */
export const score2 = (scaled: string | number | bigint) => (Number(scaled) / 1e6).toFixed(2);

/** Font Awesome icon. Decorative unless a label is given. */
export const icon = (cls: string, label?: string) =>
  label ? `<i class="fa-solid ${cls}" role="img" aria-label="${esc(label)}"></i>` : `<i class="fa-solid ${cls}" aria-hidden="true"></i>`;

export const explorer = (cluster: string, kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}${cluster === "mainnet" ? "" : `?cluster=${cluster}`}`;

export function left(t: number, now: number) {
  const s = Math.max(0, t - now), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`;
}

export const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
