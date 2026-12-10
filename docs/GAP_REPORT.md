# Gap report: cafe operating system (2026-12-10)

Method: read the source, migrations and tests, not only the trackers. `PROJECT_STATUS.md` and `TASK_TRACKER.md` were last written on 2026-12-08 and are stale; the code is ahead of them. Evidence = a passing test in `apps/api/test` or `apps/web/test` (API 159, web 28 at this report).

## 1. Working and evidenced
| Area | Where | Evidence |
|---|---|---|
| Personal logins, role permissions, CSRF header, session end on logout, hash-chained audit log, approvals with requester != approver | `auth.ts`, `permissions.ts`, `approvals.ts`, `audit.ts` | `api.test`, `control.test`, `db.test` |
| Purchase order, approval, goods receipt (batch, expiry, rejected qty, expired-on-arrival refused), supplier invoice, supplier payment (cash/GPay), supplier outstanding | `purchasing.ts`, `supplierpay.ts` | `ops.test`, `supplierpay.test` |
| Recipe versions, recipe cost, menu and price editor with approval, GST on the bill, counted items, packet inward | `catalog.ts`, `billing.ts` | `menu.test` |
| POS: server prices, payments must equal total, discount needs a single-use approval, atomic sale+stock+audit, idempotency key, POS sign-in per person, bill print/reprint recorded | `sales.ts`, `possession.ts`, `idempotency.ts` | `pos.test`, `possession.test`, `billprint.test` |
| FEFO issue (earliest expiry first, expired excluded), outward documents (wastage, damage, free issue, supplier return), stock counts with variance approval | `inventory.ts`, `outward.ts`, `stockcount.ts` | `ops.test`, `control.test` |
| Cash register per business day, expenses, UPI settlement matching, owners' money ledger, backups (verified) | `cash.ts`, `upi.ts`, `partnercapital.ts`, `autobackup.ts` | `cash.test`, `partnercapital.test`, `autobackup.test` |
| Reports, Analysis (data checks), Business advisor (pricing, scorecard, stock planning, playbook) | `reports.ts`, `analysis.ts`, `advisor.ts` | `reports.test`, `analysis.test`, `advisor.test` |
| **Food-safety records and a server-side stop-sale gate (new in this change)** | `compliance.ts`, `sales.ts` | `safetygate.test` (6 tests) |

## 2. Partially implemented
- **Cancellation / refund:** `voidSale` cancels a whole bill with approval and an immutable `sale_void` record. CORRECTION: a void does not restore stock (earlier text here said it did). Phase 3 added a disposition record per cancelled line (discard, or inspected return-to-shelf via a counted adjustment). Still missing: partial refunds and money-out records (cash refund in the drawer), which need reporting changes.
- **Receiving checks (phase 2 done 2026-12-10):** arrival temperature and condition pass/fail with automatic hold are built; whether the temperature is mandatory is an owner decision (Q-29).
- **Recipe consumption:** deducts from the recipe version at sale time. No production batches (deferred: needs owner recipes and a prepared-stock model) with expected vs actual yield for prepared items; `yield_qty` and expected wastage exist on the recipe only.
- **Alerts (phase 4 done 2026-12-10):** one alert feed with sources and next actions covers safety, expiring/expired stock, voids, discounts, free issues, adjustments, cash variances, overdue reconciliation, open count differences, backups, failed sign-ins. Not covered: duplicate attempts (not recorded).
- **Packaged goods:** FEFO and expiry are enforced; a price above the MRP needs an approved price change (found on review: this was already built).
- **Reports:** screens exist; CSV export and the 30/45/60/75/100-day reviews were built 2026-12-10 (D-029). PDF export is not built.
- **Shift handover:** cash close and verify exist; no handover note record.

## 3. Missing
- (Offline POS built 2026-12-10, see D-028 and docs/OFFLINE_POS_PROCEDURE.md.)
- Combo/bundle products with component deduction.
- Credit sales workflow (none exists, so every sale needs full payment, which is the safe default).
- Allergen register and cross-contact checks, frying-oil records, food-handler training register, supplier hygiene audits.
- AI assistant (advisory, read-only) and a unified alert feed.
- Reconciliation of UPI by bank file (settlements are entered by hand).
- Separate PDF generator, off-machine backup location, production hosting.

## 4. Blocked on owner decisions or real data
Q-02 owner/partner rules, Q-04 recipes, Q-05 supplier rates, Q-12 limits, Q-24 GST mode and rate, Q-25 profit and reserve rule, Q-26 backup second copy, Q-27 advisor targets and which licences apply, supplier payment approval limit (placeholder Rs 1,000), whether incomplete opening checks should stop sales (`gate_opening`, default off), which checklist items are critical.

## 5. Potential defects and conflicting documentation
- `PROJECT_STATUS.md`, `TASK_TRACKER.md`, `REQUIREMENTS_TRACEABILITY.md` are stale (2026-12-08). Updated in this change for the safety work only.
- The default safe ranges (chiller 5 C, freezer -18 C, hot hold 60 C) and the default critical flags are starting values to be reviewed by the owners or the local food safety authority, not legal advice.
- `voidSale` does not touch stock; the risk was goods never being accounted for. Now tracked per line (phase 3).
- Places: the owners can now name their chillers and freezers (phase 2); until they do, free text is accepted.
- Anyone with sell/count/close permission can record readings; there is no per-role restriction by `responsible_role` yet (the role is shown, not enforced).

## Ranking
1. Food safety: stop-sale gate, failed-check rules (done now); receiving temperature; quarantine/recall; allergen and oil records.
2. Money/stock integrity: refund with disposition; production batches; combos.
3. Security: responsible-role enforcement for safety records; place list.
4. Operational continuity: offline POS; export; backups off-machine.
5. Reporting: unified alert feed; 30/45/60/75/100-day reviews; AI assistant.

## Phases
1. **Safety gate and versioned checklists (done in this change).**
2. Receiving checks (temperature, condition) + quarantine/recall + place list.
3. Refund with inspection disposition; production batches.
4. Unified alert feed and owner dashboard panel.
5. Combos; MRP rule; exports and reviews.
6. Offline POS (needs a hosting decision first).
7. AI assistant (needs an API key and cost approval).
