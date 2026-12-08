#!/usr/bin/env bash
# Runs on the server as the strata user (no sudo). Installs Node and cloudflared under ~/, writes the user services.
set -euo pipefail
cd "$HOME"
NODE_VER=v22.23.5
if [ ! -x "$HOME/node/bin/node" ] || [ "$($HOME/node/bin/node -v)" != "$NODE_VER" ]; then
  curl -fsSLO "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.xz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VER/SHASUMS256.txt" | grep " node-$NODE_VER-linux-x64.tar.xz\$" | sha256sum -c -
  rm -rf node && mkdir node && tar -xJf "node-$NODE_VER-linux-x64.tar.xz" -C node --strip-components=1 && rm "node-$NODE_VER-linux-x64.tar.xz"
fi
mkdir -p bin
if [ ! -x bin/cloudflared ]; then
  curl -fsSL -o bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x bin/cloudflared
fi
mkdir -p .config/systemd/user keys app/.rounds && chmod 700 keys
cp app/deploy/systemd/*.service .config/systemd/user/
systemctl --user daemon-reload
echo "node $($HOME/node/bin/node -v), cloudflared $(bin/cloudflared --version | head -1)"
