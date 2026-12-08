# Component Guidelines

Implemented as React components in `apps/web/src/components` (StatusChip, KpiCard, SalesChart, Panels, Sidebar). Colours come only from `design-system/tokens.css`, imported once in `apps/web/src/main.tsx`.

- **Button:** primary = lemon fill/charcoal text (one per view); secondary = lavender outline/fill; destructive = error red with icon+label; radius 8 px (no pill excess).
- **KPI card:** label (muted), figure (KPI scale, lemon accent bar for today's sales), delta with arrow+text.
- **Status chip:** icon + text + colour — Paid ✓ green · Pending ⏳ amber · Cancelled ✕ grey/red · Refunded ↩ lavender · Variance ⚠ red. Never colour-only.
- **Inventory row:** quantity (lemon emphasis), batch/expiry chip (lavender), shortage = red with "LOW" label, reconciled = green with "RECONCILED".
- **POS:** product tiles ≥ 88×72 px, large qty stepper, sticky order panel, full-width lemon "Charge ₹…" button, offline/pending-sync banner.
- **AI panel:** lavender header + icon, three clearly separated blocks: *Finding* · *Why (source transactions, linked)* · *Suggested action*. States it cannot approve/modify anything.
- **Charts:** lemon = primary series, lavender = comparison, neutrals = supporting; direct labels + pattern/shape differences, readable in both themes; no more than 3 hues.
- **Tables:** sticky header, zebra off, row actions behind menu, audit link on every transaction row.
- **Approvals:** show requester, amount, reason, and who may approve; self-approval button absent (and rejected server-side).
