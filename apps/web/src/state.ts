// Page state: the open round (entries), the racing round (provisional standings), and the last settled result.
// On-chain reads come from the program; team picks and fingerprints come from the published round files.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PublicKey } from "@solana/web3.js";
import type { ArenaClient, RoundAccount, RoundStore } from "@strata/oracle";
import type { CoinGeckoClient } from "@strata/data";
import { configFromRecord, liquidityCheck } from "@strata/engine";
import { buildReplay, type Replay } from "./replay.ts";
import { TEAMS } from "./ui/copy.ts";
import { customStake } from "./points.ts";
export { TEAMS };

/** excluded: the pool's live reserve is missing or down more than the settlement limit since the draft, so settlement
 *  would count the asset as no change (display only; the same liquidityCheck rule settlement uses). */
export type AssetView = { id: string; symbol: string; name: string; weightPct: number; change?: number | null; excluded?: boolean };
/** entries and pool include every entry; `house` is the house entry's points on this team (0 if none), counted out of `entries`. */
/** provisionalPct: live risk-scaled move in percent (no drawdown); provisionalReturnPct: the same move before the risk scale. */
export type TeamView = { idx: number; key: string; short: string; icon: string; tagline: string; kappa: number; assets: AssetView[]; entries: number; pool: number; shares: number; house: number; provisionalPct?: number | null; provisionalReturnPct?: number | null };
export type Phase = "open" | "racing" | "settling" | "settled" | "refunded";
export type RoundView = {
  id: string; no: number; custom: boolean; openTs: number; startTs: number; endTs: number; status: string; phase: Phase; snapshotHash: string; teams: TeamView[];
  /** 2: early boost and one move per position (shares decide the payout); 1: the earlier rounds without them. */
  version: 1 | 2; cadenceSec: number;
  createSig?: string; settleSig?: string; winners?: number[]; scores?: number[]; settlementHash?: string; refund?: boolean; prize?: number;
};
export type PageState = { cluster: string; programId: string; mint: string; now: number; open: RoundView | null; racing: RoundView | null; settling: RoundView | null; last: RoundView | null; provisionalAt: number | null; provisionalFrom: number | null; replayRound: string | null; replay: Replay | null };

const pts = (x: bigint) => Number(x) / 1e6;

/** One settled round for the proofs table. Winner figures are copied from the published settlement payload. */
export type ProofRow = {
  id: string; no: number; endTs: number; refund: boolean; winners: { idx: number; assets: string[]; score: string; twapReturn: string; mdd: string }[];
  settleSig?: string; settlementHash: string; replayable: boolean;
};
/** Engine config of the latest draft, for the rules page (read, never retyped). */
export type ConfigView = { mddMode: string; lambdaDd: string; twapCheckpoints: number; vaultBonus: string; vaultBonusMaxMdd: string; liquidityDropBps: number; rMaxBps: number; basisBandBps: number; cadenceSec: number; checkpoints: number };

function phaseOf(r: RoundAccount, now: number): Phase {
  if (r.status === "cancelledRefundable") return "refunded";
  if (r.status !== "open") return "settled";
  return r.startTs > now ? "open" : r.endTs > now ? "racing" : "settling";
}

/** Round number: position counting from this program's first round (the oldest round file), the same on every page. */
export function roundNo(store: RoundStore, id: string): number {
  const asc = store.ids().reverse();
  return asc.indexOf(id) + 1;
}

function view(id: string, r: RoundAccount, store: RoundStore, now = Math.floor(Date.now() / 1000)): RoundView {
  const d = store.draft(id), ch = store.chain(id);
  const teams = (d?.snapshot.squads ?? []).map((sq, i) => ({
    idx: i, key: TEAMS[i].key, short: TEAMS[i].short, icon: TEAMS[i].icon, tagline: TEAMS[i].tagline, kappa: Number(sq.kappa),
    assets: sq.assets.map((a) => ({ id: a.id, symbol: a.symbol.split("/")[0], name: a.name.split(" / ")[0], weightPct: Math.round(Number(a.weight) / 1e7) })),
    entries: r.entries[i], pool: pts(r.factionPools[i]), shares: pts(r.factionShares[i]), house: 0,
  }));
  const v: RoundView = { id, no: roundNo(store, id), custom: customStake(r.openTs), openTs: r.openTs, startTs: r.startTs, endTs: r.endTs, status: r.status, phase: phaseOf(r, now), snapshotHash: r.snapshotHash, teams, version: r.version, cadenceSec: r.cadenceSec, createSig: ch?.createSig, settleSig: ch?.settleSig };
  if (r.status !== "open") {
    v.refund = r.status === "cancelledRefundable";
    v.winners = teams.map((t) => t.idx).filter((i) => r.winningFactionsMask & (1 << i));
    v.scores = r.factionScores.slice(0, r.factionCount).map((s) => Number(s) / 1e8);
    v.settlementHash = r.settlementHash;
    v.prize = pts(r.prize);
  }
  return v;
}

