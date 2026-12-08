# Theme Rules

1. Dark is default; toggle in header; preference stored per user (and respects `prefers-color-scheme` only on first visit).
2. Themes switch by `data-theme="dark|light"` on `<html>` swapping CSS variables only; components never branch on theme.
3. Allowed hues: lemon, charcoal, lavender + supporting list. Anything else needs a design-system change.
4. No gradients beyond flat fills; no decorative animation; motion ≤ 150 ms and respects `prefers-reduced-motion`.
5. Contrast ≥ 4.5:1 for text, 3:1 for UI graphics in both themes (verify before release).
6. Color is never the only signal for critical info.
7. Same tokens on login, dashboard, POS, inventory, purchasing, finance, reports, AI assistant and mobile.
