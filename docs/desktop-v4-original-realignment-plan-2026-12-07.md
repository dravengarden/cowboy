# Desktop Cockpit v4 — Original Design Realignment Plan (2026-12-07)

## 1. Goal & Non-Goals

### Goal

Realign Cowboy Desktop production UI (`web/src/`) back to the clean, crisp,
high-density aesthetic and spatial architecture of the **original pre-Neon v4
design prototype** (Git commit `7b7a9e1b3`, live comparison in Storybook Canvas
`cowboy-design-gap-review`), eliminating the chrome bloat, redundant stacked bars,
pill soup, and in-flow reconnect/banner layout jitter introduced in recent
migrations — while **strictly preserving** all agreed product principles and
recent fixes.

### Non-Goals

- Do **not** alter Mobile or iPad/touch layouts, swipe compositors, or mobile
  top/bottom bars (`AppTopBar` mobile path, `Mobile*` components).
- Do **not** alter backend Rust/Controller APIs, wire protocols, or database
  schemas.
- Do **not** merge `storybook/src/stories/Drafts/*` into `main` or copy mock
  fixture code into `web/src/`.
- Do **not** weaken any 4-layer UI boundary check (`tools/check-ui-boundaries.ts
  --no-drafts`), structure limit (`tools/check-structure.ts`: 800-line file /
  150-line function / 40 hooks), or shortcut registration policy.

---

## 2. Preserved Principles & Invariants (Must Not Regress)

Every wave and executor task must preserve:

1. **Zero-Reflow Transient Surface** (newly codified in
   [`docs/design-primitives.md`](design-primitives.md) §2.3 &
   [`docs/design-system-spec.md`](design-system-spec.md) §3.1):
   - No transient/ephemeral UI (reconnect/offline/fenced notices, attention
     banners, update banners, account recovery strips, reader Follow/Paused bar)
     may ever shift layout or displace the Prompt caret (0 px vertical/horizontal
     reflow).
   - Mild transient status updates an existing fixed slot in place (e.g., bottom
     status bar `● LIVE` → `○ Reconnecting… · Retry [•.]`, or alert dot on
     top-bar Settings gear).
   - Rich or persistent transient chrome renders in a `position: absolute`
     floating overlay styled with semantic tokens (`surface.elevated`,
     `border.subtle`/`border.strong`, `shadow.overlay`), never a raw MUI
     black-bordered `outlined` button.
2. **Global Font & Icon Scaling** (`--cowboy-ui-unit`, `uiSize`, `desktopSize`,
   `glyphSize`, `UI_TYPE`, `UI_ICON`, concrete `TranscriptMarkdown` scaling,
   `2em` list indent): all chrome heights, text, icons, keycaps, and hit targets
   scale cohesively at `50%`, `65%`, `75%`, `100%`, and `125%`.
3. **Always-Visible Disabled Stop Button**: Stop (`[■ ⌘.]`) remains visible and
   subtly disabled when idle (and switches to danger/error styling when busy).
4. **Optically Aligned Format Icons** (`9fa6d7ef5`): keep the custom `24x24` SVG
   `/` icon and `scale(0.76)` paperclip (`AttachFile`) alignment in
   `DesktopEditorFormatRow.tsx`.
5. **Centered, Scaled Antigravity Loading Mark** (`90d3945fc`): keep centered
   `AssetActivityMark` and `desktopSize` scaling untouched.
6. **Husky (Antigravity) Quota Simplification**: status bar `QuotaStrip`
   continues showing only Gemini `5h` and `W` windows without redundant group
   prefixes or Claude/GPT pools.
7. **Keyboard & Modal Grammar**: conflict-free `shortcutRegistrationPolicy`,
   outside-click closes popups, backdrop-click closes modals, neutral approval
   keys (never `Y`), no duplicate Cancel button in confirm modals, and pure
   read-only status visually separated from clickable action controls.

---

## 3. Architectural Decisions (Closed for All Executors)

