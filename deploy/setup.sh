#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu 22.04/24.04 server (Oracle Always Free VM works). Run as a sudo user:
#   git clone https://github.com/VikyHari/shopmanagement.git && cd shopmanagement && sudo bash deploy/setup.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"

apt-get update
apt-get install -y curl ca-certificates debian-keyring debian-archive-keyring apt-transport-https build-essential python3 rclone ufw rsync git
# Node 22
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
# Caddy
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

id cipl >/dev/null 2>&1 || useradd --system --home /opt/cipl --shell /usr/sbin/nologin cipl
mkdir -p /opt/cipl /etc/cipl /var/lib/cipl/backups /var/lib/cipl/offsite
if [ "$SRC" != /opt/cipl ]; then rsync -a --delete --exclude node_modules --exclude 'apps/api/data' --exclude .git "$SRC"/ /opt/cipl/; fi

if [ ! -f /etc/cipl/cipl.env ]; then
  cp /opt/cipl/deploy/cipl.env.example /etc/cipl/cipl.env
  IP="$(curl -fsS https://api.ipify.org || true)"
  [ -n "$IP" ] && sed -i "s|^SITE_ADDRESS=.*|SITE_ADDRESS=${IP//./-}.sslip.io|" /etc/cipl/cipl.env
  chmod 640 /etc/cipl/cipl.env; chown root:cipl /etc/cipl/cipl.env
fi

cd /opt/cipl
npm ci
npm run build -w @cipl/web
chown -R cipl:cipl /opt/cipl /var/lib/cipl

cp deploy/cipl-api.service /etc/systemd/system/cipl-api.service
cp deploy/Caddyfile /etc/caddy/Caddyfile
# Caddy reads SITE_ADDRESS from the same env file
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=/etc/cipl/cipl.env\n' > /etc/systemd/system/caddy.service.d/env.conf
systemctl daemon-reload
systemctl enable --now cipl-api
systemctl restart caddy

# firewall: ssh, http, https only (Oracle also has its own network rules: see docs/GO_LIVE.md)
ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable

echo
echo "Done. Site address: $(grep ^SITE_ADDRESS /etc/cipl/cipl.env)"
echo "NEXT, once: each owner creates their own login:"
echo "  sudo -u cipl env DB_PATH=/var/lib/cipl/cipl.db bash -c 'cd /opt/cipl && npm run create-owners -w @cipl/api'"
