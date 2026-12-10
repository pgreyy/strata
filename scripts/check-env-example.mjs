// Fails if .env.example holds anything that looks like a real secret: a value on a key, secret, token or password line,
// a CoinGecko key, a private key block, a keypair byte array or a long base58 string. Paths to key files are allowed.
// Run: npm run check:env (also part of npm test).
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? new URL("../.env.example", import.meta.url);
const lines = readFileSync(file, "utf8").split(/\r?\n/);
const problems = [];
lines.forEach((raw, i) => {
  const line = raw.trim();
  if (!line) return;
  const at = `.env.example line ${i + 1}`;
  if (/-----BEGIN [A-Z ]*KEY-----/.test(line)) problems.push(`${at}: private key block`);
  if (/\[\s*\d{1,3}(\s*,\s*\d{1,3}){31,}\s*\]/.test(line)) problems.push(`${at}: keypair byte array`);
  if (/\bCG-[A-Za-z0-9]{10,}/.test(line)) problems.push(`${at}: CoinGecko API key`);
  if (line.startsWith("#")) return;
  const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
  if (!m) return;
  const [, key, value] = m;
  const v = value.replace(/^["']|["']$/g, "").trim();
  if (/(_KEY|SECRET|TOKEN|PASSWORD|MNEMONIC|SEED)$/.test(key) && v) problems.push(`${at}: ${key} must be empty`);
  if (/(^|[^A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{60,}([^A-Za-z0-9]|$)/.test(v)) problems.push(`${at}: ${key} looks like a base58 secret`);
});
if (problems.length) {
  console.error(`check:env failed\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`check:env ok: .env.example has no real keys (${lines.length} lines)`);
