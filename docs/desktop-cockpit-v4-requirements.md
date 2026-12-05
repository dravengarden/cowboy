# Desktop Cockpit v4 — Requirements Log

Status: living document, iterated with the owner in chat while reviewing the
Storybook Canvas review `cowboy-new-design`. Each entry records what was
decided, when, and where it shows up in the prototype. Architecture target:
[`architecture/extensible-engine-and-ui-system.md`](architecture/extensible-engine-and-ui-system.md).

- Prototype: `storybook/src/stories/Drafts/DesktopCockpitV4.stories.tsx` and
  the `Desktop*` draft components next to it; shared primitives in `web/src/ui/`.
- Review: `storybook-canvas open cowboy-new-design` (live dev server,
  hot reload) — review file `storybook-canvas.jsonc`.
- Legend: **Decided** (owner confirmed), **Carried** (earlier owner
  preference, still to be confirmed in this redesign), **Open** (needs a
  decision).

## 1. Process

| # | Requirement | State | Date |
|---|---|---|---|
| P1 | Desktop first. Settle the desktop design, then refactor production code to it; mobile comes after. | Decided | 2026-12-05 |
| P2 | Iterate the UI directly in code against the live Storybook Canvas review; the owner watches changes hot-reload. | Decided | 2026-12-05 |
| P3 | Record every requirement and decision in this document. | Decided | 2026-12-05 |
| P4 | Prototype data must be highly realistic mock data typed against Cowboy's real wire/domain types, one coherent deterministic fixture world. | Decided | 2026-12-05 |
| P5 | Prototype state (scenario, provider, transcript case, layout, modal) is driven from the Storybook Canvas Story Bar, not from in-app test switches. | Decided | 2026-12-05 |
| P6 | Visual changes are verified by looking at them (screenshots / Canvas), not only by reading code. | Carried | — |

## 2. Shell and layout

| # | Requirement | State | Date |
|---|---|---|---|
| L1 | Keyboard-first, Vim-like workbench with high information density and good use of width (wide screens allocate by title, narrow screens shrink). | Carried | — |
| L2 | Tiling work stage: single, split left/right, split top/bottom, master + 2 stack, 2×2 grid. | Carried (prototype) | — |
| L3 | Pane splitter widths adjustable by both mouse (hover affordance) and keyboard. | Carried | — |
| L4 | Closable tabs show `×` only when selected. | Carried | — |
| L5 | Shortcut hints always visible and visually uniform. | Carried | — |

## 3. Navigation and focus

| # | Requirement | State | Date |
|---|---|---|---|
| N1 | One app-wide focus primitive; focus highlight is a border that does not shift layout (including the top edge) and adds no extra scrollbars. | Carried | — |
| N2 | Sidebar distinguishes the selected item from the Vim cursor; `j/k` move only the cursor. | Carried | — |
| N3 | Navigator has no permanent full-width search: a compact entry in the title row; `/` filters in place when the sidebar has focus, `Esc` clears and collapses; no match falls back to global `␣␣` fuzzy search. | Carried | — |
| N4 | Dropdowns: `j/k` move, `l`/`Enter` select, `Esc` close, first item highlighted on open. | Carried | — |
| N5 | Shortcuts are IME-robust; Vim Insert `jj` leaves Insert only after the full sequence. Fold shortcut is `1a`; keep `Cmd+K`. | Carried | — |
| N6 | Dialogs use the screen generously and are fully keyboard-operable. | Carried | — |

## 4. Transcript and background work

| # | Requirement | State | Date |
|---|---|---|---|
| T1 | Transcript keeps the production presentation the owner already approved, with rich data covering the different cases. | Carried | — |
| T2 | One provider shown as one complete experience at a time (no stacking five providers). | Carried | — |
| T3 | Subagents/calls do not expand inline; status shows at least done/failed; active work uses a loading icon, not a "Working" badge. | Carried | — |
| T4 | A compact background-task bar can replace a dedicated Calls area; completion callbacks are visually distinct from ordinary messages and space-efficient. | Carried | — |

## 5. Open questions

_None recorded yet — added as the review proceeds._

## 6. Decision log

| Date | Decision |
|---|---|
| 2026-12-05 | Cockpit v4 drafts moved onto current `main` (branch `feat/new-design-canvas`) and registered with Storybook Canvas; mobile board removed from the review for now. |
