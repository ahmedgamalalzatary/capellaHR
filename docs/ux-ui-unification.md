# UX/UI Unification Plan

Status: **Draft — Phase 1 (agreement) in progress.** Nothing here is built yet.
Scope: `apps/pos`, `apps/web`, shared `packages/ui`, and the API filters the screens need (`packages/contracts`, `apps/api`).
Source: code audit of 2026-11-14 (code-level only; screens not yet reviewed in a browser).

Related: `PRODUCT.md` (users, brand, principles), `docs/hr-specs.md` → *Global interface requirements* (locked list rules).

---

## 1. Why

Both apps were built page by page with no shared rulebook, so:

- The same thing looks and behaves differently between pages and between the two apps.
- Many lists miss search, filters, sorting, date shortcuts and a reset action — some of which the locked spec already requires.
- The visual identity in code (grey/black) does not match the confirmed brand (espresso brown + rose gold).

Goal: **one list pattern, one visual system, one behaviour everywhere**, and every list gets the filters its users actually need.

---

## 2. Audit findings

### 2.1 Visual system

| # | Problem | Evidence |
|---|---|---|
| V1 | Colour ignores the confirmed brand; grey/black only, colour used for status only, no accent/info colour | `apps/*/src/styles/globals.css` vs `PRODUCT.md` (brand confirmed 2026-10-14) |
| V2 | Logo never used; sidebar shows the text "كابيلا" | `apps/web/src/components/shell/sidebar.tsx` |
| V3 | No type scale: 12 text sizes; `text-[13px]` ×175; 10–11px text ×31 (too small for Arabic); `text-xs` and `text-[12px]` are the same size; `h1` has 10 different styles | grep across apps |
| V4 | Controls below the 44px touch rule: Button `sm` 32px (256 uses), `md` 36px, Input 36px | `packages/ui/src/components/button.tsx`, `input.tsx` |
| V5 | Tokens copied in two files and already drifted (web lacks shadows and `scroll-thin`) | both `globals.css` |

Good: zero hard-coded colours; focus outline, reduced motion, RTL and tabular numbers are in place.

### 2.2 Components and behaviour (POS vs HR)

| Element | POS | HR |
|---|---|---|
| Table | shared `DataTable` | 17 hand-written tables, header classes copied 52×, no `scope` on headers |
| Loading / error | `LoadingState` / `Notice` (+ skeleton) | plain text; private `QueryState` in attendance |
| Destructive confirm | `ConfirmDialog` popup | "click again" inline in the row |
| Page title | `PageHeader` (20 pages) | title in top bar + second `h1` on dashboard and attendance |
| Phone tables | sideways scroll | some columns hidden at md/lg |
| Cross-app link | none | none |

### 2.3 List behaviour — everywhere

| # | Problem |
|---|---|
| L1 | No filter reset / clear-all anywhere (violates locked spec) |
| L2 | Column sorting only on Consumables (`SortableTH` exists, unused elsewhere) |
| L3 | Filters not kept in the URL — lost on refresh/back, cannot share a link |
| L4 | Search hits the server on every keystroke (no debounce) |
| L5 | No page-size choice (component supports it) |
| L6 | No date presets (today / this week / this month) |
| L7 | No active-filter chips; no result totals for the filtered set |
| L8 | Same empty message for "nothing yet" and "no match" |
| L9 | No phone card layout; filters not collapsible on phone |

---

## 3. Best-practice standard (the target)

Every list page must follow this. Items marked *(spec)* are already locked in `docs/hr-specs.md`.

| # | Rule |
|---|---|
| S1 | One search box matching every useful text field of the record *(spec)* |
| S2 | Primary filters visible; secondary filters in "More filters" (a bottom sheet on phone) |
| S3 | Date presets: today, yesterday, this week, this month, last month, custom range |
| S4 | Active filters shown as removable chips + one "clear all" *(spec: reset action)* |
| S5 | Sort by clicking a column header, with direction arrow; sensible default sort shown |
| S6 | Result count, and money totals for financial lists, for the filtered set |
| S7 | Filters, sort and page live in the URL (refresh, back and links keep them) |
| S8 | Search debounced ~300ms; page resets to 1 when filters change |
| S9 | Two empty states: "nothing yet" (with create action) vs "no match" (with clear filters) *(spec)* |
| S10 | Table-shaped skeleton while loading; error with retry |
| S11 | Fixed 20 rows per page (D6); numbered pages; total shown |
| S12 | Card layout on phone; sticky primary action |
| S13 | Same header, confirmation, buttons and feedback on every page |
| S14 | Saved quick views as chips (e.g. "unpaid", "today", "low stock") where useful |
| S15 | Counter keyboard: `/` focuses search, Enter opens the row, barcode works in search |

