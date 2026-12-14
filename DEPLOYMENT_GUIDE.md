# Deployment Guide

*Placeholder — Phase 8.* Will cover: VPS setup, HTTPS, env/secret handling, migrations (backup first, rollback = restore), Litestream replication, restore drill, user provisioning, monitoring. No deployment has been done; no production data exists.

## First-time owner logins (three owners)
Each owner chooses their own password. Run once, on the server, before anyone signs in:

```powershell
$env:CIPL_OWNER1_USERNAME="..."; $env:CIPL_OWNER1_FULLNAME="..."; $env:CIPL_OWNER1_PASSWORD="..."
$env:CIPL_OWNER2_USERNAME="..."; $env:CIPL_OWNER2_FULLNAME="..."; $env:CIPL_OWNER2_PASSWORD="..."
$env:CIPL_OWNER3_USERNAME="..."; $env:CIPL_OWNER3_FULLNAME="..."; $env:CIPL_OWNER3_PASSWORD="..."
npx tsx apps/api/src/create-owners.ts
```
It refuses to run if any user exists, needs three different usernames, and creates nothing unless all three are complete. Clear the variables afterwards.

## Backup, verify, restore (T-017)
Run from `apps/api`. `DB_PATH` selects the database (default `data/cipl.db`).

```powershell
npm run backup                      # safe while the app runs; writes data/backups/cipl-<time>.db and verifies it
npm run backup:verify -- <file>     # integrity, foreign keys, audit hash chain, row counts
npm run backup:restore -- <file>    # stop the app first; verifies, keeps the old db as *.before-restore-<time>
```
Restore refuses any backup that fails verification. A backup with an edited audit entry is reported with the entry number. Recommended: back up at every shift close and copy the file off the machine (another drive or cloud storage); do a restore drill monthly on a copy.

### Automatic backups (set in the environment of the API)
BACKUP_DIR (default data/backups), BACKUP_COPY_DIR (second copy on another drive or synced cloud folder, recommended), BACKUP_EVERY_HOURS (6), BACKUP_KEEP (30), AUTO_BACKUP=off to disable. Restore with npm run backup:restore.

## Creating the three owner logins (once, on the real database)
In a terminal in the project folder run: `npm run create-owners -w @cipl/api`. It asks each owner in turn (Vigneshwar, Lakshman, Elavarasan) for a username (Enter keeps the suggestion) and a password that only that owner types, hidden, twice, at least 10 characters. It refuses to run if any user already exists. The real database is data/cipl.db; the demo uses data/demo.db and its demo logins must never be used for real records. Then start the app with `npm run dev -w @cipl/api`.

## Free cloud go-live
See docs/GO_LIVE.md and the deploy/ folder (setup.sh, update.sh, Caddyfile, systemd service, rclone sync).
Shop PC with Cloudflare Tunnel (no Oracle needed): docs/GO_LIVE_SHOP_PC.md and deploy/windows/.