/** Live prices for the racing round's assets, plus live pool reserves (USD, as strings; absent when not reported):
 *  one pools/multi call and one simple/price call, cached by the caller. */
async function livePrices(cg: CoinGeckoClient, store: RoundStore, id: string): Promise<{ prices: Map<string, number>; reserves: Map<string, string> }> {
  const assets = store.draft(id)!.snapshot.squads.flatMap((s) => s.assets);
  const out = new Map<string, number>();
  const reserves = new Map<string, string>();
  const pools = assets.filter((a) => a.source === "pool").map((a) => a.poolAddress!);
  if (pools.length) {
    const j = await cg.get(`onchain:/networks/solana/pools/multi/${pools.join(",")}`, { cache: false });
    for (const p of j.data ?? []) {
      const key = `pool:solana:${p.attributes?.address}`;
      const px = Number(p.attributes?.base_token_price_usd); if (px > 0) out.set(key, px);
      const rv = Number(p.attributes?.reserve_in_usd); if (p.attributes?.reserve_in_usd != null && Number.isFinite(rv)) reserves.set(key, String(rv));
    }
  }
  const coins = assets.filter((a) => a.source === "coin").map((a) => a.coinId!);
  if (coins.length) {
    const j = await cg.get(`/simple/price?ids=${coins.join(",")}&vs_currencies=usd`, { cache: false });
    for (const c of coins) { const px = Number(j[c]?.usd); if (px > 0) out.set(`coin:${c}`, px); }
  }
  return { prices: out, reserves };
}

export class StateSource {
  readonly arena: ArenaClient;
  readonly store: RoundStore;
  readonly cg: CoinGeckoClient | null;
  readonly cluster: string;
  readonly ttlMs: number;
  private cached: { at: number; s: PageState } | null = null;
  private prov: { id: string; at: number; from: number; pct: Map<number, number | null>; ret: Map<number, number | null>; asset: Map<string, number | null>; excluded: Set<string> } | null = null;
  constructor(o: { arena: ArenaClient; store: RoundStore; cg: CoinGeckoClient | null; cluster: string; ttlMs?: number }) {
    this.arena = o.arena; this.store = o.store; this.cg = o.cg; this.cluster = o.cluster; this.ttlMs = o.ttlMs ?? 10_000;
  }

  async get(): Promise<PageState> {
    if (this.cached && Date.now() - this.cached.at < this.ttlMs) return this.cached.s;
    const now = Math.floor(Date.now() / 1000);
    const cfg = await this.arena.config();
    let open: RoundView | null = null, racing: RoundView | null = null, settling: RoundView | null = null, last: RoundView | null = null;
    for (const id of this.store.ids().slice(0, 8)) {
      const r = await this.arena.round(BigInt(id));
      if (!r) continue;
      const ph = phaseOf(r, now);
      if (ph === "open" && !open) open = await this.withHouse(view(id, r, this.store, now));
      else if (ph === "racing" && !racing) racing = await this.withHouse(view(id, r, this.store, now));
      else if (ph === "settling" && !settling) settling = await this.withHouse(view(id, r, this.store, now));
      else if ((ph === "settled" || ph === "refunded") && !last) last = await this.withHouse(view(id, r, this.store, now));
      if (last && open) break;
    }
    let provisionalAt: number | null = null, provisionalFrom: number | null = null;
    if (racing) {
      const p = await this.provisional(racing.id).catch(() => null);
      if (p) { provisionalAt = p.at; provisionalFrom = p.from; for (const t of racing.teams) { t.provisionalPct = p.pct.get(t.idx) ?? null; t.provisionalReturnPct = p.ret.get(t.idx) ?? null; for (const a of t.assets) { a.change = p.asset.get(a.id) ?? null; a.excluded = p.excluded.has(a.id); } } }
    }
    const replay = await this.replay().catch((e) => { console.error(`replay unavailable: ${e.message}`); return null; });
    const s: PageState = { cluster: this.cluster, programId: this.arena.programId.toBase58(), mint: cfg?.stakeMint.toBase58() ?? "", now, open, racing, settling, last, provisionalAt, provisionalFrom, replayRound: replay?.roundId ?? null, replay };
    this.cached = { at: Date.now(), s };
    return s;
  }