---

## 4. Page-by-page gaps

> Starting point only (D10/D12): the user's own per-page problem list, given at the start of Phases 5 and 6, takes precedence.

**UI** = API already supports it, screen missing it. **API** = backend change needed too.
All pages also inherit L1–L9 above.

### 4.1 POS

| Page | Has today | Missing |
|---|---|---|
| Invoices | search (inv no., client name, phone), status, settlement, date range, employee (only after a branch is chosen), order field | **API**: search by employee name and amount; payment-method, cashier/shift, service/product, amount-range filters; admin "all branches". **UI**: date presets, totals, header sort, chips |
| Refunds | same as invoices | as invoices + **API**: refund date, refunding user |
| Bookings | one day + branch | **API**: search client name/phone across days; status, employee, service; date range / week view |
| Clients | search (name, phone), debt status | **API**: sort by last visit / debt / visits; "not visited for X days" |
| Products / stock | search (name, barcode), low stock, awaiting first stock, active | **API**: expiry window, sort by quantity. **UI**: clearer search label |
| Stock movements | product, reason | **API**: date range, user |
| Consumables | branch only | **UI**: API already has search, employee, service, recorded/unrecorded — none on screen; balances search also unused |
| Expenses | search, date range, status | **UI**: date presets, totals. **API**: amount range |
| Fixed assets | search | **API**: condition, location, sort by value |
| Suppliers | search, active | sort |
| Purchase history | supplier, product, status | **UI**: date range (API ready). **API**: search by reference |
| Stock transfers | product, date range | **API**: search by number/note, sent vs received, status |
| Commissions | month, branch, employee | **UI**: sort by amount, totals row |
| Shift history | branch | **API**: date range, cashier, open/closed, has cash difference |
| Cashier accounts | nothing | **API**: search by name, active/inactive |
| Product sync | — | pagination |

### 4.2 HR (web)

| Page | Has today | Missing |
|---|---|---|
| Employees | search (name, phone, code), branch, status | **API**: sort, job/role filter |
| Payroll | search, branch, month | **API**: "not finalized / has blockers", sort by net |
| Advances / bonuses / deductions | search, branch, employee, month | **UI**: totals. **API**: sort |
| Attendance, weekly day off, audit | rich filters (API complete) | **UI**: date presets, chips, clear-all |
| Branches, devices | search (+ status) | sort only |

---

## 5. Phases

| Phase | Name | Output | Owner |
|---|---|---|---|
| **1** | **Agreement** | Signed-off decisions (section 6), filter list per page, list-page wireframe. No code. | **You + me, back-and-forth** |
| 2 | Visual foundations | One shared token file in `packages/ui` used by both apps: brand colours, type scale, control sizes (44px), radius, shadows, logo in shells. `DESIGN.md` written. | me |
| 3 | List toolkit | In `packages/ui`: `ListPage` frame, `SearchInput` (debounced, `/` shortcut), `FilterMenu` (submenus; bottom sheet on phone), `FilterTags` + clear-all, `QuickViews`, `DateRangePresets`, `SortableTH` upgrade, `TotalsStrip`, `DataTable` (moved from POS), `RowActions` with "⋯" menu, `ListEmpty` (two variants), `TableSkeleton`, phone `RowCard`, `Breadcrumb`, `useListState` (URL-synced, fixed page size 20). Tests. | me |
| 4 | API filters | Contracts + repositories + tests for every **API** item in section 4, module by module. Sort params standardised (`orderBy` / `orderDir`). | me |
| 5 | POS rollout | Pages moved onto the toolkit in priority order: Invoices → Bookings → Consumables → Refunds → Products → Clients → Shift history → the rest. | me |
| 6 | HR rollout | Same for web: raw tables → `DataTable`, inline confirms → `ConfirmDialog`, `PageHeader`, loading/error states, double `h1` removed. | me |
| 7 | Consistency sweep + re-audit | Remaining pages, cross-app link, phone pass, re-run audit and compare scores. | me |

