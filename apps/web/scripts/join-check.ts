// Website points check: a throwaway wallet claims its free points once and stakes a custom amount on the open round,
// through the site's API (build, sign, submit). The wallet file is kept under .rounds (ignored by git) so a later run
// can stake with the same wallet.
//   node apps/web/scripts/join-check.ts claim [base url]
//   node apps/web/scripts/join-check.ts stake <wallet address> <amount> <team> [base url]
// WALLET_FEE=40000 makes the stand-in wallet add a compute-unit limit and price worth that many lamports before it
// signs, as phone wallets do.
import { ComputeBudgetProgram, Keypair, Transaction } from "@solana/web3.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [mode, ...rest] = process.argv.slice(2);
const DIR = ".rounds/devnet/players";
const post = async (base: string, p: string, b: unknown) => {
  const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const j = await r.json();
  return { ok: r.ok, status: r.status, ...j };
};
async function signSubmit(base: string, kp: Keypair, tx: string) {
  let t = Transaction.from(Buffer.from(tx, "base64"));
  const fee = Number(process.env.WALLET_FEE ?? 0);
  if (fee > 0) {
    const units = 200_000;
    t = new Transaction({ feePayer: t.feePayer, recentBlockhash: t.recentBlockhash }).add(
      ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.round((fee * 1e6) / units) }), ...t.instructions);
  }
  t.partialSign(kp);
  const r = await post(base, "/api/submit", { tx: t.serialize({ requireAllSignatures: false }).toString("base64") });
  if (!r.ok) throw new Error(`submit: ${r.error}`);
  return r.signature as string;
}
const me = async (base: string, w: string) => (await fetch(`${base}/api/me?wallet=${w}`)).json();

if (mode === "claim") {
  const base = rest[0] ?? "http://localhost:8787";
  const kp = Keypair.generate(), w = kp.publicKey.toBase58();
  mkdirSync(DIR, { recursive: true });
  writeFileSync(`${DIR}/points-${w}.json`, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  const c = await post(base, "/api/claim", { wallet: w });
  if (!c.ok) throw new Error(`claim: ${c.error}`);
  console.log(`claimed as ${w}: ${await signSubmit(base, kp, c.tx)}`);
  const again = await post(base, "/api/claim", { wallet: w });
  console.log(`second claim: ${again.status} ${again.error}`);
  const m = await me(base, w);
  console.log(`me: points ${m.points}, stakeable ${m.stakeable}, claimed ${m.claimed}`);
} else if (mode === "stake") {
  const [w, amount, team, b] = rest;
  const base = b ?? "http://localhost:8787";
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${DIR}/points-${w}.json`, "utf8"))));
  const st = await (await fetch(`${base}/api/state`)).json();
  if (!st.open) throw new Error("no open round");
  const m0 = await me(base, w);
  const over = await post(base, "/api/stake", { wallet: w, team: Number(team), round: st.open.id, amount: m0.stakeable + 1 });
  console.log(`stake above balance: ${over.status} ${over.error}`);
  const zero = await post(base, "/api/stake", { wallet: w, team: Number(team), round: st.open.id, amount: 0 });
  console.log(`stake of 0: ${zero.status} ${zero.error}`);
  const s = await post(base, "/api/stake", { wallet: w, team: Number(team), round: st.open.id, amount: Number(amount) });
  if (!s.ok) throw new Error(`stake: ${s.error}`);
  console.log(`staked ${amount} on team ${team} in round ${st.open.id}: ${await signSubmit(base, kp, s.tx)}`);
  const again = await post(base, "/api/stake", { wallet: w, team: (Number(team) + 1) % 4, round: st.open.id, amount: 1 });
  console.log(`second stake: ${again.status} ${again.error}`);
  const m = await me(base, w);
  console.log(`me: points ${m.points}, entries ${JSON.stringify(m.entries.filter((e: any) => e.id === st.open.id))}`);
} else {
  console.log("usage: join-check.ts claim [base] | stake <wallet> <amount> <team> [base]");
}
