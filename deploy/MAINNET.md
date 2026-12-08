# Mainnet runbook (only after the owner's go)

Every step below sends mainnet transactions or spends real SOL. Run nothing here without an explicit go.

## Before

1. Back up, outside the repo: `target/deploy/strata_arena-keypair.json` (program id), `.keys/upgrade-authority.json`
   (upgrade authority and config admin), `.keys/oracle.json`, `.keys/sponsor.json`, and `.env`.
2. `.env` has `STRATA_MAINNET_RPC_URL` (a dedicated RPC such as Helius).
3. Fund (amounts from devnet measurements x 1.97 for mainnet rent):
   - upgrade authority: 3.2 SOL during the deploy (about 1.53 SOL stays locked as program rent; the temporary
     buffer's rent comes back), plus 0.01 for `init`;
   - oracle: 0.1 SOL (about 0.0035 SOL per round, 12 rounds a day);
   - sponsor: 0.5 SOL (about 0.0025 SOL per new player, 0.001 per returning player; the daily cap is 0.5 SOL).

## Steps

```bash
# 1. deploy (same program id as devnet)
solana program deploy target/deploy/strata_arena.so --program-id target/deploy/strata_arena-keypair.json \
  --upgrade-authority .keys/upgrade-authority.json --keypair .keys/upgrade-authority.json \
  -u "$STRATA_MAINNET_RPC_URL"
# 2. points mint and config
npm run oracle -- init --mainnet
# 3. server: point the services at mainnet (first round gets a 15-minute entry window)
#    in .keys/server.env set STRATA_NET_FLAG=--mainnet and STRATA_MAINNET_RPC_URL=<url>, then
deploy/push.sh --keys
```

## Rollback

```bash
# back to devnet: in .keys/server.env set STRATA_NET_FLAG= (empty), then
deploy/push.sh --keys
```

Rounds already open on mainnet still settle only while a mainnet runner is running. Refunds need no runner once a
round is settled.
