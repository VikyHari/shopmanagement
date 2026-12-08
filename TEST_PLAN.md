# Test Plan (v0.1 — scenarios from the master prompt; implemented per phase)

Layers: unit (ledger math, approvals) · service/integration (SQLite in-memory, real triggers) · API (RBAC, idempotency) · UI (Playwright/manual) · security · backup/restore · offline.

| ID | Scenario | Expected | Reqs | Phase |
|---|---|---|---|---|
| TC-SAL-01 | Sell 1 chicken sandwich | Bill, payment, exact recipe deduction (FEFO), report row, audit entry | FR-POS-02/05, FR-PRD-05 | 4 |
| TC-SAL-02 | Replay same order request (idempotency) | One bill only | FR-AUD-04 | 4 |
| TC-SAL-03 | Sale w/o payment | Rejected | FR-POS-09 | 4 |
| TC-FRE-01 | Cashier issues free item | Rejected; no stock change | FR-FRE-02 | 4 |
| TC-FRE-02 | Partner approves complimentary issue | Stock −, shows in complimentary report; approver≠requester | FR-FRE-01/04 | 4 |
| TC-PUR-01 | PO created | Stock unchanged | FR-PUR-02 | 4 |
| TC-PUR-02 | Partial GRN | Stock + only received qty | FR-PUR-03 | 4 |
| TC-PUR-03 | Duplicate invoice | Rejected | FR-PUR-04 | 4 |
| TC-CSH-01 | Open cash, cash sale, expense, close, count differs | Expected cash correct; variance flagged + notified | FR-CSH-01/02 | 5 |
| TC-STK-01 | Count 9.5 vs system 10 kg | Variance 0.5 kg; adjustment needs approval; history intact | FR-INV-06 | 4 |
| TC-SEC-01 | Cashier changes selling price | 403 + audit | FR-PRD-03 | 3/4 (PASS 2026-12-08) |
| TC-SEC-02 | UPDATE/DELETE on ledger table (SQL & API) | Aborted by trigger | FR-AUD-03 | 3 |
| TC-SEC-03 | Self-approval | Rejected | FR-AUTH-06 | 3 |
| TC-SEC-04 | Cashier opens partner reports | 403 | FR-AUTH-02 | 3 |
| TC-AUD-01 | Tamper with audit row | Hash-chain verification fails | FR-AUD-02 | 3 |
| TC-REL-01 | Restore backup to clean host | Data & chain verify | FR-REL-01 | 7/8 |
| TC-OFF-01 | Offline sales then sync twice | No duplicates; bill numbers unique | FR-POS-11 | 4/7 |
| TC-DSH-01 | Dashboard totals = report totals = ledger sums | Equal | FR-DSH-01 | 6 |
