// Published round files: <dir>/<roundId>/snapshot.json, settled.json, chain.json. These are the public record a
// verifier needs (Phase 3 serves them over HTTP). Writes are atomic (temp file + rename).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RoundSnapshot, SettlementPayload } from "@strata/engine";

export type DraftFile = { snapshot: RoundSnapshot; snapshotHash: string; picks?: Record<string, { archetype: string; why: string }> };
export type SettledFile = { snapshot: RoundSnapshot; payload: SettlementPayload; hash: string };
export type ChainFile = { cluster: string; programId: string; createSig?: string; settleSig?: string; mask?: number };

export class RoundStore {
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; mkdirSync(dir, { recursive: true }); }
  private path(id: string, f: string) { return join(this.dir, id, f); }
  private read<T>(id: string, f: string): T | null { const p = this.path(id, f); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null; }
  private write(id: string, f: string, v: unknown) {
    mkdirSync(join(this.dir, id), { recursive: true });
    const p = this.path(id, f);
    writeFileSync(p + ".tmp", JSON.stringify(v, null, 1));
    renameSync(p + ".tmp", p);
  }
  draft(id: string) { return this.read<DraftFile>(id, "snapshot.json"); }
  saveDraft(id: string, v: DraftFile) { this.write(id, "snapshot.json", v); }
  settled(id: string) { return this.read<SettledFile>(id, "settled.json"); }
  saveSettled(id: string, v: SettledFile) { this.write(id, "settled.json", v); }
  chain(id: string) { return this.read<ChainFile>(id, "chain.json"); }
  saveChain(id: string, v: ChainFile) { this.write(id, "chain.json", v); }
  house(id: string) { return this.read<{ wallets: string[]; amount: string }>(id, "house.json"); }
  saveHouse(id: string, v: { wallets: string[]; amount: string }) { this.write(id, "house.json", v); }
  /** Round ids with a stored draft, newest start first. */
  ids(): string[] {
    return readdirSync(this.dir).filter((d) => existsSync(this.path(d, "snapshot.json")))
      .sort((a, b) => (BigInt(b) > BigInt(a) ? 1 : BigInt(b) < BigInt(a) ? -1 : 0));
  }
}
