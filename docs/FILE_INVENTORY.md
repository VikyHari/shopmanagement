# File Inventory (Discovery, 2026-12-08)

## A. Project folder `E:\shop\shopmanagement`
| Item | Finding | Relevance |
|---|---|---|
| `.git/` | Initialised repo, branch `main`, **no commits**, remote `origin` = `https://github.com/VikyHari/shopmanagement.git` | Git baseline. Nothing to preserve. |
| Source code, schema, config, spreadsheets, stock records, supplier lists, menu files | **None exist.** | Greenfield build. |

Tooling available: Node v20.19.3, npm 10.8.2, Python 3.13.7, Git 2.50, `pdftotext`. No `pypdf`.

## B. Business source documents (found outside the project folder, in `C:\Users\lenovo\Downloads`)
These were located by name search because the project folder was empty. They are **read-only inputs**; they were not copied or modified.

| File | Modified | Relevance |
|---|---|---|
| `CIPL_Food_Outlet_Business_Proposal_and_100_Day_Plan.pdf` (9 pp) | 2026-12-08 11:02 | **Primary source (SRC-A)**: prepared-food outlet. Matches the master prompt (fried snacks, shakes, sandwiches, ₹3L setup / ₹1.5L reserve). |
| `CIPL_100_Day_Business_Operating_Plan.pdf` (9 pp) | 2026-12-08 10:48 | **Secondary source (SRC-B)**: *packaged snacks & beverages* shop, ₹75k pilot. **Conflicts with SRC-A** (see `OPEN_QUESTIONS.md`). Valuable for governance, shifts, gates, controls. |

Other files in Downloads (resumes, drone/GCS docs, Aadhaar/ABHA PDFs, etc.) are unrelated personal/other-project files. **They were deliberately not opened.** `menu.png` (Dec 2025) exists in Downloads; it was not opened and is unconfirmed as related. Please confirm if it is the menu.

## C. Files that were expected but not found
Excel stock records, supplier list/rate cards, equipment quotations, menu with recipe quantities, existing notes/SOPs, premises agreement, partner deed, partner names. Requested in `OPEN_QUESTIONS.md`.
