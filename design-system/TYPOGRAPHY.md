# Typography

- Family: **Poppins** everywhere (owner decision), self-hosted via `@fontsource/poppins` (weights 400/500/600/700, no CDN, works offline). Fallback: `Segoe UI`, `system-ui`. Poppins has no tabular-figure feature, so right-align money/quantity columns and keep `font-variant-numeric: tabular-nums` as a harmless hint.
- Poppins runs wide: allow ~10% more width in tables and POS tiles; check long item names wrap rather than clip. Poppins covers Latin and Devanagari (so the ₹ sign and Hindi both render in Poppins); Tamil/Telugu labels (if added later, Q-14) would fall back to a system font.
- Scale (rem): 0.75 caption · 0.875 body-sm · 1 body · 1.125 lead · 1.5 h3 · 2 h2 · 2.75 KPI figure.
- Weights: 400 body, 600 labels, 700 KPI/headings.
- Money format: `₹1,23,456.00` (Indian grouping, `en-IN`), right-aligned in tables. Quantities show unit (`2.5 kg`).
- Minimum body 14 px on mobile; POS item labels ≥ 16 px; touch targets ≥ 44 px.
