// Race replay: "score if the race ended here" at each saved checkpoint, from the published settlement prices only.
// Every step mirrors scoreRound (packages/engine/src/round.ts) and calls the same engine functions; the final frame
// must equal the settled scores exactly, or no replay is offered.
import { D, applyBasisGuard, configFromRecord, guardedReturns, liquidityCheck, scoreSquad, type Dec, type RoundSnapshot, type SettlementPayload } from "@strata/engine";

/** scores: scaled (1e8) score if the race ended at checkpoint k; twap and mdd: the engine's return and max drawdown so
 *  far at k (decimal fractions). moves: each team's return since the start on the
 *  scoring path (weights applied, guards applied, Fade the Crowd reversed), as a decimal fraction. */
/** core: the engine's average return minus lambda x max drawdown, combined in Decimal from scoreSquad's own outputs, or
 *  null when risk scale x core + bonus does not reproduce the engine's score to 1e-12 (or the config is "raw"). */
export type ReplayFrame = { k: number; t: number; scores: string[]; moves: string[]; twap: string[]; mdd: string[]; core: (string | null)[]; bonus: string[]; kappa: string[] };
/** One team in the replayed round: its assets with their raw price change over the race (first to last saved price),
 *  entries (house counted out), points staked, house points, and how many saved checkpoint prices were missing. */
export type ReplayLane = { assets: { symbol: string; name: string; change: string; frozen: boolean }[]; entries: number; pool: number; house: number; missing: number };
/** Settled breakdown per team, copied from the published payload (not recomputed for display). */
export type ReplayTeamResult = { twapReturn: string; mdd: string; kappa: string; bonus: string; score: string; scoreScaled: string };
export type Replay = {
  roundId: string; startTs: number; endTs: number; checkpoints: number; firstScored: number;
  teams: string[]; cadenceSec: number; lanes: ReplayLane[]; frames: ReplayFrame[]; finalScores: string[]; results: ReplayTeamResult[]; lambdaDd: string; winners: number[];
  prize: number; winningPool: number; perPoint: number; winnerPlayers: number; houseOnWinners: boolean;
  settlementHash: string; settleSig?: string; cluster: string;
  /** Round number on the site (set by the page state). */
  no?: number;
};

/** Scaled (1e8) score of every team after the first k intervals, for k = twapCheckpoints..roundCheckpoints. */
export function checkpointScores(snapshot: RoundSnapshot, payload: SettlementPayload): { k: number; scores: bigint[]; moves: string[]; twap: string[]; mdd: string[]; core: (string | null)[]; bonus: string[]; kappa: string[] }[] {
  const c = configFromRecord(snapshot.config);
  const n = payload.checkpoints.length - 1;
  const perSquad = snapshot.squads.map((sq, si) => {
    const settledSq = payload.squads[si];
    const returns: Dec[][] = sq.assets.map((a) => {
      const s = settledSq.assets.find((x) => x.id === a.id);
      if (!s) throw new Error(`settlement has no prices for ${a.id}`);
      const price = s.prices.map((p) => D(p));
      const liquidity = liquidityCheck(a.reserveUsdAtDraft, s.reserveUsdAtSettle, a.source === "pool", c.liquidityDropBps);
      const g = applyBasisGuard(payload.checkpoints, price, a.kind, c.basisBandBps, a.basisRef);
      const healthy = s.filled.map((f) => !f);
      return guardedReturns(g.price, healthy, c.rMaxBps, !liquidity.ok).r;
    });
    return { sq, returns };
  });
  const out: { k: number; scores: bigint[]; moves: string[]; twap: string[]; mdd: string[]; core: (string | null)[]; bonus: string[]; kappa: string[] }[] = [];
  for (let k = c.twapCheckpoints; k <= n; k++) {
    const s = perSquad.map(({ sq, returns }) => scoreSquad({ archetype: sq.archetype, weights: sq.assets.map((a) => BigInt(a.weight)), kappa: D(sq.kappa), assetReturns: returns.map((r) => r.slice(0, k)) }, c));
    const core = s.map((x, i) => {
      if (c.mddMode !== "scaled") return null;
      const v = x.twapReturn.sub(c.lambdaDd.mul(x.mdd));
      // same value up to decimal precision: far below the 1e-8 unit the settled score is stored in
      return D(perSquad[i].sq.kappa).mul(v).add(x.bonus).sub(x.score).abs().lt(1e-12) ? v.toString() : null;
    });
    out.push({ k, scores: s.map((x) => x.scoreScaled), moves: s.map((x) => x.path[k].sub(1).toString()), twap: s.map((x) => x.twapReturn.toString()), mdd: s.map((x) => x.mdd.toString()),
      core, bonus: s.map((x) => x.bonus.toString()), kappa: perSquad.map(({ sq }) => String(sq.kappa)) });
  }
  return out;
}

