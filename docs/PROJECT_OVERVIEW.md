# Project Overview — CIPL Food Outlet Management System

**Status:** Phase 1 (Discovery) complete · baseline for owner review · 2026-12-08

## Goal
A business operating system (not just a billing app) in which every rupee, product, ingredient, purchase, sale, expense and stock movement is traceable, and partners can open a dashboard at any time to see what came in, went out, was sold, consumed, wasted, received, spent and what remains.

## Business (from SRC-A, the primary source)
- Small prepared-food outlet inside the CIPL football/cricket turf, serving players, spectators and PS5 customers.
- Menu: 14 launch items (fried snacks, milkshakes/cold coffee, sandwiches) + 4 combos. Prices are *suggested*, not confirmed.
- Capital ₹4,50,000 (3 × ₹1,50,000) → setup ceiling ₹3,00,000 + protected reserve ₹1,50,000.
- Staff: 1 full-time managing partner (no salary for first 100 days) + 1 employee (planning ₹15,000/mo).
- 100-day controlled trial with weekly review and a Day-100 continue/exit decision.
- Planning break-even (assumption): ₹42,000/mo ÷ 55% ≈ ₹76,364/mo ≈ ₹2,550/day.

## Critical discovery
The second document (SRC-B) describes a **different business**: sealed packaged snacks and beverages, ₹75,000 pilot, ₹3.75L protected, ₹27,000 fixed cost, break-even ₹3,600/day, "avoid a full kitchen". The system design must not depend on which is chosen: it is designed to support **both** (direct-sale items with batch/expiry *and* recipe-based items). **Owner decision (2026-12-08, D-001): the outlet sells both prepared food and packaged goods.** Every product carries a `product_line` (prepared | packaged) so margin, stock, wastage and expiry can be reported per line and combined. Prepared items deduct recipe ingredients; packaged items deduct their own batch stock (FEFO, MRP check). The budget and break-even figures in the two PDFs cannot simply be added; they stay unconfirmed until Q-19 is answered.

## System summary
15 modules (auth, product/recipe, purchasing, inventory, POS, free-issue control, cash/finance, production/wastage, suppliers, expenses/assets, AI BI, partner dashboard, reporting, audit trail, reliability/backup) built on append-only ledgers. See `FUNCTIONAL_REQUIREMENTS.md`.

## Honest limits
Software cannot *guarantee* zero theft. It makes every movement require a reference, makes silent deletion impossible, and makes exceptions visible. Controls reduce loss; people still need to follow the process (e.g., staff must actually ring up sales).

## Document map
`BUSINESS_REQUIREMENTS` · `AS_IS_` / `TO_BE_BUSINESS_PROCESS` · `FUNCTIONAL_` / `NON_FUNCTIONAL_REQUIREMENTS` · `USER_ROLES_AND_PERMISSIONS` · `DATABASE_DESIGN` · `SYSTEM_ARCHITECTURE` · `PROJECT_ROADMAP` · `RISK_REGISTER` · `OPEN_QUESTIONS` · `DECISION_LOG` · `FILE_INVENTORY`. Tracking files are in the repo root; design system in `design-system/`.
