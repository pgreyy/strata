// Load the Spike 01 Analyst fixtures onto one hourly grid and form the four replay squads.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fromMarketChart, fromPoolOhlcv, lastHour, toGrid, type HourSeries } from "./series.ts";
import type { SquadInput } from "./engine.ts";
import type { MarketKind } from "./guards.ts";
import type { Archetype } from "./score.ts";

export const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "01-coingecko-data", "fixtures", "analyst");
/** Analyst run started 2026-12-06T02:30:21Z; use that as "now" so the unfinished hour is dropped as it was live. */
export const RUN_NOW_SEC = Date.parse("2026-12-06T02:30:21Z") / 1000;

export const load = (name: string) => JSON.parse(readFileSync(join(FIX, `${name}.json`), "utf8"));

type Pick = { id: string; kind: MarketKind; src: "chart" | "pool"; file: string };
// Fixed picks for the replay. Phase 1's screener will choose these by rule; here they are hand-picked from
// what Spike 01 fetched (one issuer per stock, cbBTC duplicates skipped).
export const SQUAD_PICKS: Record<Archetype, Pick[]> = {
  VAULT: [
    { id: "NVDA (Coinbase)", kind: "us_equity", src: "chart", file: "rwa_chart_nvidia-coinbase-tokenized-stock" },
    { id: "SPY (Robinhood)", kind: "us_equity", src: "chart", file: "rwa_chart_spdr-s-p-500-etf-trust-robinhood-tokenized-stock" },
    { id: "PAXG", kind: "commodity", src: "chart", file: "rwa_chart_pax-gold" },
  ],
  TREND: [
    { id: "ZEC/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_2TAgfogn8JRwwTnsGKUa6WUT5Xdv1iMEzfEDMor68X9C" },
    { id: "TRUMP/USDC", kind: "crypto", src: "pool", file: "sol_ohlcv_3C5YE97HADPDxZehYq9Cis8AXr9aNyrUsczKzE1nDbW9" },
    { id: "Fartcoin/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw" },
  ],
  PACK: [
    { id: "CLAUDIA/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr" },
    { id: "mihao/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_Ho1aSG6WGH1FfXdEHrK2f4Ggt1Hoxo9s5jcLMDqeyeBz" },
    { id: "STONK/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_zxTpi4BtaWX3mgdAPoezkMD1hxx8CdeCfrqXMWvSCLX" },
  ],
  FADE: [
    { id: "ZEREBRO/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_3sjNoCnkkhWPVXYGDtem8rCciHSGc9jSFZuUAzKbvRVp" },
    { id: "ACT/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_B4PHSkL6CeZbxVqm1aUPQuVpc5ERFcaZj7u9dhtphmVX" },
    { id: "TROLL/SOL", kind: "crypto", src: "pool", file: "sol_ohlcv_4w2cysotX6czaUGmmWg13hDpY4QEMG2CzeKYEQyK9Ama" },
  ],
};

export function loadSeries(p: Pick): HourSeries {
  return p.src === "chart" ? fromMarketChart(load(p.file), RUN_NOW_SEC * 1000) : fromPoolOhlcv(load(p.file), RUN_NOW_SEC);
}

/** All picks on one grid of `count` hours ending at the latest hour every series has. */
export function replaySquads(count = 168, maxFilled = 6): { squads: SquadInput[]; endHour: number } {
  const all = Object.entries(SQUAD_PICKS).flatMap(([a, ps]) => ps.map((p) => ({ a: a as Archetype, p, s: loadSeries(p) })));
  const endHour = Math.min(...all.map((x) => lastHour(x.s)));
  const squads: SquadInput[] = (Object.keys(SQUAD_PICKS) as Archetype[]).map((archetype) => ({
    archetype,
    assets: all.filter((x) => x.a === archetype).map((x) => {
      const g = toGrid(x.s, endHour, count, maxFilled);
      return { id: x.p.id, kind: x.p.kind, hours: g.hours, price: g.price, health: null };
    }),
  }));
  return { squads, endHour };
}