  /**
   * Provisional standings: each team's weighted price move since the start (FADE reversed), times its risk scale.
   * Refreshed at most once a minute. The settled score also subtracts drawdown and uses every 5-minute checkpoint.
   */
  private async provisional(id: string) {
    if (!this.cg) return null;
    if (this.prov && this.prov.id === id && Date.now() - this.prov.at < 60_000) return this.prov;
    const { prices, reserves } = await livePrices(this.cg, this.store, id);
    // baseline: the first prices seen after the start, saved with the round files so a restart keeps it
    const file = join(this.store.dir, id, "provisional-baseline.json");
    const saved: { from: number; prices: Record<string, number> } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { from: Math.floor(Date.now() / 1000), prices: {} };
    let changed = !existsSync(file);
    for (const [k, v] of prices) if (!(k in saved.prices)) { saved.prices[k] = v; changed = true; }
    if (changed) writeFileSync(file, JSON.stringify(saved));
    const base = new Map(Object.entries(saved.prices));
    const snap = this.store.draft(id)!.snapshot;
    const pct = new Map<number, number | null>();
    const ret = new Map<number, number | null>();
    const asset = new Map<string, number | null>();
    // settlement's reserve rule on the live reserve: such an asset counts as no change, so it adds 0 here too
    const lc = configFromRecord(snap.config);
    const excluded = new Set(snap.squads.flatMap((sq) => sq.assets).filter((a) => !liquidityCheck(a.reserveUsdAtDraft, reserves.get(a.id) ?? null, a.source === "pool", lc.liquidityDropBps).ok).map((a) => a.id));
    for (const sq of snap.squads) for (const a of sq.assets) { const p0 = base.get(a.id), p1 = prices.get(a.id); asset.set(a.id, p0 && p1 ? p1 / p0 - 1 : null); }
    snap.squads.forEach((sq, i) => {
      let acc = 0, ok = true;
      for (const a of sq.assets) {
        const p0 = base!.get(a.id), p1 = prices.get(a.id);
        if (excluded.has(a.id)) continue;
        if (!p0 || !p1) { ok = false; break; }
        acc += (Number(a.weight) / 1e9) * (p1 / p0 - 1);
      }
      const signed = sq.archetype === "FADE" ? -acc : acc;
      pct.set(i, ok ? signed * Number(sq.kappa) * 100 : null);
      ret.set(i, ok ? signed * 100 : null);
    });
    this.prov = { id, at: Date.now(), from: saved.from, pct, ret, asset, excluded };
    return this.prov;
  }

  private replays = new Map<string, Replay | null>();
  /** Replay of the most recent settled round that had a winner (refunded rounds are skipped), or null. */
  async replay(): Promise<Replay | null> {
    for (const id of this.store.ids()) {
      if (!this.store.settled(id)) continue;
      const r = await this.replayFor(id);
      if (r) return r;
    }
    return null;
  }

  /** Replay of one settled round with a winner, or null (not settled, refunded, or not published). Settled rounds never
   *  change, so the result is kept. */
  async replayFor(id: string): Promise<Replay | null> {
    if (this.replays.has(id)) return this.replays.get(id)!;
    const settled = this.store.settled(id);
    if (!settled) return null;
    const r = await this.arena.round(BigInt(id));
    if (!r || r.status === "open") return null;
    if (r.status !== "settled" || r.winningFactionsMask === 0) { this.replays.set(id, null); return null; }
    if (r.settlementHash !== settled.hash) throw new Error(`round ${id}: published settlement does not match the chain`);
    const v = await this.withHouse(view(id, r, this.store));
    const winners = v.winners ?? [];
    const out = buildReplay({
      snapshot: settled.snapshot, payload: settled.payload, settlementHash: settled.hash, settleSig: this.store.chain(id)?.settleSig, cluster: this.cluster,
      teamNames: TEAMS.map((t) => t.short), winners, prize: pts(r.prize), winningPool: pts(r.winningPool),
      winnerPlayers: winners.reduce((a, i) => a + v.teams[i].entries, 0), houseOnWinners: winners.some((i) => v.teams[i].house > 0),
      entries: v.teams.map((t) => ({ entries: t.entries, pool: t.pool, house: t.house })),
    });
    out.no = roundNo(this.store, id);
    this.replays.set(id, out);
    return out;
  }

