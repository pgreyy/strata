// Website join check: a throwaway wallet joins the open round through the site's API (build, sign, submit).
//   node apps/web/scripts-join-check.ts [base url] [team]
import { Keypair, Transaction } from "@solana/web3.js";
import { mkdirSync, writeFileSync } from "node:fs";
const base = process.argv[2] ?? "http://localhost:8787", team = Number(process.argv[3] ?? 1);
const st = await (await fetch(`${base}/api/state`)).json();
if (!st.open) throw new Error("no open round");
const kp = Keypair.generate();
mkdirSync(".rounds/devnet/players", { recursive: true });
writeFileSync(`.rounds/devnet/players/${st.open.id}-${kp.publicKey.toBase58()}.json`, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
const post = async (p: string, b: unknown) => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
const { tx } = await post("/api/join", { wallet: kp.publicKey.toBase58(), team, round: st.open.id });
const t = Transaction.from(Buffer.from(tx, "base64")); t.partialSign(kp);
const { signature } = await post("/api/submit", { tx: t.serialize({ requireAllSignatures: false }).toString("base64") });
console.log(`joined round ${st.open.id} team ${team} as ${kp.publicKey.toBase58()}: ${signature}`);
const again = await fetch(`${base}/api/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: kp.publicKey.toBase58(), team: 2, round: st.open.id }) });
console.log(`second join attempt: ${again.status} ${(await again.json()).error}`);
const me = await (await fetch(`${base}/api/me?wallet=${kp.publicKey.toBase58()}`)).json();
console.log(`me: ${JSON.stringify(me.entries)}`);
