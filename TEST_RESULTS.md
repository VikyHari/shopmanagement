# Test Results

## 2026-12-08 — Foundation (apps/api) — `npm test -w @cipl/api`
Vitest v4.1.12, Node 20.19.3, SQLite 3.53.2 (in-memory, real migrations and triggers). Typecheck (`tsc --noEmit`) clean.
**Result: 2 files, 27 tests, 27 passed.**

| Plan ID | Scenario | Result | Where |
|---|---|---|---|
| TC-SEC-02 | UPDATE/DELETE rejected on audit_log, login_attempt, approval_request, approval_decision, idempotency_key; users undeletable | Pass | test/db.test.ts |
| TC-SEC-03 | Self-approval rejected by service (403) and by DB trigger when service is bypassed | Pass | db.test.ts, api.test.ts |
| TC-SEC-04 | Cashier gets 403 on partner reports, audit log, user management; auditor is read-only | Pass | api.test.ts |
| TC-AUD-01 | Hash chain verifies when clean; detects altered row and removed row | Pass | db.test.ts |
| — | Lockout after 5 failures (even with right password), session expiry, logout, deactivation revokes sessions | Pass | api.test.ts |
| — | Multi-approver ("all 3 partners") rule; same approver cannot decide twice; one rejection is final | Pass | api.test.ts |
| — | Idempotent replay returns same response, one row; changed payload → 422; missing key → 400; failure doesn't burn key | Pass | api.test.ts |

**Not yet covered (honest gaps):** TC-SEC-01 (cashier changing selling price) needs the product module; restore/backup, offline sync, UI and performance tests are later phases. Tests do not yet run in CI (workflow file added, never executed because nothing is pushed).
## 2026-12-08 — Web (apps/web) — `npm test -w @cipl/web`
Vitest + Testing Library (jsdom). Typecheck and `vite build` clean. **1 file, 5 tests, 5 passed**: sample-data banner always shown; dark default, toggle to light and back, choice remembered; every status chip carries text (not colour alone); KPI shown in Indian rupee format; `rupees()` grouping.
Visual check in the browser pane (dev server, both themes): renders as designed, no console errors. Not yet checked: real phone, contrast measurements, Playwright flows.

## 2026-12-08 — Phase 4a: catalog, purchasing, inventory (apps/api)
`npm test -w @cipl/api`: **3 files, 53 tests, 53 passed** (27 foundation + 26 in `test/ops.test.ts`). Typecheck clean.

| Plan ID | Scenario | Result |
|---|---|---|
| TC-PUR-01 | PO creation leaves stock and ledger untouched; GRN on unapproved PO refused; creator cannot approve own PO | Pass |
| TC-PUR-02 | Partial deliveries add only accepted qty (6 kg received, 0.5 kg rejected = 5.5 kg); remaining 4.5 kg later; over-receipt refused; ledger row cites the grn_line | Pass |
| TC-PUR-03 | Duplicate invoice rejected (case/space-insensitive); duplicate delivery ref rejected with no partial rows; price difference reported | Pass |
| TC-SEC-01 | Cashier cannot create products or set prices (HTTP 403); later price change needs approved, matching, single-use approval; history keeps old price; above-MRP blocked | Pass |
| TC-STK (partial) | FEFO across batches with exact cost; insufficient stock changes nothing; expired batch never issued; negative stock, missing reference, wrong direction, broken balance chain, UPDATE/DELETE all rejected by the database | Pass |
| — | Recipe versions immutable; cost roll-up (₹15.00 ingredients + 5% wastage = ₹15.75, margin ₹123.25 on ₹139); missing ingredient cost reported, not guessed | Pass |
| — | Low-stock/expiring/expired alerts with source batch; replayed GRN request creates one receipt; cashier cannot see stock; auditor read-only | Pass |

**Web update:** 7 tests pass, including a test that clicks every sidebar link and checks the page and current-page marker; verified in the browser pane.

**Update (Phase 4b):** `control.test.ts` adds 19 tests (TC-FRE-01/02, TC-STK-01, write-offs, daily report, stale count, surplus batch). Full API suite: 72/72 passing, `tsc` clean. Not run in CI yet.

**Update (POS):** `pos.test.ts` adds 12 tests (atomic sale, recipe deduction, rollback on missing stock, discount and cancel approvals, immutability, API replay). Full API suite: 84/84 passing, `tsc` clean.

**Update (T-015):** `cash.test.ts` adds 10 tests (shifts, drawer maths, frozen close, verification by another person, expenses and approvals, UPI reconciliation). Full API suite: 94/94, `tsc` clean.

**Update (screens):** API 97/97 (`views.test.ts` adds POS catalog, approval inbox, dashboard). Web 11/11 (sign-in gate, role-based menu, nav, theme, live dashboard, POS bill building and exact-paise sale with idempotency key, stock limit, discount gate). Manually checked in the browser against a demo database: sign-in, a cash sale through POS, partner dashboard in dark mode, Inventory and Finance pages. Not checked: Approvals/Audit screens by eye, mobile layout, keyboard-only use.

**Update (Purchasing and Reports):** API 101/101 (`reports.test.ts`: PO lists, item sales, purchase register, stock valuation, permissions). Web 15/15 (PO creation sends exact paise and base-unit quantities, approve button only for approvers, report display, CSV format). Purchasing and Reports pages loaded in the browser against the demo database; receiving goods and invoice entry were not clicked through by eye.

**Update (three owners):** API 105/105 (`owners.test.ts`: owner can run the outlet alone, self-approval and self-verification still blocked between owners, activity report attributes each action to the right person, permissions on the report). Web 15/15, build clean.

**Update (backup):** API 108/108. `backup.test.ts`: live backup verifies, corrupt file refused, good restore keeps old db aside. Manual drill on the demo db: backup verified (22 audit entries), tampered copy detected at entry 1 and restore refused.

**Update (owners' money):** API 126/126, web 22/22.

**Update (menu, counted items, GST):** API 121/121, web 21/21, build clean.

**Update (supplier payments):** API 116/116, web 17/17.

**Update (exports):** web 16/16 (export header and Excel escaping tested). API 112/112.

**Update (one register per day):** API 112/112, web 15/15.

**Update (reports):** API 111/111 (expense and wastage reports added), web 15/15. Stock ledger and discounts/cancellations reports tested for content and permissions.

**Not yet covered:** (TC-SAL), cash tests, concurrency under load, UI. Costs in tests are invented fixtures, not real supplier rates.
## 2026-12-08 Analysis page and storage types
API 130 tests passed (14 files); web 23 tests passed; tsc clean; vite build OK.

**Update (2027-01-01, launch menu):** API 233/233 and web 88/88 tests pass. All 25 costing rows agree with an independent recalculation from pack prices (largest difference under 1 paisa).
