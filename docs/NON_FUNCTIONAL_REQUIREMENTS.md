# Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | Integrity | Money stored as integer paise; quantities as integer in smallest unit (g, ml, pcs ×1000 scale) or fixed-decimal; no floating point in ledgers |
| NFR-02 | Integrity | Multi-table business actions run in a single DB transaction; ledger tables are INSERT-only (triggers reject UPDATE/DELETE) |
| NFR-03 | Security | Argon2id/bcrypt, HTTPS only, secure httpOnly cookies, CSRF protection, rate-limited login, input validation, parameterised SQL, secrets via environment, never committed |
| NFR-04 | Security | Least-privilege RBAC checked server-side on every endpoint; UI hiding is not security |
| NFR-05 | Auditability | Audit log is append-only and hash-chained; admin cannot edit it through the app |
| NFR-06 | Reliability | Target 99%+ availability during turf hours; POS must keep selling offline |
| NFR-07 | Recovery | RPO ≤ 15 min, RTO ≤ 4 h; monthly documented restore test |
| NFR-08 | Performance | POS action ≤ 300 ms p95 on LAN/4G; dashboard ≤ 2 s; designed for < 1,000 orders/day |
| NFR-09 | Usability | Ordering in ≤ 3 taps/item; ≥ 44 px touch targets; works on phone, tablet, desktop; English first, Hindi/Tamil/Telugu labels P2 (language TBC) |
| NFR-10 | Accessibility | WCAG AA contrast, text+icon labels for status, keyboard operable |
| NFR-11 | Cost | Target hosting ≤ ₹1,000/mo; avoid per-seat subscriptions |
| NFR-12 | Maintainability | TypeScript, migrations in version control, ≥ 80% coverage on ledger/finance logic, CI on every commit |
| NFR-13 | Portability | Standard SQL; clear upgrade path SQLite → PostgreSQL |
| NFR-14 | Privacy | Minimal personal data (employee/supplier contacts); access logged; data exportable and deletable-by-policy except financial records |
| NFR-15 | Time | All timestamps stored UTC, shown IST; business day cut-off configurable (turf may run past midnight) |
| NFR-16 | Observability | Structured logs, error alerts to owner, health endpoint, backup success/failure alert |
| NFR-17 | Legal | Retain financial records per applicable Indian requirements (confirm period with accountant) |
