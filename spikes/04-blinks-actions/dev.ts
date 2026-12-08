// Manual check: local validator + seeded rounds + Actions server on a fixed port. Ctrl+C to stop.
// PUBLIC_BASE_URL=https://<your-tunnel> node dev.ts   (icons and share links use it)
import { createActionsServer } from "./src/server.ts";
import { startLocalnet } from "./src/localnet.ts";

const port = Number(process.env.PORT ?? 8787);
const net = await startLocalnet();
const server = createActionsServer({ rpcUrl: net.rpcUrl, publicBaseUrl: process.env.PUBLIC_BASE_URL ?? `http://localhost:${port}`, cluster: "localnet" });
server.listen(port, "127.0.0.1", () => {
  console.log(`Actions server: http://localhost:${port}/api/actions/round/1   (round page: /round/1, rules: /actions.json)`);
  console.log(`Local validator RPC: ${net.rpcUrl}   funded test wallet: ${net.users[0].publicKey.toBase58()}`);
});
const stop = () => { server.close(); net.stop(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
