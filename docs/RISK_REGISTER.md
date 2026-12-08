# Risk Register

L/I = Likelihood/Impact (H/M/L).

| ID | Risk | L | I | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|
| R-01 | Conflicting source documents lead to building the wrong system | H | H | Owner decision Q-01; dual-capable design | Owner | Open |
| R-02 | Staff bypass POS (cash taken, no bill) — software can't see unbilled sales | H | H | Ingredient-consumption vs sales reconciliation, CCTV, daily counts, expected-vs-actual yield alerts, customer receipt habit | Mgmt Partner | Open |
| R-03 | Wastage/variance used to hide theft | M | H | Reasons + approval + repeat alerts + wastage % thresholds | Auditor | Open |
| R-04 | Recipes unavailable or inaccurate → wrong deduction | H | H | Weighed portions, recipe versions, theoretical vs actual report | Purchase/Mgmt | Open |
| R-05 | Offline outage loses or duplicates sales | M | H | PWA queue, idempotency, pending-sync UI, paper fallback | Architect | Open |
| R-06 | Data loss | L | H | Litestream + nightly snapshot + restore drill | Admin | Open |
| R-07 | Single SQLite writer / VPS failure | L | M | Backup, documented rebuild, PostgreSQL path | Architect | Open |
| R-08 | UPI fraud via fake screenshots | M | M | Provider callback/settlement match; never trust screenshots | Finance | Open |
| R-09 | Account sharing / weak passwords / collusion between approvers | M | H | Individual logins, 2FA, approver≠requester, audit review | Admin | Open |
| R-10 | Tax/FSSAI/GST non-compliance | M | H | Professional advice (Q-06); configurable tax | Partners | Open |
| R-11 | Premises/LPG/electric permissions missing | M | H | Written approvals before spend (SRC-A) | Partners | Open |
| R-12 | Scope too large for a ₹4.5L business | H | M | Phased delivery, P0 first, no over-engineering | PM | Open |
| R-13 | Low footfall → business not viable regardless of software | M | H | 100-day gates; honest metrics | Partners | Open |
| R-14 | Hosting/AI recurring cost creep | M | L | Budget cap Q-09 | PM | Open |
| R-15 | Source docs hold personal files nearby (Downloads) | L | M | Only the two CIPL PDFs were opened | PM | Mitigated |
