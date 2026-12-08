// Test doubles: a replay fetch over recorded responses and a scripted fetch for client behavior tests.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CoinGeckoClient, type FetchLike } from "../src/client.ts";

export const DATA = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FAKE_KEY = "CG-test-key-not-real-0000000";
export const loadJson = (rel: string) => JSON.parse(readFileSync(join(DATA, rel), "utf8"));

export type Recording = { nowSec: number; cadence?: number; responses: Record<string, string> };

/** Serves recorded bodies by exact URL; unknown URLs fail loudly. `edit` can rewrite a body before it is served. */
export function replayFetch(rec: Recording, edit?: (url: string, body: string) => string): FetchLike & { seen: string[]; headers: Record<string, string>[] } {
  const seen: string[] = [], headers: Record<string, string>[] = [];
  const f = (async (url: string, init: { headers: Record<string, string> }) => {
    seen.push(url); headers.push(init.headers);
    const body = rec.responses[url];
    if (body === undefined) return { status: 404, ok: false, text: async () => `not recorded: ${url}` };
    return { status: 200, ok: true, text: async () => (edit ? edit(url, body) : body) };
  }) as unknown as FetchLike & { seen: string[]; headers: Record<string, string>[] };
  f.seen = seen; f.headers = headers;
  return f;
}

export function replayClient(rec: Recording, edit?: (url: string, body: string) => string) {
  const fetch = replayFetch(rec, edit);
  return { cg: new CoinGeckoClient({ apiKey: FAKE_KEY, fetch, sleep: async () => {} }), fetch };
}