  private proofCache = new Map<string, ProofRow>();
  /** Every round with a published settlement, newest first. Rows are read once from the chain and kept. */
  async proofs(): Promise<ProofRow[]> {
    const out: ProofRow[] = [];
    for (const id of this.store.ids()) {
      let row = this.proofCache.get(id);
      if (!row) {
        const settled = this.store.settled(id);
        if (!settled) continue;
        const r = await this.arena.round(BigInt(id));
        if (!r || r.status === "open" || r.settlementHash !== settled.hash) continue;
        const refund = r.status === "cancelledRefundable";
        const winners = refund ? [] : TEAMS.map((_, i) => i).filter((i) => r.winningFactionsMask & (1 << i)).map((i) => {
          const sq = settled.payload.squads[i];
          return { idx: i, assets: settled.snapshot.squads[i].assets.map((a) => a.symbol.split("/")[0]), score: sq.scoreScaled, twapReturn: sq.twapReturn, mdd: sq.mdd };
        });
        row = { id, no: roundNo(this.store, id), endTs: r.endTs, refund, winners, settleSig: this.store.chain(id)?.settleSig, settlementHash: r.settlementHash, replayable: !refund && winners.length > 0 };
        this.proofCache.set(id, row);
      }
      out.push(row);
    }
    return out;
  }

  /** Rounds the replay can show: saved prices and settled.json, a winner, and a last checkpoint equal to the settled
   *  score. Newest first. */
  async replayList(): Promise<{ id: string; no: number; endTs: number; winners: string }[]> {
    const out: { id: string; no: number; endTs: number; winners: string }[] = [];
    for (const id of this.store.ids()) {
      if (!this.store.settled(id)) continue;
      const r = await this.replayFor(id).catch(() => null);
      if (!r) continue;
      const last = r.frames[r.frames.length - 1];
      if (!last.scores.every((s, i) => s === r.finalScores[i])) continue;
      out.push({ id, no: r.no ?? roundNo(this.store, id), endTs: r.endTs, winners: r.winners.map((i) => r.teams[i]).join(" and ") });
    }
    return out;
  }

  /** Engine config of the newest published draft. */
  config(): ConfigView | null {
    for (const id of this.store.ids()) {
      const d = this.store.draft(id);
      if (!d) continue;
      const c = configFromRecord(d.snapshot.config);
      return { mddMode: c.mddMode, lambdaDd: c.lambdaDd.toString(), twapCheckpoints: c.twapCheckpoints, vaultBonus: c.vaultBonus.toString(), vaultBonusMaxMdd: c.vaultBonusMaxMdd.toString(),
        liquidityDropBps: c.liquidityDropBps, rMaxBps: c.rMaxBps, basisBandBps: c.basisBandBps, cadenceSec: d.snapshot.cadenceSec, checkpoints: Math.round((d.snapshot.endTs - d.snapshot.startTs) / d.snapshot.cadenceSec) };
    }
    return null;
  }

  /** Mark the house entry on each team (from the round's house.json, confirmed on-chain) and count it out of players. */
  private async withHouse(v: RoundView): Promise<RoundView> {
    const h = this.store.house(v.id);
    if (!h) return v;
    for (const t of v.teams) {
      const w = h.wallets[t.idx];
      if (!w) continue;
      const p = await this.arena.position(BigInt(v.id), new PublicKey(w));
      if (p) { t.house = pts(p.amount); t.entries -= 1; }
    }
    return v;
  }

  /** The wallet's entries in recent rounds, with what it can collect. */
  async me(wallet: PublicKey) {
    const out: { id: string; no: number; team: number; amount: number; status: string; collectable: boolean; claimed: boolean; won: boolean | null }[] = [];
    for (const id of this.store.ids().slice(0, 8)) {
      const p = await this.arena.position(BigInt(id), wallet);
      if (!p) continue;
      const r = (await this.arena.round(BigInt(id)))!;
      const won = r.status === "settled" ? p.shares.some((x, k) => x > 0n && (r.winningFactionsMask & (1 << k)) !== 0) : null;
      const collectable = !p.claimed && (r.status === "cancelledRefundable" || won === true);
      out.push({ id, no: roundNo(this.store, id), team: p.faction, amount: pts(p.amount), status: r.status, collectable, claimed: p.claimed, won });
    }
    return out;
  }
}
