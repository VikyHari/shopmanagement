> **2026-12-29: palette replaced again for Moon :11 Cafe** (D-045): off-white #F5F5F4, near-black #121212, accent grey #4B4B4B, muted #606060, logo black #000000; see `tokens.css`. The notes below are history.

> **2026-12-16: the palette below is replaced.** Brand colours are now Cream #FAF6EF, Espresso #49240F, Caramel #A66A36, Mocha #77604D (see `tokens.css` and DECISION_LOG D-040). Old names (--lemon, --lavender, --charcoal) remain as aliases pointing at the new colours. Caramel is accent-only (4.1:1 on cream); text and buttons use espresso.

# Colour Tokens

Brand colours are fixed by the owner (MP §27). Tokens live in `design-system/tokens.css`; **no raw hex outside that file**.

## Brand
| Token | Hex | Use |
|---|---|---|
| `--lemon` | #E8F04A | Primary buttons, active nav, KPIs, checkout/payment, stock movement |
| `--charcoal` | #202124 | Foundation: background (dark), sidebar, text (light) |
| `--lavender` | #B69CFF | Secondary actions, charts comparisons, AI assistant, batch/expiry info |

## Supporting (from owner list)
white #FFFFFF · soft bg #F5F5F2 · muted grey #A6A6A6 · border grey #383A40 · success #43B581 · warning #F5B942 · error #EF5A67.

## Derived tokens (PROPOSED — need owner approval, D-007)
| Token | Hex | Why |
|---|---|---|
| `--surface-dark` | #2A2C31 | Cards slightly lighter than charcoal (owner asked for "slightly lighter charcoal") |
| `--lavender-ink` | #6A4FD1 | Lavender as *text* on light backgrounds fails contrast (≈2.2:1); darker ink used only for text/icons in light mode |
| `--lemon-ink` | #202124 | Text on lemon (charcoal on lemon ≈ 13:1) |
| `--muted-light` | #5F6368 | Muted text on light backgrounds (muted grey #A6A6A6 fails on white) |

## Semantic mapping
dark: bg charcoal · card surface-dark · border #383A40 · text white · muted #A6A6A6.
light: bg #F5F5F2 · card white · border #E0E0DA · text charcoal · muted `--muted-light`.
Lemon is never used as *text* on light backgrounds; use it as a fill with charcoal text.
Status always = colour + icon + text label.
