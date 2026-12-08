// Round lifecycle in pure functions.
//   draft time: buildSnapshot(lookback series)  -> frozen weights, sigmas, kappas, basis refs, draft reserves
//   settlement: scoreRound(snapshot, round series, settlement reserves) -> scores, outcome inputs, payload + hash
// Weights and kappas are fixed at draft: settlement never recomputes them from (possibly revised) history.
import { D, Decimal, stdev } from "./decimal.ts";
import { type EngineConfig, configRecord, configFromRecord } from "./config.ts";
import { applyBasisGuard, basisReference, guardedReturns, liquidityCheck, type BasisRef, type LiquidityVerdict, type MarketKind } from "./guards.ts";
import { ercWeights, kappas, logReturnSigma, squadReturns } from "./risk.ts";
import { scoreSquad, type Archetype } from "./score.ts";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import type { Grid } from "./series.ts";

/** Faction index = doctrine index on-chain. Always this order (3-faction rounds drop FADE). */
export const ARCHETYPES: Archetype[] = ["VAULT", "TREND", "PACK", "FADE"];
export const SNAPSHOT_VERSION = 1;

export type AssetRef = {
  id: string; // stable id: "coin:<coingecko id>" or "pool:solana:<pool address>"
  symbol: string;
  name: string;
  source: "coin" | "pool";
  kind: MarketKind;
  coinId?: string;
  poolAddress?: string;
  baseTokenAddress?: string;
  /** pool reserve in USD at draft (string decimal); null for coins */
  reserveUsdAtDraft: string | null;
};

export type DraftSquad = { archetype: Archetype; assets: { ref: AssetRef; lookback: Grid }[] };

export type SnapshotAsset = AssetRef & { sigma: string; weight: string; basisRef: BasisRef; lookbackFilled: number };
export type RoundSnapshot = {
  version: number;
  roundId: string;
  cadenceSec: number;
  startTs: number;
  endTs: number;
  /** Present only when the round was drafted ahead of its start: the lookback ends here, not at startTs. */
  lookbackEndTs?: number;
  config: Record<string, string | number>;
  sigmaTarget: string;
  squads: { archetype: Archetype; assets: SnapshotAsset[]; squadSigma: string; kappa: string }[];
};

export class DraftRejection extends Error {}

/** A round may be drafted up to a day before it starts (entries stay open until the start). */
export const MAX_DRAFT_AHEAD_SEC = 86_400;

/**
 * Build the round snapshot from each asset's lookback grid. The grid must end at startTs and contain
 * lookbackCheckpoints + 1 prices. Assets with too many gap-filled checkpoints are rejected (the screener should have
 * dropped them already).
 */
export function buildSnapshot(roundId: string, startTs: number, squads: DraftSquad[], c: EngineConfig, lookbackEndTs = startTs): RoundSnapshot {
  if (startTs % c.cadenceSec !== 0 || lookbackEndTs % c.cadenceSec !== 0) throw new DraftRejection("start not aligned to cadence");
  if (lookbackEndTs > startTs || startTs - lookbackEndTs > MAX_DRAFT_AHEAD_SEC) throw new DraftRejection("lookback must end at most a day before the start");
  if (squads.length < 2 || squads.length > 4) throw new DraftRejection("need 2-4 squads");
  squads.forEach((s, i) => { if (s.archetype !== ARCHETYPES[i]) throw new DraftRejection(`squad ${i} must be ${ARCHETYPES[i]}`); });
  const ids = new Set<string>();
  const prepared = squads.map((sq) => {
    if (sq.assets.length === 0) throw new DraftRejection(`${sq.archetype}: no assets`);
    const assets = sq.assets.map(({ ref, lookback }) => {
      if (ids.has(ref.id)) throw new DraftRejection(`${ref.id} appears in two squads`);
      ids.add(ref.id);
      if (lookback.t.length !== c.lookbackCheckpoints + 1 || lookback.t.at(-1) !== lookbackEndTs) throw new DraftRejection(`${ref.id}: lookback grid must have ${c.lookbackCheckpoints + 1} points ending at the lookback end`);
      if (lookback.nFilled > c.maxFilledLookback) throw new DraftRejection(`${ref.id}: ${lookback.nFilled} gap-filled checkpoints`);
      const g = applyBasisGuard(lookback.t, lookback.price, ref.kind, c.basisBandBps);
      const sigma = logReturnSigma(g.price, c.sigmaMin);
      const hist = guardedReturns(g.price, null, c.rMaxBps).r;
      return { ref, sigma, hist, basisRef: basisReference(lookback.t, lookback.price, ref.kind, lookbackEndTs), lookbackFilled: lookback.nFilled };
    });
    const weights = ercWeights(assets.map((a) => a.sigma), c.sigmaMin);
    const squadSigma = Decimal.max(stdev(squadReturns(assets.map((a) => a.hist), weights)), c.sigmaMin);
    return { sq, assets, weights, squadSigma };
  });
  const { target, kappa } = kappas(prepared.map((p) => p.squadSigma), c);
  return {
    version: SNAPSHOT_VERSION,
    roundId,
    cadenceSec: c.cadenceSec,
    startTs,
    endTs: startTs + c.roundCheckpoints * c.cadenceSec,
    ...(lookbackEndTs !== startTs ? { lookbackEndTs } : {}),
    config: configRecord(c),
    sigmaTarget: target.toString(),
    squads: prepared.map((p, i) => ({
      archetype: p.sq.archetype,
      squadSigma: p.squadSigma.toString(),
      kappa: kappa[i].toString(),
      assets: p.assets.map((a, j) => ({ ...a.ref, sigma: a.sigma.toString(), weight: p.weights[j].toString(), basisRef: a.basisRef, lookbackFilled: a.lookbackFilled })),
    })),
  };
}

