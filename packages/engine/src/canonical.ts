// Canonical JSON (sorted keys, no whitespace, bigints as strings) and SHA-256, for snapshot and settlement hashes.
import { createHash } from "node:crypto";

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function normalize(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("canonicalJson: non-finite number");
    return v;
  }
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map(normalize);
  if (typeof v === "object") {
    if (typeof (v as any).toFixed === "function" && typeof (v as any).isFinite === "function") return (v as any).toString(); // Decimal
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const x = (v as any)[k];
      if (x !== undefined) out[k] = normalize(x);
    }
    return out;
  }
  throw new Error(`canonicalJson: unsupported ${typeof v}`);
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/** 32-byte array for the on-chain `settlement_hash: [u8; 32]`. */
export function hashBytes(hex: string): number[] {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("not a sha256 hex digest");
  return Array.from(Buffer.from(hex, "hex"));
}