Each phase from 2 on: baseline green → build → targeted green → full green at phase end (per `AGENTS.md`).

---

## 6. Phase 1 — decisions to agree

| # | Question | Proposal | Decision |
|---|---|---|---|
| D1 | Brand colours: use espresso brown + rose gold from the logo as the accent across both apps? | Yes; ink stays for text, brand for primary actions, active nav, focus | — |
| D2 | Type scale | 12 / 14 / 16 / 18 / 22 / 28px; nothing under 12px | — |
| D3 | Control height | 44px on touch layouts, 36px allowed on desktop dense tables only | — |
| D4 | List page layout (wireframe below) | as drawn | — |
| D5 | Filters in the URL | Yes, all lists | — |
| D6 | Default page size + choices | 20; 20 / 50 / 100 | — |
| D7 | Phone layout for tables | Cards on phone, table from tablet up | — |
| D8 | Destructive confirmation | Popup `ConfirmDialog` everywhere (drop inline "click again") | — |
| D9 | Admin "all branches" view on POS lists | Allow on read-only lists (invoices, refunds, expenses…) | — |
| D10 | Per-page filter list (section 4) | Review each row: keep / drop / add | — |
| D11 | Page priority order (phase 5) | as listed | — |
| D12 | Invoices: are the existing employee/date filters not visible to you, or do you want them inside the search box? | Clarify | — |

### 6.1 Agreed list page (D4)

```
الرئيسية › الفواتير › #1042            ← breadcrumb (detail pages only)
الفواتير                 [ثانوي] [+ فاتورة جديدة]   ← PageHeader
سطر وصف قصير للصفحة                                  ← subtitle
[🔍 رقم، عميل، هاتف…              ] [⚙ تصفية · 2]   37 فاتورة
[غير مسددة] [اليوم] [مرتجعة]                         ← quick-view chips (optional)
✕ اليوم   ✕ غير مسددة                    مسح الكل    ← tags, only when active
                         ┌──────────────────────────┐
                         │ ◷ التاريخ   اليوم       › │ → presets + custom range
                         │ ◉ الحالة    كل الحالات  › │ → options ✓
                         │ 👤 الموظف   الكل        › │ → searchable list
                         │ ↺ إعادة الضبط             │
                         └──────────────────────────┘
الإجمالي 12,400 ج.م · المتبقي 1,150 ج.م              ← totals (financial lists)
رقم ▼ │ التاريخ │ العميل │ الإجمالي │ الحالة │ [فتح] ⋯  ← DataTable, header sort
1–20 من 37            ‹ 1 2 ›                        ← fixed 20 per page
```

Phone: the filter menu opens as a bottom sheet; rows become cards with the main action + "⋯".

---

## 7. Decision log

