# Go live at ₹0 on the shop PC (Cloudflare Tunnel)

The system runs on a Windows PC at the shop that stays switched on. A free Cloudflare Tunnel gives it a public https address with no router changes. Data stays on that PC; backups also copy to a cloud-synced folder. Check Cloudflare's current free terms before relying on them (**verify**).

## What runs
- **API** (port 3000) holding `apps/api/data/cipl.db`.
- **Gateway** (port 8080, `deploy/windows/gateway.mjs`): serves the web app and forwards `/api/*` to the API. One address for staff, owners and the customer QR.
- **cloudflared**: connects the gateway to the internet.
- `start.ps1` starts all three and restarts any that stop. `install-autostart.ps1` starts it at Windows sign-in.

## One-time setup
1. Install Node 22 and Git on the PC, then `git clone https://github.com/VikyHari/shopmanagement.git`, `cd shopmanagement`, `npm ci`.
2. Install cloudflared: `winget install Cloudflare.cloudflared` (**verify** the package name).
3. Owners' logins, once, typed by each owner themselves: `npm run create-owners -w @cipl/api`.
4. Copy `deploy\windows\shop.env.example` to `deploy\windows\shop.env`. Set `BACKUP_COPY_DIR` to a folder that syncs to the cloud (for example Google Drive for desktop). `shop.env` is never committed.
5. Start it: `powershell -ExecutionPolicy Bypass -File deploy\windows\start.ps1`. The first run builds the web app. Open `http://localhost:8080` on the PC.
6. Make it start by itself: `powershell -ExecutionPolicy Bypass -File deploy\windows\install-autostart.ps1`. In Windows power settings set "Sleep: Never" while plugged in, or the shop goes offline when the PC sleeps.

## Public address: two ways
**A. Free, no domain (testing, or a first week).** With no token set, `start.ps1` runs a quick tunnel. Find the `https://….trycloudflare.com` address in `apps\api\data\logs\tunnel.err.log`. It **changes every restart**, so do not print QR codes with it. It also has no uptime promise.

**B. Fixed address (needed before printing the table QR).** A stable address needs a domain on your Cloudflare account. A domain costs about ₹800–1,000 a year (**verify**); that is the one unavoidable cost. Create the Cloudflare account yourself (the account you choose; I never hold your login). Then: add the domain → Zero Trust → Networks → Tunnels → Create tunnel → choose "Cloudflared", copy the token into `CLOUDFLARE_TUNNEL_TOKEN` in `shop.env`, and set the public hostname (for example `order.yourcafe.in`) to service `http://localhost:8080`. Restart `start.ps1`.

## Staff on the shop network
Staff can use the public https address from any device. On `http://localhost:8080` (this PC only) it also works. A plain `http://192.168.x.x` address will not keep staff signed in, because sign-in cookies are marked secure and need https.

## Backups
The API saves a verified backup every 6 hours into `apps/api/data/backups` and a second copy into `BACKUP_COPY_DIR`. Restore steps are in `DEPLOYMENT_GUIDE.md`. The cloud folder is the real protection if this PC dies or is stolen, so check it fills up. Do a restore drill monthly on a copy.

## Updating
`git pull`, `npm ci`, `npm run build -w @cipl/web`, then restart `start.ps1` (new database migrations apply on start). Take a backup first: `npm run backup -w @cipl/api`.

## Know the limits
- If the PC is off, asleep, offline or the power fails, customers cannot order by QR and delivery-app webhooks fail. The POS offline queue covers billing on that PC's browser only if the page is already open.
- One PC is one point of failure. A UPS and the cloud backup folder are worth having.
- Tested here: the gateway serves the app, forwards `/api`, refuses path tricks, and returns a clear message when the API is down. The PowerShell scripts parse but have not been run on the shop PC, and cloudflared was not run at all.
