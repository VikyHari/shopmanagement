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
