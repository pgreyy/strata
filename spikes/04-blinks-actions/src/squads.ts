// Human-first copy layer (from the original design, before the live rules; see README.md). Faction index = position in this list.
export type Squad = { archetype: string; name: string; callsign: string; short: string; summary: string };

export const SQUADS: Squad[] = [
  { archetype: "VAULT", name: "Wall Street Vault", callsign: "VAULT", short: "Vault", summary: "3 tokenized stocks, ETFs, or gold assets screened for liquidity and steady price action." },
  { archetype: "TREND", name: "Trend Leaders", callsign: "TREND", short: "Trend", summary: "3 mid-cap Solana narrative leaders with strong multi-day momentum." },
  { archetype: "PACK", name: "Micro-Cap Pack", callsign: "PACK", short: "Pack", summary: "3 high-activity Solana long-tail DEX tokens with strict pool-depth and wash filters." },
  { archetype: "FADE", name: "Fade the Crowd", callsign: "FADE", short: "Fade", summary: "3 overheated top gainers scored inversely: wins if hype cools off." },
];

export const TITLE = "Strata: 24h Squad Arena";

export type Phase = "upcoming" | "early" | "pivot" | "locked" | "ended" | "settled" | "refundable";

/** Plain-English phase labels from the spec, shown in descriptions. */
export const PHASE_COPY: Record<Phase, { label: string; line: string }> = {
  upcoming: { label: "Opens Soon", line: "This round has not opened yet." },
  early: { label: "Early Lock (1.25x-1.00x Boost)", line: "Early entries get a bigger share of the prize pool if your squad wins." },
  pivot: { label: "Mid-Round Pivot (1.00x Shares)", line: "Squads are live. You can stake at 1x or shift up to 50% of a stake to another squad (4% switch fee)." },
  locked: { label: "Final Stretch (Locked)", line: "Stakes and pivots locked. Final hourly averages decide the winner." },
  ended: { label: "Final Stretch (Locked)", line: "Scores are being finalized onchain." },
  settled: { label: "Round Complete (Claim Ready)", line: "Scores finalized onchain. Winners can claim USDC and track streaks." },
  refundable: { label: "Round Refunded", line: "No contest this round. Every stake can be refunded in full." },
};

/** Words a button label may start with (spec: <= 5 words, starting with a verb). */
export const CTA_VERBS = ["Back", "Stake", "Share", "Pivot", "Claim", "View", "Wait", "Join"];