| # | Area | Decision | Rationale |
|---|---|---|---|
| D1 | **Unified Single 32 px Full-Width Top Bar** | Lift `AppCockpitTopBar` in `DesktopCockpitShell.tsx` above the `[Sidebar \| WorkArea]` flex row so it spans 100% window width at `uiSize(32)`. Delete the entire second top bar (`data-desktop-region="topbar.controls"`). | Matches original v4 `7b7a9e1b3`: saves 36 px vertically across the entire viewport, eliminates duplicate session title and top-bar clutter, and gives sidebar toggle `[◧]` + tabs + `[+N ▾ •BB]` `[□ •B]` `[◫ 1 ▾ •WL]` `[⚙ •,]` one crisp unified bar. |
| D2 | **Headless `DesktopTopBarControls` in Cockpit v4** | Add `headless?: boolean` to `DesktopTopBarControls.tsx`. When `headless` is true in `AppCockpitTopBar`, render **no visual top-bar strip** while keeping its command registrations (`␣TR`, `␣TU`, `␣TN`, `␣TL`, `␣TF`) and dialogs (`RunConfigurationDialog`, `DesktopUsageModal`, `ProviderUpdateDialog`, `SessionReloadDialog`) mounted. Mount `DesktopTopBarAlerts` inside the non-reflowing overlay/badge path and reflect pending updates/alerts as a subtle semantic dot on the top-bar Settings `[⚙ •,]` button. | Preserves 100% of existing session dialogs, keyboard shortcuts, and legacy non-cockpit callers without duplicating modal controllers or keeping the redundant 2nd bar. |
| D3 | **Single-Row 32 px Sidebar Header & Compact Tree** | Remove the redundant 36 px top chrome row (`[☆ •X] [⚙ •,] [« •ZS]`) from `CockpitSidebarChrome.tsx` now that `[◧]` sidebar toggle (`␣ZS`) and `[⚙ •,]` live in the full-width Top Bar. Align `DesktopNavigator` header to one `uiSize(32)` row (`Workspaces ▾ [•S]` + `[🔍 /]` + `[+ ▾ •N]`, matching Prompt header & Work Tab Strip height) and tighten Desktop session/folder row density (`32px` folder rows, compact session rows with inline muted `host · model` meta, soft fill selection with zero left border). Keep Mobile drawer styles unchanged. | Restores the sleek v4 three-column horizontal alignment where Sidebar header, Prompt header, and Work Tab Strip sit on one shared `32px` hairline. |
| D4 | **Original v4 Prompt Header + RunConfig Strip** | Restyle `DesktopStagePrompt.tsx` header to `uiSize(32)` with `[● [1] → Main ▾ •WT]` target selector (always visible even for single pane via `DesktopStageMenus.tsx`) + `[↻ •TL]` Reload + `[⛶ •WZ]` Zoom / `[« •ZP]` Fold. Immediately below the header, render the new flat full-width `<DesktopPromptRunConfigStrip />` (`🎛 Full access · Model · Effort   [•TR] ›`, `data-desktop-topbar-action="config"`, clicking opens `RunConfigurationDialog` via `openSessionSettings("config", sessionId)`). **Remove `<DesktopConnectionNotice />` from inside `DesktopStagePrompt.tsx`.** | Restores original v4's iconic Prompt top layout and guarantees connection flaps never shift the Prompt editor or caret. |
| D5 | **De-Pill-Souped Prompt Format Row, Queue Header & Single Footer** | (1) `DesktopEditorFormatRow.tsx`: quiet borderless icons (`B I <> 🔗 ☰ {} 99 T \| / @ 📎` preserving `/` SVG & `scale(0.76)` `📎` alignment) + borderless `≡ Rich ⌄` / `Raw` toggle (remove boxed `RAW •UE` pill). (2) `PromptPendingList.tsx`: clean v4 Queue subheader (`After this turn · N queued` left, quiet borderless `II Pause [•TP]` right; demote `Queue delivery •TD` and `Clear queue •TC` into quiet ghost/overflow controls while keeping shortcuts). (3) `DesktopComposerToolbar.tsx` + `PromptFoldRow.tsx` + `PromptChip.tsx`: **delete the lonely trailing `● Cache · 1h` row** (`props.cacheCue` second row); integrate a subtle cache indicator dot/tooltip inline with the Context ring (`◔ 38% ⌘⇧.`) or beside it on the single footer row. Keep left side minimal (`[◔ 38% ⌘⇧.]` + clean `[••• •E]` without redundant `⌄` caret; fold `Draft ⌘S`, `Schedule •H`, `Run next •J`, `Steer ⌘⇧⏎`, `Clear ⌘⇧L`, `Fork •TF` cleanly into `•••` / split-Send menu at normal widths so 6 bordered pills never pile up). Keep right side crisp: always-visible subtle disabled `[■ ⌘.]` Stop (red when busy) + **original v4 split Send primary button** `[➤ ⌘⏎ \| ⌄ ⌥⏎]` where the trailing `⌄ ⌥⏎` half opens Delivery / Save Draft / Schedule / Steer / Run Next. | Eliminates the 6-pill soup and wasted trailing cache row while preserving every command, shortcut, and the always-visible Stop requirement. |
| D6 | **Single 32 px Work Tab Strip & Floating Follow Pill** | Collapse `PaneHeaderChrome` + `DesktopWorkTabStrip` + `DesktopConversationReader`'s in-flow header (`History/Explore` + `Branches`) into **ONE `uiSize(32)` Work Tab Strip** per pane: `[pane.id]` badge shown **only** when `visiblePanes.length > 1`, then icon-only Main `[ProviderMark •C]`, compact Agents cluster `[👥 N ▾ •G]`, open artifact/plan/review tabs, and trailing compact `History/Explore` toggle + `[⑂ Branches •SB]` (when lineage exists) + `[+ ▾ •WN]` + `[⛶ •WZ]` Zoom (and multi-pane `[⇄ •WM]`/`[× •WX]`). Replace the solid in-flow bottom `FollowBar` in `DesktopConversationReader.tsx` with original v4's **floating overlay Follow/Paused pill** (`position: absolute; bottom: uiSize(10); left: 50%; transform: translateX(-50%)` or anchored bottom-right matching v4, keeping read-only status text visually distinct from the clickable `[↓ Latest G]` / `[II Pause F]` action chip, and seamlessly swapping to the floating `Message X/Y` action bar when cursor is active). | Recovers ~92 px of vertical reading height per pane and matches original v4's clean edge-to-edge transcript viewport. |
| D7 | **Zero-Reflow Overlay Host & In-Place Sync Status** | In `DesktopCockpitShell.tsx`, mount `ResilienceRail` and `DesktopAttentionBanner` inside a `position: absolute` floating overlay host (`top: uiSize(8); left: uiSize(8); right: uiSize(8); zIndex: 20; pointerEvents: "none"; "& > *": { pointerEvents: "auto" }`) over `AppCockpitMainPaneBody`. Always mount `<DesktopConnectionNotice />` inside `ResilienceRail` (not in `DesktopStagePrompt`). In `DesktopConnectionNotice.tsx` + `ConnectionNoticeStrip.tsx`: mild transient `reconnecting` states update the bottom status bar's fixed `● LIVE` slot in place (`○ Reconnecting… · Retry [•.]`); only persistent `offline` / `fenced` / explicit attention states paint the refined, token-styled floating pill (zero black-bordered MUI `<Button>`). Style `DesktopAttentionBanner`, `DesktopUpdateBanner`, and `DesktopAccountRecoveryStrip` as elevated floating cards/strips (`surface.elevated`, `shadow.overlay`, `UI_RADIUS.control`). | Guarantees 0 px CLS and 0 px caret jump across every degraded, reconnecting, update, or cross-session approval event. |
| D8 | **Crisp Single-Line Bottom Status Bar** | Align `DesktopStageStatus.tsx` + `DesktopStatusLineView.tsx` to original v4's `uiSize(28)` single-line status bar: left tinted mode badge (`INSERT` green / `NORMAL` neutral) + `PROMPT` + `PROMPT → MAIN` + `GRID:1` (clean typographic gaps, no heavy dividers between every word); right compact `QuotaStrip` (preserving Husky Gemini-only `5h` & `W` rule) + `[•TU]` + `[Answer •A]` when waiting + in-place `● LIVE` / `○ Reconnecting… · Retry [•.]` slot. | Matches original v4 bottom bar polish while giving reconnect state a stable zero-reflow home. |

