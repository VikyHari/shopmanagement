# Project Roadmap

No calendar dates are promised; durations depend on owner answers. Order follows MP §24.

| Phase | Scope | Exit gate | State |
|---|---|---|---|
| 1 Discovery | Inspect files, baseline docs, conflicts | Owner reviews docs, answers Q-01..Q-06 | **Done (pending owner review)** |
| 2 Architecture & design | Approve stack (D-003), schema v1, workflows, **dashboard prototype** (D-011) | Owner approves stack + visual direction | In progress (prototype built) |
| 3 Foundation | Repo scaffold, migrations, auth/RBAC, approvals, audit chain, idempotency, CI | Immutability + permission tests green | Not started |
| 4 Core ops | Product/recipe, suppliers, purchase+GRN, inventory ledger, POS, free-issue docs | Scenarios in MP §23 (sales, complimentary, purchase, stock) pass | Not started |
| 5 Financial controls | Cash register/close, expenses, payments, UPI recon, partner capital, reserve | Cash test scenario passes | Not started |
| 6 Intelligence | Dashboard, 18 reports, alerts, AI Q&A | Dashboards agree with ledgers | Not started |
| 7 Test & security | Functional, security, performance, backup/restore, offline | All P0 evidence in TEST_RESULTS | Not started |
| 8 Deployment | VPS, HTTPS, backups, accounts, training | Restore drill passed | Not started |
| 9 Live pilot | Run beside manual process, daily reconcile | 2 clean weeks | Not started |
| 10 Handover | Code, docs, manuals, evidence | MP §25 criteria all demonstrated | Not started |

Critical path: owner answers (Q-01, Q-02, Q-04, Q-12) → stack approval → foundation → POS+inventory.