export function buildReplay(o: {
  snapshot: RoundSnapshot; payload: SettlementPayload; settlementHash: string; settleSig?: string; cluster: string; teamNames: string[];
  winners: number[]; prize: number; winningPool: number; winnerPlayers: number; houseOnWinners: boolean;
  entries: { entries: number; pool: number; house: number }[];
}): Replay {
  const frames = checkpointScores(o.snapshot, o.payload);
  const last = frames[frames.length - 1];
  const settled = o.payload.scoresScaled.slice(0, o.snapshot.squads.length);
  if (!last || last.k !== o.payload.checkpoints.length - 1 || last.scores.some((s, i) => s.toString() !== settled[i])) {
    throw new Error(`replay final scores ${last?.scores.join(",")} differ from settled ${settled.join(",")}`);
  }
  o.payload.squads.forEach((sq, i) => {
    if (last.twap[i] !== sq.twapReturn || last.mdd[i] !== sq.mdd) throw new Error(`replay breakdown for team ${i} differs from the settlement`);
  });
  return {
    roundId: o.payload.roundId, startTs: o.snapshot.startTs, endTs: o.snapshot.endTs, checkpoints: o.payload.checkpoints.length - 1,
    firstScored: frames[0].k, teams: o.teamNames.slice(0, o.snapshot.squads.length),
    frames: frames.map((f) => ({ k: f.k, t: o.payload.checkpoints[f.k], scores: f.scores.map(String), moves: f.moves, twap: f.twap, mdd: f.mdd, core: f.core, bonus: f.bonus, kappa: f.kappa })),
    finalScores: settled,
    results: o.payload.squads.map((sq) => ({ twapReturn: sq.twapReturn, mdd: sq.mdd, kappa: sq.kappa, bonus: sq.bonus, score: sq.score, scoreScaled: sq.scoreScaled })),
    lambdaDd: String(o.snapshot.config.lambdaDd),
    cadenceSec: o.snapshot.cadenceSec,
    lanes: o.snapshot.squads.map((sq, i) => {
      const settledSq = o.payload.squads[i];
      const assets = sq.assets.map((a) => {
        const s = settledSq.assets.find((x) => x.id === a.id)!;
        return { symbol: a.symbol.split("/")[0], name: a.name.split(" / ")[0], change: D(s.prices[s.prices.length - 1]).div(D(s.prices[0])).sub(1).toString(), frozen: s.frozenAll };
      });
      const missing = settledSq.assets.reduce((n, a) => n + a.filled.filter(Boolean).length, 0);
      return { assets, missing, ...(o.entries[i] ?? { entries: 0, pool: 0, house: 0 }) };
    }), winners: o.winners, prize: o.prize, winningPool: o.winningPool, perPoint: o.prize / o.winningPool,
    winnerPlayers: o.winnerPlayers, houseOnWinners: o.houseOnWinners, settlementHash: o.settlementHash, settleSig: o.settleSig, cluster: o.cluster,
  };
}