---

## 4. Wave Structure & Orthogonal Task Contracts

### Wave 0 — Normative Spec & Plan (Planner, committed to `main` before dispatch)

- Codify **Zero-Reflow Transient Surface** in `docs/design-primitives.md` and `docs/design-system-spec.md`.
- Commit this plan (`docs/desktop-v4-original-realignment-plan-2026-12-07.md`) and update `docs/INDEX.md`.
- Verify `bash tools/check-docs-index.sh`, merge and push `origin/main`.

### Wave 1 — Three Orthogonal Parallel Tasks (Codex Sol `codex/sol-6-2-max`)

All three tasks branch from the Wave 0 `main` SHA and have **strictly disjoint file ownership**.

```text
id: R1-unified-topbar-and-sidebar
goal: Implement D1, D2, D3 and the shell-side floating overlay container for D7:
      lift AppCockpitTopBar to a single 32px full-width top bar, remove the 2nd
      topbar.controls strip (keeping DesktopTopBarControls headless for dialogs/commands),
      collapse Sidebar to a single 32px aligned header with original v4 compact tree rows,
      and move ResilienceRail + DesktopAttentionBanner into a zero-reflow position:absolute
      floating overlay host over AppCockpitMainPaneBody.
owns:
  - web/src/desktop/tiling/DesktopCockpitShell.tsx
  - web/src/app/AppTopBar.tsx
  - web/src/desktop/DesktopTopBarControls.tsx
  - web/src/desktop/DesktopTopBarSessionActions.tsx
  - web/src/desktop/DesktopTabStrip.tsx
  - web/src/desktop/DesktopTabStripMenus.tsx
  - web/src/desktop/DesktopTabOverflowButton.tsx
  - web/src/desktop/DesktopGlobalActions.tsx
  - web/src/desktop/tiling/CockpitSidebarChrome.tsx
  - web/src/desktop/sidebar/DesktopNavigator.tsx
  - web/src/desktop/sidebar/DesktopNavigatorTitle.tsx
  - web/src/desktop/sidebar/DesktopCreateMenu.tsx
  - web/src/sessions/SessionListTopBar.tsx
  - web/src/sessions/SessionListRows.tsx
  - web/src/SessionRowTitle.tsx
  - related unit tests for topbar/tabstrip/sidebar/shell
depends_on: [Wave 0 committed on main]
context:
  - docs/desktop-v4-original-realignment-plan-2026-12-07.md (D1, D2, D3, D7)
  - docs/design-primitives.md, docs/design-system-spec.md
  - Original v4 reference in Git: `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopTopTabStrip.tsx`
    and `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopWorkspaceSidebar.tsx`
decided:
  - Single 32px full-width Top Bar layout (left to right):
    [sidebar toggle ◧ (␣ZS)] │ elevated active tab card (`surface.panel`, `border.strong`, `shadow.control`,
    leading status/spinner + title + `•1` keycap + pin/close `×` only on selected/hover) + quiet borderless
    inactive tabs │ [+N ▾ •BB] overflow │ [□ •B] tabs group │ [◫ 1 ▾ •WL] layout picker (incl. Stage Zen ␣UZ)
    │ [⚙ •,] Settings with subtle semantic dot badge when update/reauth/capacity alert is active
    (and compact Extensions trigger if active).
  - Delete the 2nd `<Stack data-desktop-region="topbar.controls">` bar from AppCockpitTopBar;
    keep Mobile AppTopBar path untouched.
  - Add `headless?: boolean` to DesktopTopBarControls; mount it headless in AppCockpitTopBar when a session
    is active so RunConfigurationDialog (␣TR), DesktopUsageModal (␣TU), ProviderUpdateDialog (␣TN),
    SessionReloadDialog (␣TL), and session.replaceOrFork (␣TF) continue working identically.
  - In DesktopCockpitShell.tsx, render `<AppCockpitTopBar />` full-width above `[Sidebar | WorkArea]`;
    inside WorkArea, wrap AppCockpitMainPaneBody in a `position: relative` flex container and place
    `<ResilienceRail />` (always mounting `<DesktopConnectionNotice />` inside it) and `<DesktopAttentionBanner />`
    inside a `position: absolute; top: uiSize(8); left: uiSize(8); right: uiSize(8); zIndex: 20;
    pointerEvents: "none"` overlay stack whose direct children use `pointerEvents: "auto"`.
  - Remove the redundant 36px top chrome row from CockpitSidebarChrome.tsx.
  - Single 32px Sidebar header row in DesktopNavigator: `Workspaces ▾ [•S]` on left, compact search/filter
    button `[🔍 /]` + `[+ ▾ •N]` create menu on right. Keep MovePick/Reorder banners functional.
  - Desktop session/folder rows: 32px folder rows (`FolderOutlined` + bold name + muted mono count), compact
    session rows (leading status/spinner + title + quiet inline muted `host · model` subtitle + tiny micro
    badges only when needed, soft fill selection, zero left border). Do not break Mobile drawer rows.
  - Respect 800-line file / 150-line function / 40-hook limits and all 6 UI boundary invariants.
verify:
  - nix develop -c bash -c 'bun run typecheck'
  - nix develop -c bash -c 'bun tools/check-ui-boundaries.ts --no-drafts'
  - nix develop -c bash -c 'bun tools/check-structure.ts'
  - nix develop -c just test-web
stop_only_if:
  - An existing shortcut or test contract directly conflicts with D1-D3 in a way not resolvable cleanly in owned files.
executor: codex/sol-6-2-max — Multi-file desktop shell + topbar + sidebar refactor across 15+ files with strict structure/boundary gates.
```

