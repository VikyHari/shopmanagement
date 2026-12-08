# Business Requirements & Source Extraction

SRC-A = *CIPL Food Outlet Business Proposal and 100-Day Plan*. SRC-B = *CIPL 100-Day Business Operating Plan*. MP = the owner's master prompt.
Rupee amounts use the Indian digit grouping used in the sources. All figures are **planning estimates**, not confirmed facts.

## 1. Extracted facts
| ID | Fact | Source | Confidence |
|---|---|---|---|
| F-01 | 3 partners × ₹1,50,000 = ₹4,50,000 | A, B, MP | Confirmed (all agree) |
| F-02 | Setup ceiling ₹3,00,000; reserve ₹1,50,000 (reserve split: salary/opex ₹55k, restock ₹35k, elec/LPG/rent ₹25k, repair ₹20k, unexpected ₹15k) | A, MP | Plan (SRC-A) |
| F-03 | Setup budget by 18 line items summing to ₹3,00,000 (verified arithmetic) | A | Estimate; needs quotes |
| F-04 | 14 menu items + 4 combos with suggested prices | A | Suggested |
| F-05 | Food-cost target 35–40% (snacks/sandwiches), 30–35% (shakes) incl. packaging, oil, wastage | A | Target |
| F-06 | 400+ sq ft inside CIPL turf; turf owners are separate legal parties | A, B | Confirmed |
| F-07 | Rent ≈ ₹5,000/mo; separate electricity meter | B, MP; A (table) | Assumption; no written agreement |
| F-08 | 1 employee (₹15,000/mo assumed) + 1 full-time managing partner | A, B | Salary undecided |
| F-09 | Managing partner unpaid for first 100 days (A); B says *undecided*, ₹10,000/mo option | A vs B | **Conflict** |
| F-10 | Monthly opex ₹39,000 → planning ₹42,000 (A). Column order extracted as: salary 15k, rent 5k, electricity 10k, LPG 3k, water/cleaning 2k, internet 1k, repairs 3k. Row alignment in the PDF was ambiguous | A | **Verify** |
| F-11 | Break-even ≈ ₹76,364/mo (₹2,550/day) at 55% margin (A) vs ₹1,08,000/mo (₹3,600/day) at 25% (B) | A vs B | **Conflict** |
| F-12 | Payments: counter, QR/UPI, pre-orders for teams/gaming groups | A | Confirmed |
| F-13 | Governance: separate business bank + UPI QR; no personal withdrawals; every purchase billed; daily cash+UPI reconciliation; weekly cash/stock report | A, B | Confirmed policy |
| F-14 | Approval rules: new supplier ≥2 partners; equipment > ₹5,000 all 3; reserve/borrowing/compensation/profit distribution/major change all 3 | B | Plan; adopt as defaults |
| F-15 | Partner roles: Managing / Finance / Procurement(Purchase) | A, B | Names not provided |
| F-16 | Daily cycle: opening checks → prep → orders → cook → serve → closing (cash count, UPI reconcile, wastage, closing stock) | A | Confirmed |
| F-17 | Food-safety: veg/non-veg segregation, fridge/freezer temps, oil tracking, FIFO, discard expired | A | Confirmed (system supports logging) |
| F-18 | Compliance: FSSAI via FoSCoS, local permits, GST applicability TBC | A, B | Pending |
| F-19 | Day gates at 30/45/60/75/100 | B (A has own calendar) | Defaults |
| F-20 | Wholesale dealer exists; rates, MOQ, returns unknown | B | Missing |

## 2. Business objectives for the software
1. Zero unrecorded transactions (MP §5): no money/product/ingredient/asset moves without a traceable, referenced record.
2. Same numbers for all partners (single source of truth).
3. Day-100 decision support: actual margin, break-even, stock loss, cash variance, capital position, partner/approval log (SRC-B §13 dashboard).
4. Low running cost, simple enough for one employee on a phone/tablet.

## 3. Missing information
See `OPEN_QUESTIONS.md`. Most important: which business model, partner names, actual recipes/quantities, supplier rates, GST status, UPI provider, hardware, hosting budget, operating hours, approval thresholds.

## 4. Assumptions (proposed defaults, need approval)
Recorded as A-xx in `OPEN_QUESTIONS.md` and ratified in `DECISION_LOG.md`.
