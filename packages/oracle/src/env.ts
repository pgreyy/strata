// Shared by the CLI and the web server: STRATA_* settings from .env, and the cluster guard (mainnet only on request).
import { existsSync, readFileSync } from "node:fs";
import { Keypair, type Connection } from "@solana/web3.js";

export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Load STRATA_* lines from an env file without overriding the real environment. Values are never logged. */
export function loadStrataEnv(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*(STRATA_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

/** RPC URL for this run: mainnet only with the explicit flag (and then from STRATA_MAINNET_RPC_URL). */
export function rpcUrl(mainnet: boolean): string {
  const url = mainnet ? process.env.STRATA_MAINNET_RPC_URL : process.env.STRATA_RPC_URL ?? "http://127.0.0.1:8899";
  if (!url) throw new Error("--mainnet needs STRATA_MAINNET_RPC_URL");
  return url;
}

/** Identify the cluster by genesis hash (not by URL) and refuse mainnet unless the flag was given. */
export async function clusterOf(connection: Connection, mainnet: boolean): Promise<"mainnet" | "devnet" | "localnet"> {
  const g = await connection.getGenesisHash();
  if (g === MAINNET_GENESIS) {
    if (!mainnet) throw new Error("this RPC is mainnet: refusing without --mainnet");
    return "mainnet";
  }
  if (mainnet) throw new Error("--mainnet given but the RPC is not mainnet");
  return g === DEVNET_GENESIS ? "devnet" : "localnet";
}

export function readKeypair(path: string): Keypair {
  if (!existsSync(path)) throw new Error(`keypair file not found: set the matching STRATA_*_KEYPAIR`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}
