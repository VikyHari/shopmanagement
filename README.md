# CIPL Food Outlet Management System

Business operating system for the CIPL outlet (prepared food + packaged goods). Start with `docs/PROJECT_OVERVIEW.md`; status in `PROJECT_STATUS.md`.

## Develop
```powershell
npm install
npm run typecheck -w @cipl/api
npm test -w @cipl/api
```

## Run the web app (React dashboard prototype, sample data)
```powershell
npm run dev -w @cipl/web     # http://localhost:5173 (proxies /api to the API on :3000)
```

## Run the API locally
```powershell
# one-time: create the first owner (password comes from the environment, not the command line)
$env:CIPL_USERNAME="owner"; $env:CIPL_FULLNAME="Your Name"; $env:CIPL_PASSWORD="<choose a strong password>"
npm exec -w @cipl/api -- tsx src/create-owner.ts
npm run dev -w @cipl/api     # http://127.0.0.1:3000
```
The SQLite file is created at `apps/api/data/cipl.db` (git-ignored). Migrations in `migrations/` apply automatically on start.
All state-changing requests need the `X-Requested-With: cipl` header; financial/approval POSTs also need an `Idempotency-Key`.
