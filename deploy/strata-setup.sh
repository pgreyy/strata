#!/usr/bin/env bash
# One-time server setup, run with sudo by the server owner. It only creates the "strata" user and lets that user's
# services run at boot. It does not touch any other user, service, package or cloudflared config.
#   sudo bash strata-setup.sh "<ssh public key line>"
set -euo pipefail
PUBKEY="${1:?usage: sudo bash strata-setup.sh \"ssh-ed25519 AAAA... comment\"}"
id strata >/dev/null 2>&1 || useradd --create-home --shell /bin/bash strata
install -d -m 700 -o strata -g strata /home/strata/.ssh
touch /home/strata/.ssh/authorized_keys
grep -qxF "$PUBKEY" /home/strata/.ssh/authorized_keys || echo "$PUBKEY" >> /home/strata/.ssh/authorized_keys
chown strata:strata /home/strata/.ssh/authorized_keys && chmod 600 /home/strata/.ssh/authorized_keys
chmod 750 /home/strata
loginctl enable-linger strata
echo "strata user ready (services start at boot). Free memory and disk:"
free -m | sed -n 2p; df -h /home | tail -1
