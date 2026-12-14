#!/usr/bin/env bash
# Update the running server to the latest code. Run from the cloned repo (the folder you ran setup.sh from):
#   cd ~/shopmanagement && sudo bash deploy/update.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
# one extra backup first (the API also backs up by itself every 6 hours)
sudo -u cipl env DB_PATH=/var/lib/cipl/cipl.db BACKUP_DIR=/var/lib/cipl/backups bash -c 'cd /opt/cipl && npm run backup -w @cipl/api -- /var/lib/cipl/backups'
sudo -u "${SUDO_USER:-root}" git -C "$SRC" pull --ff-only
rsync -a --delete --exclude node_modules --exclude 'apps/api/data' --exclude .git "$SRC"/ /opt/cipl/
cd /opt/cipl
npm ci
npm run build -w @cipl/web
chown -R cipl:cipl /opt/cipl
systemctl restart cipl-api   # new migrations apply on start
cp deploy/Caddyfile /etc/caddy/Caddyfile && systemctl reload caddy
