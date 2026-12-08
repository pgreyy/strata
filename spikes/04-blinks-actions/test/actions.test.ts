// Spike 04 end-to-end: Actions server against a local validator running the Spike 03 program.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import anchor from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createActionsServer, ACTION_VERSION } from "../src/server.ts";
import { startLocalnet, type Localnet } from "../src/localnet.ts";
import { IDL, PROGRAM_ID, configPda, positionPda, roundPda, vaultPda } from "../src/chain.ts";
import { validateAction, validateActionsJson, validatePostResponse } from "../src/validate.ts";

const { BorshInstructionCoder } = anchor as any;
let net: Localnet;
let server: ReturnType<typeof createActionsServer>;
let base = "";
const PUBLIC = "https://strata.example";

const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { res, json, text };
};
const assertCors = (res: Response, where: string) => {
  assert.equal(res.headers.get("access-control-allow-origin"), "*", `${where} allow-origin`);
  assert.match(res.headers.get("access-control-allow-methods") ?? "", /GET.*POST.*OPTIONS/, `${where} allow-methods`);
  for (const h of ["Content-Type", "Authorization", "Accept-Encoding"]) assert.ok((res.headers.get("access-control-allow-headers") ?? "").includes(h), `${where} allow-headers ${h}`);
  assert.equal(res.headers.get("x-action-version"), ACTION_VERSION, `${where} X-Action-Version`);
};

