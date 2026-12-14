# Go live at ₹0 (free cloud server)

Plan: one always-free Linux server, Caddy for free HTTPS, the API as a system service that restarts itself, backups copied to Google Drive. Nothing here is a paid service. Check each provider's current free terms before relying on them (**verify**).

## What you get
- `https://<your-ip-with-dashes>.sslip.io` (a free name that points at your server's IP; Caddy fetches the certificate by itself). Staff, owners and the customer QR all use this one address.
- The web app and the API on the same address (`/api/...` goes to the API), so cookies and the QR work without extra settings.
- Automatic backup every 6 hours, a second copy synced to Google Drive.

## Step 1: get the server (you do this; it needs your sign-up)
1. Create an Oracle Cloud account and choose a home region near you (it cannot be changed later). A card is asked for identity checking only; stay on **Always Free** resources and do not upgrade.
2. Create an Ubuntu 24.04 instance on an Always Free shape (Ampere A1 ARM, 1–2 OCPU and 6–12 GB, or the small AMD micro). If the region says "out of capacity", try again later or another availability domain.
3. Save the SSH key it gives you. Note the public IP.
4. In the instance's **Virtual Cloud Network → Security List**, add ingress rules for TCP 80 and 443 from 0.0.0.0/0 (port 22 is already open).
5. Make the public IP **reserved** (free) so it never changes. If it changed, your address and printed QR would break.

## Step 2: install (about 5 minutes)
```bash
ssh ubuntu@<server-ip>
git clone https://github.com/VikyHari/shopmanagement.git
cd shopmanagement && sudo bash deploy/setup.sh
```
The script installs Node 22, Caddy and rclone, builds the web app, installs the `cipl-api` service, and prints your site address. Settings live in `/etc/cipl/cipl.env` (template: `deploy/cipl.env.example`). Delivery-app secrets go there too, never in the database.

## Step 3: the three owner logins (once)
```bash
sudo -u cipl env DB_PATH=/var/lib/cipl/cipl.db bash -c 'cd /opt/cipl && npm run create-owners -w @cipl/api'
```
Each owner types their own password (hidden). Then open the site address and sign in. The demo logins do not exist on the real database.

## Step 4: backups off the server
```bash
sudo -u cipl rclone config        # new remote named "gdrive" (Google Drive); follow the prompts
sudo -u cipl crontab -e           # add:  17 * * * * /opt/cipl/deploy/rclone-sync.sh
```
Backups appear in Drive under `cipl-backups`. Once a month restore one onto a spare copy to prove it works (`docs`: DEPLOYMENT_GUIDE.md, "Backup, verify, restore").
A free server can be reclaimed if it sits idle for a long time (**verify** Oracle's current rule), so keep using it and keep the Drive copies.

## Updating later
```bash
cd ~/shopmanagement && sudo bash deploy/update.sh
```
It takes a backup, pulls the latest code, rebuilds, restarts (new migrations apply on start) and reloads Caddy.

## Useful commands
- Is it running: `systemctl status cipl-api caddy`
- Logs: `journalctl -u cipl-api -n 100 --no-pager`
- Where the data is: `/var/lib/cipl/cipl.db` (backups in `/var/lib/cipl/backups` and `/var/lib/cipl/offsite`)

## Before you tell customers
- Print the table QR **after** the address is final (Logins & setup page). A changed address means reprinting.
- A nicer name (`order.yourcafe.in`) needs your own domain, which is the one thing that costs money (about ₹800–1,000 a year, **verify**). Point an A record at the server IP and change `SITE_ADDRESS` in `/etc/cipl/cipl.env`, then `sudo systemctl restart caddy`.
- Still open for the owners: Q-32 (customer phone retention, limits, kitchen printing) and Q-33 (delivery-app access, commission). Real Swiggy/Zomato orders need their partner approval first.
- Not verified here: the scripts were syntax-checked and the API and web build were compiled, but I have not run them on a real Ubuntu server. Expect to fix small things on the first install.