```text
id: R2-original-prompt-pane
goal: Implement D4 and D5: restore original v4's sleek Prompt pane (32px header
      with target selector + reload + zoom/fold, full-width flat RunConfig strip
      directly below header, zero in-flow connection notice, streamlined Queue/Draft
      subheader, quiet borderless format row with Rich/Raw toggle, and one clean
      de-pill-souped footer row with inline cache cue, always-visible disabled Stop,
      and original v4 split Send button).
owns:
  - web/src/desktop/tiling/DesktopStagePrompt.tsx
  - web/src/desktop/tiling/DesktopStageMenus.tsx
  - web/src/desktop/prompt/DesktopPromptRunConfigStrip.tsx (new)
  - web/src/desktop/DesktopPromptCompanionRail.tsx
  - web/src/desktop/prompt/PromptPendingList.tsx
  - web/src/desktop/DesktopEditorFormatRow.tsx
  - web/src/desktop/DesktopComposerToolbar.tsx
  - web/src/desktop/prompt/PromptFoldRow.tsx
  - web/src/desktop/prompt/PromptChip.tsx
  - web/src/desktop/prompt/promptFold.ts
  - web/src/SessionCacheGlanceCue.tsx
  - related Prompt unit tests (web/src/desktop/prompt/*.test.ts, web/src/desktop/desktopComposer*.test.ts)
depends_on: [Wave 0 committed on main]
context:
  - docs/desktop-v4-original-realignment-plan-2026-12-07.md (D4, D5, §2 Preserved Principles)
  - docs/design-primitives.md, docs/design-system-spec.md
  - Original v4 reference in Git: `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopPromptPane.tsx`
    and `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopPromptControls.tsx`
decided:
  - DesktopStagePrompt.tsx header: `uiSize(32)` height, quiet `surface.subtle` background, showing
    `[● [1] → Main ▾ •WT]` target selector (update DesktopPromptTargetMenu in DesktopStageMenus.tsx so
    it always renders the compact target selector pill even when only 1 target is open) on left,
    and `[↻ •TL]` Reload + `[⛶ •WZ]` Zoom / `[« •ZP]` Fold on right.
  - Remove `<DesktopConnectionNotice />` from DesktopStagePrompt.tsx completely (zero in-flow connection strip).
  - Mount `<DesktopPromptRunConfigStrip session={target} />` directly below the Prompt header:
    full-width flat bar (`minHeight: uiSize(30)`, `px: uiSize(10)`, `borderBottom: 1px solid subtle`,
    quiet `surface.canvas`/`subtle` hover), showing `Tune` icon + compact option summary
    (e.g. `Full access · Neon 4 · High`, reusing `providerConfigOptions` + `compactOptionName`),
    right-aligned `[•TR]` keycap + `›` chevron, `data-desktop-topbar-action="config"`, clicking opens
    RunConfigurationDialog via `openSessionSettings("config", session.id)`.
  - DesktopPromptCompanionRail.tsx: compact original v4 companion chip row (`[⇄ 2/5 •L]` `[≡ 4 •Q]` `[≡ 2 •D]`),
    tight spacing, no bloated borders.
  - PromptPendingList.tsx: clean v4 Queue subheader (`After this turn · N queued` on left, quiet borderless
    `II Pause [•TP]` on right; keep `Queue delivery •TD`, `Clear queue •TC`, `Send all •TS` as quiet
    borderless/ghost icon actions or compact overflow while preserving all data attributes and shortcuts).
  - DesktopEditorFormatRow.tsx: quiet borderless icon row (`B I <> 🔗 ☰ {} 99 T | / @ 📎`) — **MUST preserve**
    the custom 24x24 SVG `/` icon and `AttachFile sx={{ transform: "scale(0.76)" }}` from `9fa6d7ef5` —
    and a quiet borderless `≡ Rich ⌄` / `Raw` toggle on the right (replacing the heavy boxed `RAW •UE` pill;
    keep `data-composer-action="source"` and `␣UE` command working).
  - DesktopComposerToolbar.tsx + PromptFoldRow.tsx + PromptChip.tsx + SessionCacheGlanceCue.tsx:
    - **Delete the separate trailing `● Cache · 1h` row** (`props.cacheCue` second row below the footer).
      Expose a compact inline dot/tooltip integration (or subtle inline cue beside the Context ring) inside the
      single footer row so zero extra vertical row is created.
    - De-pill-soup the single footer row:
      - Left: quiet/ghost Context ring `[◔ 38% ⌘⇧.]` (with subtle inline cache status cue/tooltip) +
        clean `[••• •E]` button (**remove redundant `⌄` dropdown chevron** next to `•••`).
      - Fold secondary actions (`Draft ⌘S`, `Schedule •H`, `Run next •J`, `Steer ⌘⇧⏎`, `Clear ⌘⇧L`, `Fork •TF`)
        into `[••• •E]` (and the Send split menu) cleanly by default at standard Prompt widths (~360-480px)
        instead of showing 6 bordered pill buttons across the footer, while keeping every keyboard shortcut active!
      - Right: **always-visible subtle disabled `[■ ⌘.]` Stop** (quiet/borderless when idle, danger tone when busy)
        + **original v4 split Send primary button** `[➤ ⌘⏎ | ⌄ ⌥⏎]` where the left primary half submits and the
        joined right `⌄ ⌥⏎` half opens Delivery / Save Draft / Schedule / Steer / Run Next (`props.onForce` or
        unified delivery menu).
  - Keep all `data-composer-action`, `aria-label`, and `usePromptToolbarCommands` shortcuts intact; update
    affected Prompt unit tests cleanly.
verify:
  - nix develop -c bash -c 'bun run typecheck'
  - nix develop -c bash -c 'bun tools/check-ui-boundaries.ts --no-drafts'
  - nix develop -c bash -c 'bun tools/check-structure.ts'
  - nix develop -c just test-web
stop_only_if:
  - A browser conformance fixture outside owned paths requires an interface break that cannot remain backwards-compatible.
executor: codex/sol-6-2-max — High-craft Prompt workbench, toolbar folding, split Send button, and RunConfig strip alignment.
```

