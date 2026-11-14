# Design

The visual system shared by `apps/pos` and `apps/web`. Approved 2026-11-14 (preview: https://claude.ai/artifact/Nyz44E2SQL4N65yNGfRjh7). The rollout plan lives in `docs/ux-ui-unification.md`.

## Source of truth

| What | Where |
|---|---|
| Tokens (colour, type, radius, shadow) | `packages/ui/src/styles/theme.css`, imported by both apps' `globals.css` |
| Shared components | `packages/ui/src/components` (`Button`/`buttonVariants`, `Input`, `Select`, `Textarea`, `Label`, `Field`, `Badge`, `Card`, `Modal`, `ConfirmDialog`, `EmptyState`, `SmartPagination`, `SortableTH`, `MonthPicker`, `BrandLogo`) |
| Logo | `assets/brand/capella-logo.jpg` (master). Served per app from `public/brand/capella-logo.png` (full) and `capella-mark.png` (round mark), transparent background |

Styling is Tailwind only. Tokens are Tailwind `@theme` variables, helpers are Tailwind `@utility` (`tabular`, `scroll-thin`), and components use utility classes. Never hard-code a colour or a pixel font size.

## Colour

Brand colours come from the logo. Espresso is the colour of action, rose gold marks what is active or highlighted, and status colours carry meaning only. The theme is light only for now; every colour is a token, so a dark theme can be added later.

| Token | Value | Use | Contrast on white |
|---|---|---|---|
| `ink` | #211b19 | Text | 17:1 |
| `muted` | #76665d | Secondary text, labels | 5.5:1 |
| `paper` | #ffffff | Cards, inputs, sidebar | — |
| `surface` | #faf7f4 | Page background, hover rows | — |
| `line` | #e7ded6 | Dividers, card borders | — |
| `line-strong` | #cdbfb4 | Control borders | — |
| `brand` | #3b2d27 | Primary buttons, focus ring, selected controls, dark panels | 13.2:1 |
| `brand-deep` | #292524 | Hover / pressed on `brand` | 15.2:1 |
| `gold` | #d8b090 | Logo rose gold. Decoration, or text on `brand` only (7.6:1). Never text on white | 2:1 |
| `gold-text` | #8a6347 | Highlighted text and links on white | 5.3:1 |
| `gold-soft` | #f6ebe2 | Active nav item, filter tags, ghost hover | — |
| `gold-on-soft` | #7a5840 | Text on `gold-soft` | 5.4:1 on gold-soft |
| `success` / `-soft` | #15803d / #f0fdf4 | Done, paid, active | 4.8:1 |
| `warning` / `-soft` | #b45309 / #fffbeb | Partial, needs attention | 4.8:1 |
| `danger` / `-soft` | #b91c1c / #fef2f2 | Errors, destructive, money owed | 5.9:1 |

Patterns:
- Primary action: `bg-brand text-paper hover:bg-brand-deep` (use `Button` / `buttonVariants`).
- Active nav item: `bg-gold-soft font-semibold text-brand`.
- Selected segment or tab: `bg-brand text-paper`.
- Overlay behind dialogs: `bg-ink/40`. Camera and video frames stay `bg-ink`.

## Type

IBM Plex Sans Arabic (`next/font`, variable `--font-plex-arabic`). Six sizes only; the steps above 28px are switched off in the theme.

| Class | Size | Use |
|---|---|---|
| `text-2xl` | 28px | Page title |
| `text-xl` | 22px | Section title |
| `text-lg` | 18px | Dialog title, key figure |
| `text-base` | 16px | Reading text |
| `text-sm` | 14px | Tables, buttons, inputs, body of forms |
| `text-xs` | 12px | Labels, table headers, badges, tags. Nothing smaller on screen |

Money, codes, phones and durations use `tabular`. Thermal receipts (80mm) and print sheets keep their own sizes; they are not screen UI.

## Size and touch

| Element | Phone and tablet | Desktop (`lg`, 1024px+) |
|---|---|---|
| `Button` `md` (default), `Input`, `Select` | 44px (`h-11`) | 44px |
| `Button` `sm` | 44px | 36px (`lg:h-9`) for dense surfaces such as table rows |
| `Button` `lg` | 48px | 48px |
| Sidebar item | 44px | 36px |

Never fix a control's height in a view; use the component sizes. A link that acts as a button uses `buttonVariants({ variant, size })`.

## Shape and depth

- Radius: `rounded-control` 8px (controls), `rounded-card` 12px (cards, panels, dialogs), `rounded-full` for badges, tags and avatars only.
- Shadows: `shadow-card` (resting card), `shadow-raised` (lifted), `shadow-panel` (menus, dialogs, drawers). Elevation is either a border or a shadow; cards use both only as the shared `Card` does.

## Focus and motion

- Every focusable element shows a 2px `brand` outline with 2px offset.
- Text selection uses `gold-soft` with `brand` text.
- Transitions are 150ms colour changes; `prefers-reduced-motion` removes them.

## List pages

The agreed list layout (search, the "تصفية" menu with submenus, filter tags with "مسح الكل", quick views, totals, sortable headers, fixed 20 rows per page, cards on phone) is specified in `docs/ux-ui-unification.md` §6.1 and built in Phase 3.
