#!/usr/bin/env bash
# From the laptop: copy the app to the server (no keys, no .git, no build output), install dependencies, restart.
#   deploy/push.sh            code only
#   deploy/push.sh --web      code only, restart only the website (the round runner keeps running)
#   deploy/push.sh --keys     also copy .keys/oracle.json, .keys/sponsor.json, the tunnel token and the server env
# The upgrade authority key is never copied.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${STRATA_HOST:-strata@75.119.142.104}"
SSH="ssh -o IdentitiesOnly=yes -i ${STRATA_SSH_KEY:-$HOME/.ssh/clewbook_vps_new}"
rsync -az --delete -e "$SSH" \
  --exclude .git --exclude node_modules --exclude target --exclude .anchor --exclude test-ledger --exclude .keys --exclude .env \
  --exclude .rounds --exclude .localnet-wallet --exclude 'spikes/*/node_modules' --exclude 'spikes/*/target' --exclude packages/oracle/.test-rounds \
  ./ "$HOST:app/"
if [ "${1:-}" = "--keys" ]; then
  umask 077
  $SSH "$HOST" 'mkdir -p ~/keys && chmod 700 ~/keys'
  scp -q -o IdentitiesOnly=yes -i "${STRATA_SSH_KEY:-$HOME/.ssh/clewbook_vps_new}" .keys/oracle.json .keys/sponsor.json .keys/house-*.json .keys/server.env "$HOST:keys/"
  printf 'TUNNEL_TOKEN=%s\n' "$(tr -d '\n' < .keys/tunnel-token.txt)" | $SSH "$HOST" 'cat > ~/keys/tunnel.env'
  $SSH "$HOST" 'cd ~/keys && mv server.env strata.env && chmod 600 *'
fi
UNITS="strata-web strata-runner strata-tunnel"
INSTALL="bash app/deploy/install.sh && cd app && PATH=\$HOME/node/bin:\$PATH npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null"
# --web: no dependency changes, so leave node_modules (and the running round runner) alone
[ "${1:-}" = "--web" ] && UNITS="strata-web" && INSTALL="cd app"
$SSH "$HOST" "$INSTALL && systemctl --user restart $UNITS && systemctl --user enable strata-web strata-runner strata-tunnel >/dev/null 2>&1; systemctl --user --no-pager status strata-web strata-runner strata-tunnel | grep -E '●|Active:'"