```text
id: R3-work-stage-floating-follow-and-zero-reflow
goal: Implement D6, D7 (surface components), and D8: collapse Work Stage pane header
      + work tab strip + reader header into ONE crisp 32px Work Tab Strip per pane,
      convert FollowBar to original v4's floating overlay pill, convert ConnectionNotice /
      AttentionBanner / UpdateBanner / AccountRecoveryStrip to zero-reflow token-styled
      floating surfaces (with mild reconnect in-place on the status bar's LIVE slot),
      and align the bottom status bar to original v4's crisp single-line layout.
owns:
  - web/src/desktop/tiling/DesktopTilingWorkStage.tsx
  - web/src/desktop/tiling/DesktopWorkTabStrip.tsx
  - web/src/desktop/tiling/PaneHeaderChrome.tsx
  - web/src/desktop/tiling/DesktopAgentsGroup.tsx
  - web/src/desktop/reader/DesktopConversationReader.tsx
  - web/src/desktop/attention/DesktopAttentionBanner.tsx
  - web/src/desktop/ConnectionNoticeStrip.tsx
  - web/src/desktop/DesktopConnectionNotice.tsx
  - web/src/desktop/DesktopShellResilienceHost.tsx
  - web/src/desktop/shell/ResilienceSurfaces.tsx
  - web/src/desktop/tiling/DesktopStageStatus.tsx
  - web/src/desktop/DesktopStatusLine.tsx
  - web/src/desktop/DesktopStatusLineView.tsx
  - related unit tests (web/src/desktop/shell/ResilienceSurfaces.test.ts, web/src/desktop/tiling/*.test.ts, web/src/desktop/attention/*.test.ts)
depends_on: [Wave 0 committed on main]
context:
  - docs/desktop-v4-original-realignment-plan-2026-12-07.md (D6, D7, D8, §2 Preserved Principles)
  - docs/design-primitives.md, docs/design-system-spec.md
  - Original v4 reference in Git: `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopWorkTabStrip.tsx`
    and `git show 7b7a9e1b3:storybook/src/stories/Drafts/DesktopConversationReader.tsx`
decided:
  - Single 32px Work Tab Strip per pane (DesktopTilingWorkStage + DesktopWorkTabStrip + PaneHeaderChrome):
    - Remove the separate 36px PaneHeaderChrome row above DesktopWorkTabStrip. Render ONE `uiSize(32)`
      bar per pane combining:
      - Leading `[pane.id]` badge ONLY when `stage.visiblePanes.length > 1` (hidden in single-pane mode).
      - Icon-only Main tab `[ProviderMark •C]` (matching original v4 `WorkTabStrip`, tooltip carries session title).
      - Compact Agents group `[👥 N ▾ •G]` (clean cluster, no heavy text bloat when narrow).
      - Open artifact/plan/review/pinned tabs (elevated active tab tint + subtle border, borderless inactive tabs,
        close `×` only on selected/hover).
      - Trailing controls on the same 32px row: compact `History/Explore` toggle (for session reader panes,
        lifted out of DesktopConversationReader's old in-flow header!), `[⑂ Branches •SB]` when lineage exists,
        `[+ ▾ •WN]` new work tab picker, `[⛶ •WZ]` Zoom pane, and multi-pane `[⇄ •WM]` / `[× •WX]` (plus
        `[↗ •WD]` Detach when viewing a detachable child).
    - Keep `PaneHeaderChrome` exported (or lightweight compatibility wrapper) if any test imports it directly,
      but never render a second header bar in DesktopTilingWorkStage.
  - DesktopConversationReader.tsx:
    - Remove the in-flow `header` bar (`History/Explore` + `Branches`) now that it lives on the single 32px
      Work Tab Strip (or expose a clean prop/slot/context so DesktopWorkTabStrip renders it for active
      session panes with zero extra bar height!).
    - Replace the solid in-flow bottom `FollowBar` with original v4's **floating overlay Follow/Paused pill**
      anchored inside the reader viewport (`position: absolute; bottom: uiSize(10); left: 50%; transform:
      translateX(-50%)` or bottom-right over transcript, `zIndex: 4`, `surface.elevated`, `border.subtle`,
      `shadow.control`, `borderRadius: UI_RADIUS.panel`). Keep pure read-only status (`Paused` / `Following`)
      visually separate from clickable `ChromeAction` (`Latest [G]` / `Pause [F]`). When `reader.cursor` is
      active, swap in place inside the same floating pill to `Message X / Y` + `Copy/Markdown/Fork/Reply/Open`
      actions (0px layout shift).
  - Zero-Reflow ConnectionNotice & Resilience Surfaces:
    - `DesktopConnectionNotice.tsx` + `ConnectionNoticeStrip.tsx`:
      - Mild transient `reconnecting` / `recovered` states stay exclusively in the bottom status bar's fixed
        `● LIVE` slot (do NOT paint a floating strip during brief reconnects!).
      - Persistent `offline` or `fenced` states render a sleek, design-tokenized floating pill using
        `useUiTokens()` (`surface.elevated`, semantic tone border, `shadow.overlay`, `UI_RADIUS.control`) and
        `ChromeAction` (`Retry [•.]` / `Reload [⌘R]`) — **completely eliminating the jarring black-bordered MUI
        `variant="outlined" color="inherit"` `<Button>`**.
    - `DesktopAttentionBanner.tsx`: style as a sleek floating overlay bar/card (`surface.elevated`,
      `border.strong`, `shadow.overlay`, `borderRadius: UI_RADIUS.control`, `maxWidth: uiSize(920)`,
      `width: "100%"`, centered in the shell's floating overlay stack) so both the 32px line and expanded
      Peek card float cleanly with **0px reflow**.
    - `ResilienceSurfaces.tsx` (`DesktopUpdateBanner`, `DesktopAccountRecoveryStrip`): style as sleek
      floating overlay pills/strips (`surface.elevated`, `border.strong`, `shadow.overlay`,
      `borderRadius: UI_RADIUS.control`) matching the floating overlay host (0px reflow). Keep modals
      (`DesktopPriorSendModal`, `DesktopUncertainEffectModal`) and `DesktopEmptyWorkspaceStage` intact.
  - Bottom Status Bar (`DesktopStageStatus.tsx`, `DesktopStatusLine.tsx`, `DesktopStatusLineView.tsx`):
    - Align to original v4's crisp single-line `uiSize(28)` bottom bar:
      - Left: tinted mode badge (`INSERT` green tint / `NORMAL` neutral pill) + `PROMPT` + `PROMPT → MAIN`
        + `GRID:1` (clean typographic spacing, no heavy vertical dividers between every label).
      - Right: compact `QuotaStrip` (**strictly preserve Husky/Antigravity Gemini-only `5h` & `W` rule**!) +
        `[•TU]` + `[Answer •A]` when attention waiting + in-place live sync slot (`● LIVE` green when live,
        morphing cleanly in place to `○ Reconnecting… · Retry [•.]` / `✕ Offline · Retry [•.]` / `Reload [⌘R]`
        with zero horizontal jump) + compact command/shortcut triggers.
  - Respect 800-line file / 150-line function / 40-hook limits and all 6 UI boundary invariants.
verify:
  - nix develop -c bash -c 'bun run typecheck'
  - nix develop -c bash -c 'bun tools/check-ui-boundaries.ts --no-drafts'
  - nix develop -c bash -c 'bun tools/check-structure.ts'
  - nix develop -c just test-web
stop_only_if:
  - A shared controller hook outside owned paths is needed to lift History/Explore projection state into the Work Tab Strip.
executor: codex/sol-6-2-max — Multi-surface Work Stage, floating FollowBar, zero-reflow resilience surfaces, and status bar polish.
```

