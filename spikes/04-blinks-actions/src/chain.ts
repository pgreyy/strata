// On-chain reads and unsigned transaction building against the Spike 03 strata_arena program.
import { readFileSync } from "node:fs";
import anchor from "@anchor-lang/core";
import {
  ComputeBudgetProgram, Connection, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Phase } from "./squads.ts";

const { Program, BN } = anchor;
export const IDL = JSON.parse(readFileSync(new URL("../idl/strata_arena.json", import.meta.url), "utf8"));
export const PROGRAM_ID = new PublicKey(IDL.address);
export const USDC_DECIMALS = 6;
export const BOOST_START_BPS = 12_500n, BOOST_END_BPS = 10_000n;

const le = (id: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(id); return b; };
const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const configPda = () => pda(Buffer.from("config"));
export const roundPda = (id: bigint) => pda(Buffer.from("round"), le(id));
export const vaultPda = (id: bigint) => pda(Buffer.from("vault"), le(id));
export const positionPda = (id: bigint, user: PublicKey) => pda(Buffer.from("position"), le(id), user.toBuffer());

export type RoundView = {
  id: bigint; startTs: number; earlyBoostEndTs: number; pivotEndTs: number; endTs: number; factionCount: number;
  pools: bigint[]; shares: bigint[]; pivotFees: bigint; status: "open" | "settled" | "cancelledRefundable"; winningMask: number;
};

export class ActionInputError extends Error {}

export function makeProgram(connection: Connection) {
  // Read-only provider: the server never signs; the user's wallet does.
  return new Program(IDL, { connection } as any) as any;
}

export async function chainNow(connection: Connection): Promise<number> {
  const t = await connection.getBlockTime(await connection.getSlot("confirmed"));
  return t ?? Math.floor(Date.now() / 1000);
}

export async function fetchRound(program: any, id: bigint): Promise<RoundView | null> {
  const r = await program.account.round.fetchNullable(roundPda(id));
  if (!r) return null;
  const big = (x: any) => BigInt(x.toString());
  return {
    id, startTs: Number(r.startTs), earlyBoostEndTs: Number(r.earlyBoostEndTs), pivotEndTs: Number(r.pivotEndTs), endTs: Number(r.endTs),
    factionCount: r.factionCount, pools: r.factionPools.map(big), shares: r.factionShares.map(big), pivotFees: big(r.pivotFees),
    status: Object.keys(r.status)[0] as RoundView["status"], winningMask: r.winningFactionsMask,
  };
}

export function phaseOf(r: RoundView, now: number): Phase {
  if (r.status === "settled") return "settled";
  if (r.status === "cancelledRefundable") return "refundable";
  if (now < r.startTs) return "upcoming";
  if (now < r.earlyBoostEndTs) return "early";
  if (now < r.pivotEndTs) return "pivot";
  if (now < r.endTs) return "locked";
  return "ended";
}

/** Same formula as the program (floor). */
export function boostBps(r: RoundView, now: number): bigint {
  if (now >= r.earlyBoostEndTs) return BOOST_END_BPS;
  const elapsed = BigInt(Math.max(0, now - r.startTs));
  return BOOST_START_BPS - ((BOOST_START_BPS - BOOST_END_BPS) * elapsed) / BigInt(r.earlyBoostEndTs - r.startTs);
}

/**
 * Estimated payout multiple for 1 USDC staked now on faction f if f wins alone:
 * (pool + 1) * (1 - fee) * w / (shares_f + w), with w the current boost.
 */
export function payoutMultiple(r: RoundView, f: number, now: number, protocolFeeBps: number): number {
  const unit = 1_000_000n;
  const w = (unit * boostBps(r, now)) / 10_000n;
  const total = r.pools.reduce((a, b) => a + b, 0n) + r.pivotFees + unit;
  const net = (total * BigInt(10_000 - protocolFeeBps)) / 10_000n;
  return Number((net * w * 1000n) / ((r.shares[f] + w) * unit)) / 1000;
}