export const snapshotHash = (s: RoundSnapshot) => sha256Hex(canonicalJson(s));

/** Round data for one asset at settlement: a grid of roundCheckpoints + 1 prices from startTs to endTs. */
export type SettleAssetData = { round: Grid; reserveUsdAtSettle: string | null };

export type SettledAsset = {
  id: string; prices: string[]; filled: boolean[]; reserveUsdAtSettle: string | null; liquidity: LiquidityVerdict; frozenAll: boolean;
  basisClamped: number; returnClamps: number; frozenIntervals: number;
};
export type SettlementPayload = {
  version: number;
  roundId: string;
  snapshotHash: string;
  checkpoints: number[];
  squads: { archetype: Archetype; kappa: string; twapReturn: string; mdd: string; bonus: string; score: string; scoreScaled: string; assets: SettledAsset[] }[];
  /** i64 scores (1e8 scale) in faction order, padded with 0 to 4 for the program */
  scoresScaled: string[];
};

/**
 * Score a round from its snapshot. `data` maps asset id -> round grid and settlement reserve. A DEX asset whose
 * reserve is missing or fell more than liquidityDropBps since draft is frozen for the whole round (returns 0); a
 * gap-filled checkpoint freezes the intervals touching it.
 */
export function scoreRound(snapshot: RoundSnapshot, data: Map<string, SettleAssetData>, c: EngineConfig): { payload: SettlementPayload; hash: string; scoresScaled: bigint[] } {
  if (snapshot.cadenceSec !== c.cadenceSec) throw new Error("config cadence does not match snapshot");
  if (canonicalJson(configRecord(c)) !== canonicalJson(snapshot.config)) throw new Error("config differs from the snapshot's config");
  const checkpoints = Array.from({ length: c.roundCheckpoints + 1 }, (_, k) => snapshot.startTs + k * c.cadenceSec);
  const squads = snapshot.squads.map((sq) => {
    const assets = sq.assets.map((a) => {
      const d = data.get(a.id);
      if (!d) throw new Error(`missing settlement data for ${a.id}`);
      if (d.round.t.length !== checkpoints.length || d.round.t.some((t, k) => t !== checkpoints[k])) throw new Error(`${a.id}: round grid does not match checkpoints`);
      const liquidity = liquidityCheck(a.reserveUsdAtDraft, d.reserveUsdAtSettle, a.source === "pool", c.liquidityDropBps);
      const g = applyBasisGuard(d.round.t, d.round.price, a.kind, c.basisBandBps, a.basisRef);
      const healthy = d.round.filled.map((f) => !f);
      const rr = guardedReturns(g.price, healthy, c.rMaxBps, !liquidity.ok);
      const settled: SettledAsset = {
        id: a.id, prices: d.round.price.map((p) => p.toString()), filled: d.round.filled, reserveUsdAtSettle: d.reserveUsdAtSettle, liquidity, frozenAll: !liquidity.ok,
        basisClamped: g.clamped.slice(1).filter(Boolean).length, returnClamps: rr.clamped.filter(Boolean).length, frozenIntervals: rr.frozen.filter(Boolean).length,
      };
      return { r: rr.r, settled };
    });
    const s = scoreSquad({ archetype: sq.archetype, weights: sq.assets.map((a) => BigInt(a.weight)), kappa: D(sq.kappa), assetReturns: assets.map((a) => a.r) }, c);
    return {
      archetype: sq.archetype, kappa: sq.kappa, twapReturn: s.twapReturn.toString(), mdd: s.mdd.toString(), bonus: s.bonus.toString(),
      score: s.score.toString(), scoreScaled: s.scoreScaled.toString(), assets: assets.map((a) => a.settled),
    };
  });
  const scoresScaled = squads.map((s) => BigInt(s.scoreScaled));
  const padded = [...scoresScaled.map(String), ...Array(4 - scoresScaled.length).fill("0")];
  const payload: SettlementPayload = { version: SNAPSHOT_VERSION, roundId: snapshot.roundId, snapshotHash: snapshotHash(snapshot), checkpoints, squads, scoresScaled: padded };
  return { payload, hash: sha256Hex(canonicalJson(payload)), scoresScaled };
}


/**
 * Offline verification (oracle transparency): rebuild every input from the published snapshot and payload, rescore,
 * and compare hashes. Needs no API access. Returns the recomputed hash and whether everything matches.
 */
export function verifySettlement(snapshot: RoundSnapshot, payload: SettlementPayload, publishedHash?: string): { ok: boolean; hash: string; problems: string[] } {
  const problems: string[] = [];
  if (payload.snapshotHash !== snapshotHash(snapshot)) problems.push("payload.snapshotHash does not match the snapshot");
  const c = configFromRecord(snapshot.config);
  const data = new Map<string, SettleAssetData>();
  for (const sq of payload.squads) for (const a of sq.assets) {
    data.set(a.id, { round: { t: payload.checkpoints, price: a.prices.map((p) => D(p)), filled: a.filled, nFilled: a.filled.filter(Boolean).length }, reserveUsdAtSettle: a.reserveUsdAtSettle });
  }
  const re = scoreRound(snapshot, data, c);
  if (canonicalJson(re.payload) !== canonicalJson(payload)) problems.push("recomputed payload differs from the published payload");
  if (publishedHash !== undefined && publishedHash !== re.hash) problems.push("published hash differs from the recomputed hash");
  return { ok: problems.length === 0, hash: re.hash, problems };
}
