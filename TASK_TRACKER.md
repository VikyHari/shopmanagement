# Task Tracker

Statuses: Not Started · In Analysis · Ready · In Development · In Review · Testing · Blocked · Completed (needs evidence).

| ID | Task | Role | Status | Evidence / blocker |
|---|---|---|---|---|
| T-001 | Inspect project folder & git | PM | Completed | `docs/FILE_INVENTORY.md` |
| T-002 | Read business documents | BA | Completed | `docs/BUSINESS_REQUIREMENTS.md` |
| T-003 | Baseline docs (13) | Doc Eng | Completed | `docs/*` |
| T-004 | Requirement register + traceability | PM | Completed | `REQUIREMENTS_TRACEABILITY.md` |
| T-005 | Design tokens + design docs | Frontend | Completed | `design-system/*` |
| T-006 | Dashboard prototype (React, `apps/web`) | Frontend | Testing | 5 component tests pass; checked in both themes in browser; awaiting owner visual approval (D-011) |
| T-007 | Owner decisions Q-01, Q-02, Q-04, Q-12, D-003 | PM | Blocked | Owner |
| T-008 | Repo scaffold (npm workspace, TS, Vitest, CI workflow) | Tech Lead | Completed | `apps/api`, `.github/workflows/ci.yml` (CI never run; lint not added) |
| T-009 | Migration 0001: identity, audit_log (hash chain), idempotency, immutability triggers | DB Eng | Completed | `migrations/0001_foundation.sql`; TEST_RESULTS |
| T-010 | Auth, sessions, RBAC, login history, approval engine (approver≠requester) | Backend | Completed | `apps/api/src`; 27 tests. Open: TOTP (FR-AUTH-08), password reset (FR-AUTH-07), approval thresholds config |
| T-011 | Foundation security tests (delete/update blocked, self-approve blocked) | QA | Completed | TEST_RESULTS.md |
| T-012 | Product master, UoM, product_line, price versions, recipes (versioned) | Backend | Completed | `catalog.ts`, migration 0002, ops.test (recipes ship empty: Q-04 still open) |
| T-013 | Stock ledger + GRN/PO + FEFO | Backend | Completed | `inventory.ts`, `purchasing.ts`; 26 tests. Open: supplier payments |
| T-013b | Physical count, variances, outward documents | Backend | Completed | `outward.ts`, `stockcount.ts`, migration 0003; 19 tests in `control.test.ts`. Limits are placeholders pending Q-12 |
| T-014 | POS atomic sale + idempotency + offline queue | Backend/Frontend | In Development | POS screen done (web tests, browser-checked). Backend done: `sales.ts`, migration 0004, 12 tests. Pending: offline queue, shifts (FR-POS-07/08/10/11), tax (Q-06) |
| T-015 | Cash register/close, expenses, UPI recon | Backend | Completed | `cash.ts`, `upi.ts`, migration 0005; 10 tests. Cash sales now need an open shift. Partner capital/loans done (D-018); screens done |
| T-016 | Dashboards, 18 reports, alerts, AI | Full team | In Development | Done: live dashboard, 8 reports with CSV/print, stock alerts. Pending: remaining mandatory reports, PDF/Excel, AI assistant, partner notifications |
| T-017 | Backup/restore drill, deployment guide | Admin | In Progress | `backup.ts` (backup/verify/restore) done and drilled on the demo db incl. tamper detection; 3 tests. Automatic 6-hourly verified backups with optional second copy done (D-021). Pending: owners choose the off-machine location, production host decision |
