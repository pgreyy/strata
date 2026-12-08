// Race replay: "score if the race ended here" at each saved checkpoint, from the published settlement prices only.
// Every step mirrors scoreRound (packages/engine/src/round.ts) and calls the same engine functions; the final frame
// must equal the settled scores exactly, or no replay is offered.
import { D, applyBasisGuard, configFromRecord, guardedReturns, liquidityCheck, scoreSquad, type Dec, type RoundSnapshot, type SettlementPayload } from "@strata/engine";

export type ReplayFrame = { k: number; t: number; scores: string[] };
export type Replay = {
  roundId: string; startTs: number; endTs: number; checkpoints: number; firstScored: number;
  teams: string[]; frames: ReplayFrame[]; finalScores: string[]; winners: number[];
  prize: number; winningPool: number; perPoint: number; winnerPlayers: number; houseOnWinners: boolean;
  settlementHash: string; settleSig?: string; cluster: string;
};

/** Scaled (1e8) score of every team after the first k intervals, for k = twapCheckpoints..roundCheckpoints. */
export function checkpointScores(snapshot: RoundSnapshot, payload: SettlementPayload): { k: number; scores: bigint[] }[] {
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
  const out: { k: number; scores: bigint[] }[] = [];
  for (let k = c.twapCheckpoints; k <= n; k++) {
    out.push({
      k,
      scores: perSquad.map(({ sq, returns }) => scoreSquad({ archetype: sq.archetype, weights: sq.assets.map((a) => BigInt(a.weight)), kappa: D(sq.kappa), assetReturns: returns.map((r) => r.slice(0, k)) }, c).scoreScaled),
    });
  }
  return out;
}

export function buildReplay(o: {
  snapshot: RoundSnapshot; payload: SettlementPayload; settlementHash: string; settleSig?: string; cluster: string; teamNames: string[];
  winners: number[]; prize: number; winningPool: number; winnerPlayers: number; houseOnWinners: boolean;
}): Replay {
  const frames = checkpointScores(o.snapshot, o.payload);
  const last = frames[frames.length - 1];
  const settled = o.payload.scoresScaled.slice(0, o.snapshot.squads.length);
  if (!last || last.k !== o.payload.checkpoints.length - 1 || last.scores.some((s, i) => s.toString() !== settled[i])) {
    throw new Error(`replay final scores ${last?.scores.join(",")} differ from settled ${settled.join(",")}`);
  }
  return {
    roundId: o.payload.roundId, startTs: o.snapshot.startTs, endTs: o.snapshot.endTs, checkpoints: o.payload.checkpoints.length - 1,
    firstScored: frames[0].k, teams: o.teamNames.slice(0, o.snapshot.squads.length),
    frames: frames.map((f) => ({ k: f.k, t: o.payload.checkpoints[f.k], scores: f.scores.map(String) })),
    finalScores: settled, winners: o.winners, prize: o.prize, winningPool: o.winningPool, perPoint: o.prize / o.winningPool,
    winnerPlayers: o.winnerPlayers, houseOnWinners: o.houseOnWinners, settlementHash: o.settlementHash, settleSig: o.settleSig, cluster: o.cluster,
  };
}
