# Decision Log

Status: **Proposed** (needs owner approval) · **Accepted** · **Superseded**. Only the Owner/Partners can move money/policy/security decisions to Accepted.

| ID | Date | Decision | Rationale | Status | Approver |
|---|---|---|---|---|---|
| D-001 | 2026-12-08 | **Hybrid business: prepared food (SRC-A) AND packaged goods (SRC-B) sold together.** Both are in scope from v1: recipe items (ingredient deduction) and direct-sale items (batch/expiry, MRP, FIFO/FEFO). Budget, fixed-cost and break-even figures from the two PDFs are not additive and stay unconfirmed. | Owner instruction in chat | **Accepted** | Owner |
| D-002 | 2026-12-08 | Source documents live in Downloads; copy them into `docs/sources/` once owner confirms | Folder was empty | Proposed | Pending |
| D-003 | 2026-12-08 | Stack: Node 20/TypeScript/Fastify/SQLite(WAL)/React PWA on one VPS + Litestream | Cost, integrity, simplicity | **Accepted** (owner, in chat) | Owner |
| D-004 | 2026-12-08 | Append-only ledgers + trigger-enforced immutability + hash-chained audit | Zero-unrecorded-transactions principle | Accepted (design principle from MP) | Owner (MP §5) |
| D-005 | 2026-12-08 | Money in paise integers; quantities in milli-base-units | Avoid float errors | Accepted (technical) | AI Architect |
| D-006 | 2026-12-08 | Adopt SRC-B §9 approval matrix as default; numeric limits per Q-12 | Governance already in docs | Proposed | Pending |
| D-007 | 2026-12-08 | Dark default theme; brand tokens fixed by owner; derived neutrals (e.g., card surface, lavender ink for light mode) are proposed additions | MP §27 | Brand Accepted / derived tokens Proposed | Owner |
| D-008 | 2026-12-08 | Recipe quantities are not invented; recipe module ships empty until Q-04 answered | No silent invention rule | Accepted | AI PM |
| D-009 | 2026-12-08 | AI features: deterministic alerts first; LLM Q&A optional/paid, read-only over views | Cost & safety | Proposed | Pending |
| D-010 | 2026-12-08 | No git remote pushes and no commits to a remote until owner confirms Q-18 | Outward-facing action | Accepted | AI PM |
| D-011 | 2026-12-08 | Dashboard prototype must be approved before building other UI | MP §27 | Accepted: owner approved the dashboard design in chat ("dashboard design is ok continue as well as UI design"), so other screens may now be built | Owner |
| D-012 | 2026-12-08 | Only three logins: the three owners, one personal login each, no shared or role-only accounts. Owners hold every operating permission; every action is tied to the person and reported per person. Approvals, shift verification and cash close still need a different owner than the one who did the work | Owner (chat) | Accepted | Owner |
| D-013 | 2026-12-08 | No shifts: one cash register per business day (04:00 IST cut-off). The day is started once with opening cash and closed once with the counted cash; no shift timings are shown. A closed day cannot be reopened; an unclosed earlier day blocks new cash sales, expenses and cash movements until it is counted and closed. Counting by one owner and verification by another still applies | Owner (chat) | Accepted | Owner |
| D-014 | 2026-12-08 | Suppliers are paid by cash or GPay only, and every payment is recorded in the system. Cash comes out of the day's cash drawer (expected cash falls); GPay needs the transaction reference. Payments cannot exceed what is owed (delivered or invoiced, less earlier payments). Payments above Rs 1,000 need another owner's approval (placeholder, Q-12). Payments are append-only | Owner (chat) | Accepted | Owner |