before(async () => {
  net = await startLocalnet();
  server = createActionsServer({ rpcUrl: net.rpcUrl, publicBaseUrl: PUBLIC, cluster: "localnet" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server?.close(); net?.stop(); });

test("OPTIONS preflight on actions.json and every action route returns CORS headers", async () => {
  for (const p of ["/actions.json", "/api/actions/round/1", "/api/actions/round/1/next", "/api/actions/round/1/share"]) {
    const { res } = await req("OPTIONS", p, undefined, { "access-control-request-method": "POST", origin: "https://dial.to" });
    assert.ok(res.status === 204 || res.status === 200, `${p} status ${res.status}`);
    assertCors(res, `OPTIONS ${p}`);
  }
});

test("GET /actions.json: valid rules, CORS", async () => {
  const { res, json } = await req("GET", "/actions.json");
  assert.equal(res.status, 200);
  assertCors(res, "actions.json");
  assert.deepEqual(validateActionsJson(json), []);
  assert.deepEqual(json.rules[0], { pathPattern: "/round/*", apiPath: "/api/actions/round/*" });
});

test("GET round action: schema, human-first copy, <=5-word verb labels, absolute https icon", async () => {
  const { res, json } = await req("GET", "/api/actions/round/1");
  assert.equal(res.status, 200);
  assertCors(res, "GET round");
  assert.deepEqual(validateAction(json, "GET round"), []);
  assert.equal(json.title, "Strata: 24h Squad Arena");
  assert.equal(json.icon, `${PUBLIC}/icon.svg`);
  assert.equal(json.disabled, false);
  assert.match(json.description, /^Early Lock \(1\.25x-1\.00x Boost\)/);
  for (const n of ["Wall Street Vault", "Trend Leaders", "Micro-Cap Pack", "Fade the Crowd"]) assert.ok(json.description.includes(n), n);
  const labels = json.links.actions.map((a: any) => a.label);
  assert.deepEqual(labels, ["Stake 10 USDC on Vault", "Stake 10 USDC on Trend", "Stake 10 USDC on Pack", "Stake 10 USDC on Fade", "Back your squad"]);
  const form = json.links.actions[4];
  assert.equal(form.href, "/api/actions/round/1?faction={faction}&amount={amount}");
  assert.deepEqual(form.parameters[0].options.map((o: any) => o.label), ["Wall Street Vault", "Trend Leaders", "Micro-Cap Pack", "Fade the Crowd"]);
});

test("GET future round: disabled with a verb label and no buttons; unknown round 404 with message", async () => {
  const { json } = await req("GET", "/api/actions/round/2");
  assert.deepEqual(validateAction(json, "GET round 2"), []);
  assert.equal(json.disabled, true);
  assert.equal(json.label, "Wait for next round");
  assert.deepEqual(json.links.actions, []);
  const nf = await req("GET", "/api/actions/round/99");
  assert.equal(nf.res.status, 404);
  assert.equal(typeof nf.json.message, "string");
  assertCors(nf.res, "404");
});

let stakeSig = "";
test("POST stake: unsigned base64 v0 transaction that decodes to place_stake with the right accounts, simulates, then signs and lands", async () => {
  const user = net.users[0];
  const { res, json } = await req("POST", "/api/actions/round/1?faction=0&amount=10", { account: user.publicKey.toBase58() });
  assert.equal(res.status, 200, JSON.stringify(json));
  assertCors(res, "POST round");
  assert.deepEqual(validatePostResponse(json), []);
  assert.match(json.message, /^Back Wall Street Vault with 10 USDC at about 1\.2\dx shares\.$/);
  assert.deepEqual(json.links.next, { type: "post", href: "/api/actions/round/1/next?faction=0" });

  const tx = VersionedTransaction.deserialize(Buffer.from(json.transaction, "base64"));
  assert.equal(tx.version, 0);
  const msg = tx.message;
  assert.ok(msg.staticAccountKeys[0].equals(user.publicKey), "fee payer = user");
  assert.equal(msg.header.numRequiredSignatures, 1, "only the user signs");
  assert.equal(tx.signatures.length, 1);
  assert.ok(tx.signatures[0].every((b) => b === 0), "unsigned");
  const { value: valid } = await net.connection.isBlockhashValid(msg.recentBlockhash, { commitment: "confirmed" });
  assert.ok(valid, "fresh blockhash");

  const ixs = msg.compiledInstructions;
  const pid = (i: number) => msg.staticAccountKeys[ixs[i].programIdIndex];
  assert.equal(ixs.length, 3);
  assert.ok(pid(0).equals(ComputeBudgetProgram.programId) && pid(1).equals(ComputeBudgetProgram.programId), "compute budget first");
  assert.ok(pid(2).equals(PROGRAM_ID));
  const decoded = new BorshInstructionCoder(IDL).decode(Buffer.from(ixs[2].data));
  assert.equal(decoded.name, "place_stake");
  assert.equal(decoded.data.round_id.toString(), "1");
  assert.equal(decoded.data.faction_idx, 0);
  assert.equal(decoded.data.amount.toString(), "10000000");
  const keys = ixs[2].accountKeyIndexes.map((i) => msg.staticAccountKeys[i].toBase58());
  const ata = getAssociatedTokenAddressSync(net.mint, user.publicKey).toBase58();
  assert.deepEqual(keys.slice(0, 6), [user.publicKey, configPda(), roundPda(1n), vaultPda(1n), positionPda(1n, user.publicKey)].map((k) => k.toBase58()).concat(ata));

  const sim = await net.connection.simulateTransaction(tx, { sigVerify: false, commitment: "confirmed" });
  assert.equal(sim.value.err, null, (sim.value.logs ?? []).join("\n"));
  assert.ok((sim.value.logs ?? []).some((l) => l.includes(`${PROGRAM_ID.toBase58()} success`)));
  const limit = new DataView(ixs[0].data.buffer, ixs[0].data.byteOffset).getUint32(1, true);
  assert.ok(sim.value.unitsConsumed! <= limit, `units ${sim.value.unitsConsumed} within limit ${limit}`);

  tx.sign([user]); // stands in for the wallet
  stakeSig = await net.connection.sendRawTransaction(tx.serialize());
  await net.connection.confirmTransaction(stakeSig, "confirmed");
  const posInfo = await net.connection.getAccountInfo(positionPda(1n, user.publicKey));
  assert.equal(posInfo?.data.length, 155, "position account created on-chain");
  const vault = await net.connection.getTokenAccountBalance(vaultPda(1n));
  assert.equal(vault.value.amount, "10000000");
});

test("NextAction chaining: callback with account + signature returns a valid follow-up action; share returns an X link", async () => {
  const user = net.users[0];
  const { res, json } = await req("POST", "/api/actions/round/1/next?faction=0", { account: user.publicKey.toBase58(), signature: stakeSig });
  assert.equal(res.status, 200, JSON.stringify(json));
  assertCors(res, "next");
  assert.deepEqual(validateAction(json, "next", true), []);
  assert.equal(json.title, "You backed Wall Street Vault");
  assert.match(json.description, /10 USDC on Wall Street Vault/);
  assert.deepEqual(json.links.actions.map((a: any) => [a.type, a.label]), [["transaction", "Stake 10 USDC more"], ["external-link", "Share this round"]]);
  const share = await req("POST", "/api/actions/round/1/share?faction=0", { account: user.publicKey.toBase58() });
  assert.equal(share.json.type, "external-link");
  assert.match(share.json.externalLink, /^https:\/\/x\.com\/intent\/post\?text=I%20backed%20Wall%20Street%20Vault/);
  const bad = await req("POST", "/api/actions/round/1/next", { account: user.publicKey.toBase58(), signature: "1".repeat(64) });
  assert.equal(bad.res.status, 400);
});

test("POST form action: faction and amount from the parameter template; decimals respected", async () => {
  const user = net.users[1];
  const { res, json } = await req("POST", "/api/actions/round/1?faction=3&amount=2.5", { account: user.publicKey.toBase58() });
  assert.equal(res.status, 200, JSON.stringify(json));
  const tx = VersionedTransaction.deserialize(Buffer.from(json.transaction, "base64"));
  const d = new BorshInstructionCoder(IDL).decode(Buffer.from(tx.message.compiledInstructions[2].data));
  assert.equal(d.data.faction_idx, 3);
  assert.equal(d.data.amount.toString(), "2500000");
});

test("POST errors: 400 with a plain message and CORS for every bad input", async () => {
  const acct = net.users[0].publicKey.toBase58();
  const cases: [string, unknown, RegExp][] = [
    ["/api/actions/round/1?faction=0&amount=10", { account: "not-a-key" }, /Invalid account/],
    ["/api/actions/round/1?faction=0&amount=10", {}, /Invalid account/],
    ["/api/actions/round/1?faction=7&amount=10", { account: acct }, /not in this round/],
    ["/api/actions/round/1?faction=0&amount=1.1234567", { account: acct }, /up to 6 decimals/],
    ["/api/actions/round/1?faction=0&amount=0", { account: acct }, /more than 0/],
    ["/api/actions/round/1?faction=0&amount=20000", { account: acct }, /at most 10000/],
    ["/api/actions/round/1?faction=0&amount=10", { account: net.users[2].publicKey.toBase58() }, /has 0 USDC/],
    ["/api/actions/round/1?faction=0&amount=10", { account: Keypair.generate().publicKey.toBase58() }, /has 0 USDC/],
    ["/api/actions/round/2?faction=0&amount=10", { account: acct }, /Staking is closed/],
    ["/api/actions/round/abc?faction=0&amount=10", { account: acct }, /Invalid round id/],
  ];
  for (const [path, body, re] of cases) {
    const { res, json } = await req("POST", path, body);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)} -> ${res.status}`);
    assertCors(res, path);
    assert.match(json.message, re, path);
  }
});

test("fallback page and crawler files: server-rendered round page with OG/Twitter tags; robots, sitemap, llms", async () => {
  const page = await req("GET", "/round/1");
  assert.equal(page.res.status, 200);
  assert.match(page.text, /<h1>Strata: 24h Squad Arena: round 1<\/h1>/);
  assert.match(page.text, /Wall Street Vault/);
  for (const tag of ["og:title", "og:image", "twitter:card", "twitter:image"]) assert.ok(page.text.includes(tag), tag);
  assert.match((await req("GET", "/robots.txt")).text, /User-agent: \*\nAllow: \//);
  assert.match((await req("GET", "/sitemap.xml")).text, /<loc>https:\/\/strata\.example\/round\/1<\/loc>/);
  assert.match((await req("GET", "/llms.txt")).text, /^# Strata/);
  assert.equal((await req("GET", "/icon.svg")).res.headers.get("content-type"), "image/svg+xml");
});
