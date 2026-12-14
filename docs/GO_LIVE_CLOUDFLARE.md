# Go live on Cloudflare (free plan)

One Worker serves the web app and the API. The database is a SQLite **Durable Object** (the same SQLite the app already
uses, with real all-or-nothing transactions, so the ledgers and the audit chain stay safe). Backups go to an **R2** bucket.
Cost on the free plan: **₹0**; when a free limit is reached, Cloudflare simply refuses requests until the next day. It
does not bill you.

> Why not D1? D1 has no multi-statement transactions, and this system's money ledgers, stock ledger and hash-chained
> audit log depend on them. A Durable Object's SQLite keeps them and runs the existing code almost unchanged.

## What you do (about 20 minutes)

1. **Create your Cloudflare account yourself** at dash.cloudflare.com (free). Nobody else should do this for you.
2. In a terminal in `shopmanagement`:
   ```powershell
   npm install
   npx wrangler login
   ```
   (a browser opens; approve it).
3. **R2 bucket.** In the dashboard open *R2 object storage* and enable it. Cloudflare may ask for a payment card to
   switch R2 on; the free allowance is 10 GB, far more than this app needs. If you cannot or will not add a card, skip
   R2: delete the `r2_buckets` block in `apps/worker/wrangler.jsonc` and the daily backup will not run (see "Backups").
   ```powershell
   npx wrangler r2 bucket create cipl-outlet-backups
   ```
4. **A secret for setup** (pick a long random value, keep it in your password manager):
   ```powershell
   cd apps\worker
   npx wrangler secret put SETUP_TOKEN
   ```
5. **Deploy:**
   ```powershell
   npm run deploy
   ```
   It prints your address, like `https://cipl-outlet.<something>.workers.dev`.
6. **Create the three owner logins**, each owner typing their own password:
   ```powershell
   .\scripts\create-owners.ps1 -Site https://cipl-outlet.<something>.workers.dev
   ```
7. Open the address, sign in, then take the SOP's first-day steps.

Update later with `npm run deploy` again. Your data is kept.

## The free limits that matter

| What | Free allowance | Effect when reached |
|---|---|---|
| Worker requests | 100,000 per day | Cloudflare refuses until 00:00 UTC (05:30 IST) |
| Durable Object requests | 100,000 per day | same |
| Durable Object storage | 5 GB | writes refused |
| R2 storage | 10 GB | **R2 can bill over this**, see below |
| Static web files | unlimited | never counts |

Every action in the app is one API call (one Worker request and one object request), so about 100,000 actions a day is
the ceiling. A cafe uses a small fraction of that. The Worker counts the day's calls itself (see `/api/_usage` below).
Limits are Cloudflare's and change; check the Workers pricing page before relying on these numbers.

R2 is the one place a card could be charged. This app writes one small file a day and keeps 30, a few hundred KB in all,
so you will not come near 10 GB. Do not store other large files in that bucket.

## E-mail when a limit is reached

Cloudflare's free plan has **no built-in e-mail for "daily free limit reached"**. What this system does instead:

* It counts each day's requests and logs a warning at 80% and at 100% of `DAILY_LIMIT` (default 100,000).
* It can **e-mail** you those warnings, but Cloudflare only lets a Worker send mail from an address on a domain you
  have added to your Cloudflare account (a domain costs about ₹800–1,000 a year; this is the one thing that is not free).
  Without a domain the warnings are only in the Worker's logs (dashboard, *Workers > cipl-outlet > Logs*).

If you do add a domain, turn e-mail on like this (your e-mail address goes in a secret, never in the code):
1. Add the domain to Cloudflare, enable *Email Routing*, and verify your own e-mail address as a destination.
2. In `apps/worker/wrangler.jsonc` remove the `//` in front of the `send_email` line.
3. ```powershell
   npx wrangler secret put ALERT_EMAIL     # the address that should receive the warnings
   npx wrangler secret put ALERT_FROM      # an address on your domain, e.g. alerts@yourdomain
   npm run deploy
   ```
Check any time (needs the setup token):
```powershell
curl.exe -H "x-setup-token: <your token>" https://cipl-outlet.<something>.workers.dev/api/_usage
```

## Backups

* **Daily full copy to R2** at 03:00 IST, newest 30 kept. Run one now:
  `curl.exe -H "x-setup-token: <token>" https://<your-address>/api/_backup`
* It is a gzipped text file, one line per database row (`{"t": "<table>", "r": {...}}`), so it can be read and, if ever
  needed, loaded back into a new database. Download from the R2 page of the dashboard and keep a copy on your own PC
  now and then: a backup only in the same account is not a full safety net.
* Cloudflare also keeps point-in-time history of Durable Object SQLite for about 30 days.

## What changed from the shop-PC version

* Passwords are stored with PBKDF2-SHA256 (100,000 rounds) instead of argon2, because argon2 is a native program that
  cannot run in a Worker. Use long passwords. The free plan allows about 10 ms of CPU per request; if signing in ever
  fails with a CPU error, lower `ITERATIONS` in `apps/worker/src/password-lite.ts`.
* The Node API (`apps/api`) is untouched and still works for the shop-PC and tests.
* Delivery-partner secrets (`DELIVERY_SECRET_<CODE>`) are set the same way as the setup token: `wrangler secret put`.

## What was tested, and what was not

Tested locally in the Cloudflare simulator (`wrangler dev`): all 25 migrations; creating the three owners; sign-in,
wrong-password refusal, CSRF refusal; dashboard, POS catalogue, audit-chain check; the web app and its routes; the
on-demand backup into R2; the usage counter.
**Not tested:** the real Cloudflare network and limits (the simulator does not enforce CPU time or request limits),
the daily cron timer, e-mail sending, and sign-in CPU time on the free plan. Check these after the first deploy.
