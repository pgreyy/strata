// Play points cutover. Rounds that opened at or after POINTS_V2_FROM_TS use claim once + custom stake; older rounds
// keep their fixed entry and settle as before. 1796881500 (2026-12-10 05:45 UTC) is the open time of the first round
// created after the program upgrade with claim_play_points (slot 531435423).
// STRATA_POINTS_V2_FROM (unix seconds) overrides it, for local testing only.
export const POINTS_V2_FROM_TS = Number(process.env.STRATA_POINTS_V2_FROM ?? 1_796_881_500);
export const customStake = (openTs: number) => openTs >= POINTS_V2_FROM_TS;