/** "10", "2.5", "0.000001" -> base units; rejects more than 6 decimals, zero, negatives and junk. */
export function parseUsdc(raw: unknown, max = 10_000): bigint {
  const s = String(raw ?? "").trim();
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(s)) throw new ActionInputError("Enter a USDC amount like 10 or 2.5 (up to 6 decimals).");
  const [whole, frac = ""] = s.split(".");
  const v = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  if (v <= 0n) throw new ActionInputError("Stake must be more than 0 USDC.");
  if (v > BigInt(max) * 1_000_000n) throw new ActionInputError(`Stake at most ${max} USDC per transaction.`);
  return v;
}

export const fmtUsdc = (v: bigint) => {
  const whole = v / 1_000_000n, frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

const ERROR_COPY: Record<string, string> = {
  StakingClosed: "Staking is closed for this round.",
  AlreadySettled: "This round is already settled.",
  InvalidFactionIndex: "That squad is not in this round.",
  ZeroAmount: "Stake must be more than 0 USDC.",
  MathOverflow: "That amount is too large.",
};

/** Simulate to size compute units and surface program errors as plain messages before the wallet sees the tx. */
async function simulateUnits(connection: Connection, payer: PublicKey, ixs: TransactionInstruction[]): Promise<number> {
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const probe = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message());
  const sim = await connection.simulateTransaction(probe, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  if (sim.value.err) {
    const code = (sim.value.logs ?? []).join("\n").match(/Error Code: (\w+)/)?.[1];
    throw new ActionInputError(code && ERROR_COPY[code] ? ERROR_COPY[code] : `The transaction would fail${code ? ` (${code})` : ""}.`);
  }
  return sim.value.unitsConsumed ?? 200_000;
}

export type StakeTxResult = { base64: string; units: number; weightBps: bigint; amount: bigint };

export async function buildStakeTx(connection: Connection, program: any, roundId: bigint, account: PublicKey, faction: number, amount: bigint): Promise<StakeTxResult> {
  const cfg = await program.account.arenaConfig.fetch(configPda());
  const mint: PublicKey = cfg.usdcMint;
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo) throw new Error("USDC mint not found on this cluster");
  const tokenProgram = mintInfo.owner; // SPL Token or Token-2022
  const userAta = getAssociatedTokenAddressSync(mint, account, false, tokenProgram);

  const bal = await connection.getTokenAccountBalance(userAta).catch(() => null);
  const have = bal ? BigInt(bal.value.amount) : 0n;
  if (have < amount) throw new ActionInputError(`This wallet has ${fmtUsdc(have)} USDC; this stake needs ${fmtUsdc(amount)}.`);

  const hasPosition = !!(await connection.getAccountInfo(positionPda(roundId, account)));
  const needLamports = 10_000 + (hasPosition ? 0 : await connection.getMinimumBalanceForRentExemption(155));
  if ((await connection.getBalance(account)) < needLamports) throw new ActionInputError(`This wallet needs about ${(needLamports / 1e9).toFixed(4)} SOL for fees and the position account.`);

  const ix: TransactionInstruction = await program.methods.placeStake(new BN(roundId.toString()), faction, new BN(amount.toString())).accountsPartial({
    user: account, config: configPda(), round: roundPda(roundId), vault: vaultPda(roundId), position: positionPda(roundId, account),
    userAta, usdcMint: mint, tokenProgram, systemProgram: anchor.web3.SystemProgram.programId,
  }).instruction();

  const used = await simulateUnits(connection, account, [ix]);
  const units = Math.ceil(used * 1.2) + 2_000; // headroom for the two compute budget instructions
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({
    payerKey: account, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 }), ix],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  const r = await fetchRound(program, roundId);
  return { base64: Buffer.from(tx.serialize()).toString("base64"), units, weightBps: boostBps(r!, await chainNow(connection)), amount };
}
