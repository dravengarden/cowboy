# Artifact browser (Desktop, Cockpit v4)

Status: proposed (2026-12-06). Requirement L75 in
[`../desktop-cockpit-v4-requirements.md`](../desktop-cockpit-v4-requirements.md).

## 1. What an artifact is

An artifact is a **directory**, not a document. A Lasso work item is the
canonical case:

```text
work-items/active/cardea-v3/
├── item.ts          # typed metadata: id, title, projects, recipe, created
├── decision.md      # at most one Markdown artifact (brief / decision / runbook …)
└── evidence/…       # optional: screenshots, JSON receipts, logs, patches
```

Plans, review bundles, screenshot sets and run receipts have the same
shape. The Plan tab therefore opens the artifact's **directory**: a file list
plus a viewer chosen by file type, never a single Markdown page.

## 2. Layout — space first, fold only when short

```text
┌ pane header ───────────────────────────────────────────────────────────┐
│ ▤ Cardea v3 cutover ▾ ␣F   decision · cowboy, cardea · 3m ago · Codex  │
│ work-items/active/cardea-v3/                 [⧉ y] [↗ o] [⋯ m]        │
├ files (focus region) ───┬ viewer (focus region) ───────────────────────┤
│ ▸ decision.md      2 ✎ ●│  (type-specific viewer, its own keymap)     │
│   item.ts  metadata     │                                              │
│ ▾ evidence/          4  │                                              │
│     ios-inbox-light.png │                                              │
│     dry-run.json        │                                              │
│     outbox-410.log  ●   │                                              │
├─────────────────────────┴──────────────────────────────────────────────┤
│ 2 pending notes → Prompt (you review before it sends)    [⧉ Y] [➤ ⌘↵]  │
└────────────────────────────────────────────────────────────────────────┘
```

- **Header.** The title comes from `item.ts` (`title`), not the file name.
  Meta: recipe · projects · last writer and age. The path is mono and copyable
  (`y`). Actions sit in one `ChromeGroup` of icon + keycap chips: Copy path,
  Open in editor `o` (opens a modal or new tab, so it ends with ›), and More.
- **Files column.** Order: the Markdown artifact first, then `item.ts` shown as
  *metadata*, then the evidence folders. Each row has a type glyph, the name in
  mono, a muted reading (size, line count, image dimensions) and at most two
  trailing badges: notes `2 ✎` and changed since last view `●`.
  - Folders expand in place: ▸/▾ is a disclosure, not a dropdown.
  - One status per row, as a glyph (L-row rules).
- **Folding.** Below about 720 design px the column collapses to a **file
  switcher** in the header: the current file name with a `DropdownCaret` and
  `␣F`. It opens the same list as a menu. Fold only when short; never hide
  files.
- **Notes bar.** The bar at the foot of the pane collects review notes across
  **every file** of the artifact, not just the open one, and sends them as one
  prompt.

## 3. Viewers by type

| Type | Viewer | Notes |
|---|---|---|
| `*.md` | Block-paired Doc Review (EN / Bilingual / ZH, `c` annotation, `D` diff) | Canonical English block anchors; amended specs compare with the approved blob |
| `spec.ts` | Vasco metadata card: Draft / Approved / Amended, kind, areas, targets, refs; `r` raw | Derived state and approval digest come from Controller inspection |
| `item.ts` | **Metadata card**: title, recipe, projects (chips), created, id; `r` toggles raw TypeScript | Never shown as bare code by default |
| images | Image viewer: fit / 100 % (`z`), filmstrip of sibling images (`[` `]`), notes on a point | Reuses the lightbox |
| `*.json` / `*.jsonl` | Tree with fold (`za`), path breadcrumb, `y` copies the JSON path | Large files virtualised |
| `*.log` / `*.txt` | Mono with line numbers, search `/`, follow tail `F` (same Follow/Pause as the reader) | Errors use status tone only |
| `*.diff` / `*.patch` | The Code Review diff (unified/split) | Notes per hunk |
| other text | Syntax-highlighted code view | `UI_FONT_FAMILY.mono` |
| binary | Card: name, size, type, Open with › | No preview |

Every viewer uses the semantic theme tokens and the type scale (L66).

## 4. Keyboard (Vim, region-scoped — L70, L74)

| Where | Keys |
|---|---|
| Anywhere in the pane | `Tab` / `⇧Tab` switches the Files and Viewer regions (inside this pane; `⌃H`/`⌃L` still move between panes) · `␣F` quick-open pinned/active/Living Specs or an artifact file · `[f` / `]f` previous / next file without leaving the viewer · `-` reveals the current file in Files (vim-vinegar) |
| Files | `j` `k` move · `gg` `G` ends · `l` / `↵` open (folder: expand) · `h` collapse / go to parent · `/` filter (fuzzy; while typing, the field owns `Esc` and the pane's `Esc` dims) · `y` copy path · `o` open in editor › |
| Viewer | The viewer's own keymap (doc reader `j/k` block, `[[/]]` heading, `c` comment, `n/N` note, `t/T` translation, `R` retry) |
| Notes bar | `␣Y` copy all notes (L43) · `⌘↵` send to Prompt |

- Keycaps of the unfocused region render inactive (L70).
- An inner field that owns `Esc` disables every outer `Esc` cap (L74).
- No bare letter is bound while a text field has focus.

## 5. States

- **Empty artifact.** Metadata only: the metadata card plus "No document yet".
- **Live writes.** A file the agent writes while the artifact is open gets `●`
  and an "updated by Codex · just now" line. Non-Markdown previews update in
  place. Markdown review retains the reviewed snapshot (including the
  Controller's canonical spec digest); a newer disk revision shows a
  diff/reload banner and disables approval until explicitly reloaded.
  Notes persist by session and path and re-anchor to canonical English blocks.
- **Missing or removed file.** The row is struck through, its notes stay
  readable and are marked orphaned.
- **Large directory** (more than 200 files): folders start collapsed; the
  filter is the primary path.

## 6. Out of scope

Editing files: an artifact is reviewed, not edited here, and edits go through
the Prompt. Git history per file is a later addition (`D` diff vs last view
covers the review need).


Note (L81): the artifact pane binds no `␣E`; its More menu is the header `⋯`, region key `m` while Files has focus.