### Wave 2 — Integration, Browser Visual/Zero-CLS Acceptance & Live Production Deploy (Planner)

1. Verify each Wave 1 branch (`R1`, `R2`, `R3`) on its own diff and test output, then merge sequentially into `/srv/storage/fast0/agent/worktrees/cowboy/new-design-canvas`.
2. Reconcile any cross-surface tests or browser conformance fixtures (`shortcutRegistrationPolicy.test.ts`, `desktopComposerBrowserConformance`, `appSource.test.ts`, `ResilienceSurfaces.test.ts`).
3. Run the full quality gate:
   - `nix develop -c bash -c 'bun run typecheck'`
   - `nix develop -c bash -c 'bun tools/check-ui-boundaries.ts --no-drafts'`
   - `nix develop -c bash -c 'bun tools/check-structure.ts'`
   - `nix develop -c bash -c 'bash tools/check-docs-index.sh'`
   - `nix develop -c just test-web`
   - `nix develop -c just build-web`
4. Run headless Chromium visual & **Zero-Reflow CLS acceptance** against the real built Desktop app (Light & Dark themes, `50%` / `65%` / `100%` global font scales, desktop `1440×900` & `1280×800`, measuring 0 px Prompt/Transcript vertical shift during reconnect/attention overlay mount/unmount).
5. Merge fresh `origin/main`, push `main`, build `.#cowboy-web-release`, and activate Hawk production `cowboy-web` via `/run/current-system/sw/bin/cowboy-release-activate`, verifying `/healthz` and `/version`.
