# System Architecture (proposed — requires approval, D-003)

## Context
Greenfield; 3 partners + 1 employee; phone/tablet/desktop; low cost; data integrity first; patchy venue connectivity possible.

## Options compared
| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **A. Node 20 + TypeScript + Fastify + SQLite (WAL) + React PWA, on one small VPS, Litestream backup** | Cheapest (~₹500–900/mo), single file DB with strong ACID, triggers for immutability, simple ops, offline-capable PWA, tools already installed (Node 20) | Single-writer; scale ceiling (fine for this outlet); need care for backups | **Recommended** |
| B. Same app + managed PostgreSQL | Stronger concurrency, managed backups | Higher cost/complexity; not needed at < 1k orders/day | Upgrade path |
| C. Off-the-shelf POS (Petpooja, etc.) | Fast to start | Subscription, cannot enforce this control model/recipes/audit, data lock-in | Rejected for this scope |
| D. Local-only app on shop PC | No hosting, works offline | Partners can't view remotely, single point of failure | Rejected; keep as DR fallback |
| E. Spreadsheet-based | Zero build | Editable history; fails the core principle | Rejected |

## Chosen design
```
 Phone/Tablet/PC (PWA)  ──HTTPS──►  Fastify API (TypeScript, Zod validation)
   IndexedDB offline queue            ├─ Auth/RBAC/Approvals
   (idempotent order sync)            ├─ Domain services (sales, stock, purchase, cash)
                                      ├─ Report/PDF/Excel/CSV
                                      ├─ Alert & AI service (rules + LLM Q&A over views)
                                      └─ SQLite (WAL) ── Litestream ─► off-site object storage
```
- **Layering:** routes → services (own the DB transaction) → repositories → SQLite. Business rules live only in services + DB constraints.
- **Ledger-first:** state = sum of immutable entries; derived views feed dashboards/reports so every partner sees identical numbers.
- **Idempotency:** client UUID per order/GRN/payment; server stores request hash → returns the same response on replay.
- **Offline POS:** service worker + IndexedDB queue; device-assigned bill-number blocks (`bill_number_block`) avoid number collisions; stock is deducted on sync; conflicts (e.g., stock-out) surface as exceptions, never silent edits.
- **AI layer:** the LLM receives only query results from approved SQL views via a fixed tool set (read-only), must cite transaction IDs, and cannot call write endpoints. Alerts are deterministic rules first; LLM only explains. Model access is an optional paid API (cost to approve, D-009).
- **Security:** HTTPS, argon2id, httpOnly+SameSite cookies, CSRF, rate limiting, helmet headers, secrets in env/secret manager, role checks per route, TOTP.
- **Backup:** Litestream continuous replication + nightly encrypted snapshot + monthly restore drill.
- **Testing:** Vitest (unit/service), Supertest (API), Playwright (UI) — Playwright MCP was unavailable this session; fall back to browser pane/manual.
- **CI/Repo:** Git, conventional commits, branch per module, migrations reviewed.

## Repo layout (planned)
`apps/api` (built) · `apps/web` (React + Vite + TS; dashboard prototype built) · `packages/shared` (later) · `migrations/` · `docs/` · `design-system/` · `tools/` · `tests/`

## Integrations (all optional/phase-gated)
UPI provider/settlement import (Razorpay/PhonePe/bank CSV — TBC), WhatsApp/email for daily report (TBC), Gmail/Drive not used.