| Date | Decision |
|---|---|
| 2026-11-14 | **D1** Brand as accent: espresso brown for primary buttons, active nav and focus; rose gold for highlights; near-black text on white; status colours unchanged. |
| 2026-11-14 | **D2** Fixed type scale 12 / 14 / 16 / 18 / 22 / 28px; nothing under 12px. |
| 2026-11-14 | **D3** Controls 44px on phone/tablet; 36px allowed only in dense desktop tables. |
| 2026-11-14 | **D7** Phone: rows become cards; table from tablet width up; filters open in a bottom sheet. |
| 2026-11-14 | **D5** Search, filters, sort and page live in the URL on every list. |
| 2026-11-14 | **D6** Page size is fixed at 20. No page-size choice (S11 and the toolkit drop it). |
| 2026-11-14 | **D8** Destructive actions confirm with the popup `ConfirmDialog` everywhere; inline "click again" is removed. |
| 2026-11-14 | **D9** POS admin gets an "all branches" option on read-only lists, with a branch column; actions that change data still need one branch. |
| 2026-11-14 | **D4** List layout follows the user's reference (filter-menu pattern): one search box + one "تصفية" button opening a menu (each filter shows its current value and opens a submenu; "إعادة الضبط" at the bottom). Result count beside the button. On phone the menu opens as a bottom sheet. See 6.1. |
| 2026-11-14 | **D4a** Active filters: button shows the count ("تصفية · 2"); a row of removable tags + "مسح الكل" appears under the search only while a filter is active. |
| 2026-11-14 | **D4b** Light theme only for now; tokens built so dark can be added later. |
| 2026-11-14 | **D4c** Date submenu shortcuts: اليوم / أمس / هذا الأسبوع / هذا الشهر / الشهر الماضي / فترة محددة. Week starts Saturday; Cairo time. |
| 2026-11-14 | **D4d** (delegated to Claude) Breadcrumb only on detail pages (e.g. invoice, shift); one-line subtitle under every page title; count beside the filter button; row shows 1–2 main actions, the rest in a "⋯" menu (same on phone cards). |
| 2026-11-14 | **D4e** (delegated to Claude) Quick-view chips: 2–4 fixed chips per list where they save taps (e.g. "غير مسددة", "اليوم", "مخزون منخفض"); not user-saved. Keyboard on POS lists: "/" focuses search, Esc clears it, barcode scan works in search. |
| 2026-11-14 | Phase 1 closed by the user. Phase 2 started with a sign-off preview: https://claude.ai/artifact/Nyz44E2SQL4N65yNGfRjh7 |
| 2026-11-14 | Logo source is `assets/brand/capella-logo.jpg` (horizontal: round mark + "Capella" script on #f1f0ec). Proposed palette from it: espresso #3b2d27 (hover #292524), gold #d8b090 (decoration only), gold-text #8a6347, gold-soft #f6ebe2, ink #211b19, muted #76665d, surface #faf7f4, line #e7ded6, line-strong #cdbfb4; status colours unchanged. Radius: controls 8px, cards 12px. **Approved by the user (preview v1); Phase 2 implementation started.** |
| 2026-11-14 | Testing rule for this UI work (user): no test runs; only lint and typecheck as needed for the code to compile. Stale tests are a separate task. |
| 2026-11-14 | Styling rule (user): Tailwind only — tokens as `@theme`, helpers as `@utility`, components with utility classes. |
| 2026-11-14 | Sidebar spacing tightened (user): items 36px on desktop (44px on touch), smaller gaps between groups. |
| 2026-11-14 | **Phase 2 done (pending user review in the running apps):** shared `packages/ui/src/styles/theme.css`; both apps import it; brand fills, type scale and 44px controls applied; POS `Select`/`Textarea` moved to `packages/ui`; 31 hand-built HR selects and the hand-built button links replaced by shared `Select` / `buttonVariants`; `BrandLogo` in sidebars and login screens; app icons rebuilt from the new mark; `DESIGN.md` written. Lint + typecheck green for ui/web/pos. |
| 2026-11-14 | Phase 2 committed on branch `ux-ui-unification` (3ba4c08). |
| 2026-11-14 | **Phase 3 built (pending user review):** toolkit in `packages/ui` — `useListState` (URL, fixed 20/page), `SearchInput` (300ms wait, `/`, Esc), `FilterMenu` (rows expand in place instead of side flyouts so they never run off narrow screens; bottom sheet on phone), date shortcuts, `FilterTags`, `QuickViews`, `TotalsStrip`, `ListToolbar`, `ListEmpty` (empty / filtered), `TableSkeleton`, `DataTable` + sortable `TH` (first click newest/largest, then flips), `RowMenu`, `RowCard`, `PageHeader` + `Breadcrumb` (moved from POS). POS `.status-action-*` CSS replaced by Tailwind classes. Trial page: POS Invoices (+ breadcrumb on invoice detail). Money totals and admin "all branches" wait for Phase 4 (API). |
| 2026-11-14 | Phase 3 committed (8339963). **Phase 4 merged into Phases 5–6:** page by page, the user describes what the page has and lacks; Claude combines it with the section-4 audit and the §3 standard, adds the API support it needs, and rebuilds the page on the toolkit. User reviews each page before the next. |
| 2026-11-14 | POS round 1 (user's list), uncommitted: top-bar clock; one admin branch picker in the top bar (pages lose their own); wider pages (max 1800px); Western digits for dates; Invoices/Refunds share one list (employee name/code search, admin-only totals, row click opens, client/employee sortable); Bookings "كل الحجوزات" tab + paged API; Clients rebuilt (last visit, visits, inactivity filter, sortable columns). |
| 2026-11-14 | **Rules from the user:** lists switch to phone cards below 1024px (`lg`); every sortable header cycles asc → desc → default order; a list row opens its record (no separate "فتح" button); totals strips are admin-only (the API omits them for other roles). |
| 2026-11-14 | **D10 / D12** Section 4 is a starting point only. The user will supply the real per-page problems (search, filters, sort) at the start of Phases 5 and 6; those lists replace section 4 for each page. |
| 2026-11-14 | POS round 2 (uncommitted): Consumables rebuilt (tabs in URL; search by client/phone/invoice/service/employee name or code; date, status, recorded, employee filters; quick views; sortable time/queue/client/employee/invoice and balance columns via API; status shown as a badge with a "⋯" menu; reception can change a service's employee). Shared `RowMenu` now floats above tables (icons, divider, current tick). Admin dashboard shows today's figures for the top-bar branch. Sales uses the top-bar branch picker. |
| 2026-11-14 | POS slice 1 (uncommitted): Products (URL tabs; status/stock filters + quick views; sortable name/barcode/price/cost/stock via API; row opens edit; actions in "⋯"), stock log (search, date, reason; sortable time/product/reason/source/executor), Suppliers split into Purchases / Suppliers tabs (purchase search by number, supplier or product; date, supplier, status; sortable number/date/supplier/total; row opens details with stock balances), Catalog (services first; sortable columns; "⋯" menus), Stock transfers (top-bar branch; search; direction and date filters; sortable date/cost). |
| 2026-11-14 | POS slice 2 (uncommitted): Expenses (search; date, status filters; quick views اليوم/هذا الشهر/المصححة; sortable date/name/amount/executor; admin net total; "⋯" تصحيح), Fixed assets (search; condition filter; sortable columns; admin count + total value; row opens edit), Commissions (search right, compact month picker left; "has available" quick view; sortable code/name/earned/net/paid/available; admin totals; row opens details), Shift history becomes a table (search, date, state filters; sortable open time; row opens the shift); shift page uses the top-bar branch, Cashier accounts (search; branch, role, status filters; sortable username/branch/role), Reports (report picker grouped in the toolbar; date/branch/expiry in the filter menu; totals strip; 20/page; branch filter no longer changes the top bar). All POS list pages are now on the toolkit. |
| 2026-11-14 | **D9 dropped (user):** POS lists stay on the one branch picked in the top bar; no "all branches" option. Reports and Cashier accounts keep their own branch filter. |
| 2026-11-14 | POS cashier screens (uncommitted): cashier home puts the main action in the header (بيع جديد while the shift is open, فتح الوردية when not); the "اليوم" tiles were tried there and removed by the user. Reception home adds today tiles (bookings, services still running, unpaid invoices). Admin dashboard tiles moved to a shared `TodayTiles`. Sale screen pass: parked-sale tabs under the title, custom chevron on خصم / ضريبة, "what is missing" shown as a muted checklist instead of gold link-like text, basket title fallback, red hover on line delete. |
| 2026-11-14 | **HR Phase 6 (uncommitted):** every HR admin page on the toolkit (PageHeader, live search, "تصفية" menu, tags, URL state, 20/page, phone cards, "⋯" menus, popup confirms). Employees (sort code/name/branch/shift/salary; status quick view), Payroll (status filter + quick views, sort code/name/branch/net, net total strip), Bonuses/Deductions (shared; sort month/code/name/branch/amount; amount total), Advances (same + installments sort; installments drill-down), Attendance (tabs in URL; sessions/denied/absence lists; time editor in a popup), Weekly day off, Audit, Branches (sort name/location/radius), Devices, Reports (report picker in toolbar, filters in menu), Dashboard (header + today tiles). HR clock now matches POS. |
| 2026-11-14 | **Rules from the user (HR):** no employee filter where search already finds employees (also applied to Audit: no entity/request id boxes); the month picker lives inside the "تصفية" menu (shared `month` filter kind; required mode for Payroll). One page at a time; combine only when the same work spans pages. |
| 2026-11-14 | HR follow-up (user): Devices gets branch (branch phones + its employees' phones), pairing date range and sortable assignment/type/status/paired/last used (API); Branches gets a filter menu (staff, attendance radius band, usage), quick views and a sortable active-employees column (API); Reports' export log moves to its own tab with report/status filters, quick views, table/cards and a popup delete. |
| 2026-11-14 | Export log (user): search by export number or report name (API), and the same report-type dropdown as the report tab (plus "كل التقارير") in the toolbar instead of inside "تصفية". |
