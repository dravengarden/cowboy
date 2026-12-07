# Desktop Cockpit v4 — Implementation Plan

Status: Approved by owner (2026-12-06). Ready for wave-based delegation via `dispatch-plan`.

- Normative requirements: [`desktop-cockpit-v4-requirements.md`](desktop-cockpit-v4-requirements.md) (P1–P9, L1–L87, N1–N6, T1–T4, Q2–Q4).
- Parity baseline: [`desktop-cockpit-v4-parity.md`](desktop-cockpit-v4-parity.md).
- Keyboard contract: [`../web/src/desktop/FOCUS.md`](../web/src/desktop/FOCUS.md).
- Sub-specs: [`design/color-system.md`](design/color-system.md), [`design/artifact-browser.md`](design/artifact-browser.md), [`design/attention-banner.md`](design/attention-banner.md), [`architecture/extensible-engine-and-ui-system.md`](architecture/extensible-engine-and-ui-system.md).
- Integration branch & worktree: `feat/new-design-canvas` at `/srv/storage/fast0/agent/worktrees/cowboy/new-design-canvas` (merged onto latest `origin/main`).

---

## 1. Goal & Non-Goals

### Goal
Replace Matrix's production Desktop UI (`web/src/desktop/**`, `web/src/SettingsShell.tsx`, desktop chrome in `web/src/app/**`, and desktop boot skeleton) progressively in waves with the approved **Desktop Cockpit v4** design system and interaction contract (L1–L87), preserving 100% production P0/P1 capability parity and passing every repository quality gate (`just check-compact`, `just structure-check`, `just desktop-browser-gate`, `just v4-key-audit`, `just v4-scale-audit`, and `just desktop-perf-profile`).

### Non-Goals (Hard Boundaries)
- **Zero Mobile regressions**: Do NOT alter Mobile navigation, Mobile drawers/swipes (`docs/mobile-spatial-presentation.md`), `MobileComposer`, `MobileSettingsRoutesView`, or iOS CM6 `src/mdlive/*` extensions (`web/src/mdlive/PITFALLS.md`). Mobile redesign is a separate future project.
- **No Claude execution**: Avoid `claude-code/*` presets during execution; route implementation/refactors/wiring/tests to **Codex Sol** (`codex/sol-6-2-medium` default, `codex/sol-6-2-max` for complex multi-file state/concurrency/backend work), and route visual/UX design and auth/account-sensitive UI wiring to **Antigravity Neon** (`antigravity/gemini-neon-high`).
- **Deferred to v4.1**:
  - Ephemeral `BTW` (`␣?`, L18) — omit dead trigger button in v4.0 until backend 1-turn snapshot/promote endpoint exists.
  - Standalone Remote Desktop / DB Explorer stage tiles (L38) — v4.0 enables standalone full-stage mode strictly for real Standalone Drafts.
  - Unbacked Notification controls (`Quiet hours`, `Focus suppression`, separate APNs toggle).
  - Signed Plugin release bumps (`plugins/*/provider.json`, `components/registry.json`) — handled separately via `.agents/skills/release-cowboy-plugin/`.
- **No direct pushes, PR mutations, or Controller deploys from executors**: Integration, combined gates, and deploys happen only at planner wave boundaries.

---

## 2. Locked Decisions (`D-01` – `D-16`)

| ID | Decision | Rationale / Exact Contract |
|---|---|---|
| `D-01` | **Progressive wave cutover on merged `origin/main`** | Evolve production Desktop directly (no parallel `?cockpit=v4` duplicate shell). Each wave merges into `feat/new-design-canvas` and passes gates before the next wave starts. |
| `D-02` | **Backend scope for v4.0** | `BTW` → v4.1; L38 standalone → Standalone Drafts only; L75 Artifact Browser → add read-only workspace artifact tree/file endpoint (`T1.3`); L43 Doc Review annotations → device-local storage keyed by `docPath + revision`; L2 5-layout Tiling + L10 Prompt Target Pin → full v4.0 with `activeSessionId` decoupling + device-local layout persistence; Notifications → real backend capabilities only. |
| `D-03` | **`␣S` unified as Sessions leader group (L84)** | `␣S` opens Sessions group (`␣S1/2/3` views, `␣SS/SZ/SN/SM/SP/SU` actions). Navigator section title remains a clickable view dropdown (`ChoiceMenu appearance="title"`) without hijacking `␣S` into a views-only exclusive layer. |
| `D-04` | **Draven Garden Light contrast matrix (L85)** | `accent.fg`, `text.link`, `keycap.activeFg` enforce ≥4.5:1 across `canvas`, `subtle`, `panel`, `elevated` (and composited `accent.bg`) in `web/src/ui/themes/resolve.ts`. Landed in Wave 0. |
| `D-05` | **Approval keys follow L64** | `␣A` prefix with semantic letters: `Y` allow once, `A` always, `N` no, `C` change course, `X` never, `E` expand read-only row. Delegated child questions live in Run Config Context (`␣TR`) with letter answers. |
| `D-06` | **Shortcut convergence (Q2)** | `␣K` + `⌘⇧P` = Command Palette & global fuzzy search (sessions, docs, commands, `:theme`; drop `:` and bare `s`/`d`); `⌘K`/`⌥K` = Insert/field leader; `␣R` = Rename, `␣TR` = Run Config; `␣B` = Tabs group (`D/O/R/L/A/P/K/U/< >`), `␣ZS` = fold sidebar; `␣Z` = Fold group, `␣UZ` = Stage Zen; `␣␣` = visible-row letter jump (`sessionJump`), falling back to fuzzy picker when unlabeled; tree folds = `za`/`zM`/`zR` + `␣SZ`. |
| `D-07` | **`CacheImpactConfirm` policy (L56)** | Keep `components/provider-sdk` / `plugins/*/provider.json` untouched in v4.0 (avoid triggering signed plugin release digests). Classify options via `web/src/desktop/cacheImpactPolicy.ts` (reads manifest `cache_impact` when present, falls back to conservative `unknown => breaks_cache`), gate warm-cache detection with existing `COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS` / `COLD_RESUME_ADVISORY_MIN_IDLE_MS` from `cacheMetricsApi.ts`, and display cached tokens + warm duration (no hardcoded `$` rates). |
| `D-08` | **P-01 Shell Resilience design first** | Neon (`T0.3`) designs `P-01` (offline/reconnect/`HOLD UNCONFIRMED`/`␣.`, Web/Native update banner `⌘R`, `ProductSessionGuard` `␣TA`, quota-exhausted/parked/uncertain-effect, prior-send decision, empty workspace, read-only system session) in Storybook before `T2.1` wires production. |
| `D-09` | **Settings 8-Section IA (L86)** | `1` Appearance & Reading · `2` Editor & Keys · `3` Notifications · `4` Agents & Skills (includes `CowboyIntegrationSettings`, `ReviewSkillConfigEditor`, `DelegationSkillConfigEditor`, `AgentTools`, `ContextRollover`, `Superagent`; removes standalone "Prefer Sol" toggle) · `5` Providers & Accounts · `6` Machines & Placement · `7` Usage & Quotas (shared rate-limited service data & loading status; Claude OVH-only invariant preserved) · `8` Account, Security & Diagnostics (Passkeys, Capacity, Devices, 3-scope Sign-out, Experiments, Runtime Metrics/About, Session Maintenance, Telemetry Binding, Code Buffers). |
| `D-10` | **Settings operational panel wrapping** | Reuse production operational controllers/panels inside v4 L55/L77 Sticky Stack two-level cards rather than rewriting complex OAuth/Passkey/Rollout state machines from scratch. |
| `D-11` | **Full P0 + P1 parity in v4.0** | Include Explore Mode (`V`/`P`/`[`/`]`/`N`), `LineageBranchSwitcher` (`␣SB`), `EditorExtensionsDialog` (`␣X`), `UndoHistorySheet` (`␣SU`), Organize by Project (`␣SP`), Sidebar `o` reorder & `⇧J/K`, Automations takeover/bulk-trash, Standalone Draft `␣H/E/UW`, 3.5px alignment fix, and clean `UI_FONT_WEIGHT` ladder. |
| `D-12` | **Boot skeleton parity** | Any Desktop shell layout change updates both `web/index.html` and `web/src/BootSkeleton.tsx` together and keeps `bootSnapshot.test.ts` + `signalBootReady()` green. |
| `D-13` | **Single keyboard/focus architecture** | Merge L82 invariants (`desktopKeyOwnership` single leader dispatcher, canonical `data-desktop-claims`, `[data-ui-exclusive-layer]`, `KeyLayerGate`/`KeyClaim`/`KeyScope`, `LeaderSpotlight`, browser chord passthrough) directly into production `web/src/desktop/commands/*` on top of `keyIntent.ts` (IME 50ms + `Process`/229). Never run two competing window key routers. |
| `D-14` | **Hard repo engineering gates** | Zero violations in `bun tools/check-ui-boundaries.ts` (no runtime `store`/`api`/`fetch` in `.tsx`), `bun tools/check-structure.ts` (≤800 lines/file, ≤150 lines/fn, ≤40 hooks/component — decompose large draft files when moving to `web/src/`), `colorGuard.test.ts`, and `bash tools/check-docs-index.sh`. Never run `biome format --write` on 4-space `web/src/App.tsx`. Preserve `SessionRowMemo` perf and client OTel fixtures. |
| `D-15` | **Draft cleanup at Wave 5** | Keep `storybook/src/stories/Drafts/` intact as visual reference until Wave 5 verifies real `<DesktopApp />` (`CowboyLiveApp`) against `v4-key-audit` + `v4-scale-audit`, then remove obsolete drafts in `T5.2`. |
| `D-16` | **Executor routing & refusal guard** | Never route UI/UX design or auth/passkey/OAuth/revocation surfaces to GPT 6.2 (`sol-*`); route those to `antigravity/gemini-neon-high`. All Sol briefs use plain local engineering terminology. Parallelism capped at 3 active executors. |

---

## 3. Repository Gate & Cross-Cutting Rules (Mandatory for Every Task)

- Run all tools inside the pinned Nix dev shell (`export PATH="/run/current-system/sw/bin:/nix/var/nix/profiles/default/bin:$PATH"; nix develop -c ...`).
- Web unit/type/boundary/structure gate (minimum per frontend task):
  ```bash
  nix develop -c bash -c 'cd web && bun run typecheck && bun test src && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
  ```
- Storybook typecheck when touching `storybook/`:
  ```bash
  nix develop -c bash -c 'cd storybook && ../node_modules/.bin/tsc --noEmit'
  ```
- Docs gate whenever adding/renaming docs:
  ```bash
  bash tools/check-docs-index.sh
  ```
- Rust gate when touching Rust (`T1.3`):
  ```bash
  nix develop -c just test-rust-filter <filter> && nix develop -c just clippy
  ```
- Combined wave gate (run by planner after integrating each wave):
  `nix develop -c just check-compact` (must exit `0`; exit `75` means retry, never pass).

---

## 4. Wave & Orthogonal Task Breakdown

### Wave 1 — Foundation Cleanup, Keyboard/Stage Core, Design Closure & Artifact API
Wave 1A launches 3 parallel disjoint tasks (`T1.1`, `T1.2`, `T0.3`); `T1.3` launches as soon as the first slot frees.

```text
id: T1.1
goal: Fix all 3 ui-layer-direction violations and all 10 check-structure.ts offenders in web/src/ui/ so the design system layer passes every mechanical gate cleanly.
owns:
  - web/src/ui/primitives/KeyScope.tsx
  - web/src/ui/workbench/**
  - storybook/src/stories/Drafts/DesktopSurfaceContent.tsx (only if DraftEditor prop injection updates call site)
depends_on: []
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (this file)
  - tools/check-ui-boundaries.ts
  - tools/check-structure.ts
  - web/src/imeKey.ts (reference for self-contained IME key predicate)
decided:
  - In web/src/ui/primitives/KeyScope.tsx, remove the upward import of ../../imeKey by defining a small local L1 IME key helper (matching isImeKeyEvent semantics: isComposing, keyCode===229, native text-service keys).
  - In web/src/ui/workbench/DraftEditor.tsx, remove upward imports of ../../cmTheme and ../../composerExtensions by accepting optional injected editorExtensions / editorTheme props (falling back to @codemirror/lang-markdown) and passing them from callers (storybook/src/stories/Drafts/DesktopSurfaceContent.tsx).
  - Split oversized functions/files in web/src/ui/workbench/ without altering rendered DOM, keyboard behavior, or public exports from web/src/ui/workbench/index.ts:
    CacheImpact.tsx::CacheImpactConfirm (170), ChoiceMenu.tsx::ChoiceMenu (293), Decision.tsx::Decision (155), DraftEditor.tsx::DraftEditor (255), FuzzyPicker.tsx (1222 lines + FuzzyPickerPreview 180), QuotaStrip.tsx::CompactQuotaButton (159), TabStrip.tsx::TabStripTab (186) & TabStrip (158), WorkbenchDock.tsx::TacticalRow (157).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/ui && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
  - nix develop -c bash -c 'cd storybook && ../node_modules/.bin/tsc --noEmit'
stop_only_if:
  - A workbench primitive requires changing a public prop signature exported from web/src/ui/index.ts that breaks existing production consumers outside owned paths.
executor: codex/sol-6-2-medium — pure mechanical decomposition and downward-import remediation with zero visual changes.
```

```text
id: T1.2
goal: Fuse Cockpit v4 L82 keyboard ownership, KeyClaim/KeyLayerGate, LeaderSpotlight, and Q2 shortcut convergence into production web/src/desktop/commands/*, and build the device-local multi-session Tiling/Jumplist/Prompt-Target-Pin store with the 4 anti-misdelivery send guards.
owns:
  - web/src/desktop/commands/**
  - web/src/desktop/stage/** (new directory for tiling layout, jumplist, prompt target binding, and send-capture guard)
  - web/src/desktop/cacheImpactPolicy.ts (new, D-07)
  - web/src/desktop/cacheImpactPolicy.test.ts (new)
  - web/src/desktop/DesktopWorkspaceController.tsx
  - web/src/desktop/desktopFocusPrimitives.ts
  - web/src/desktop/desktopFocusResolution.ts
  - web/src/desktop/workspaceTabs.ts
  - web/src/desktop/sessionVisits.ts
depends_on: []
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (D-03, D-05, D-06, D-07, D-13)
  - docs/desktop-cockpit-v4-requirements.md (L2, L10, L56, L64, L67, L70, L72, L74, L78, L81, L82, L84)
  - web/src/desktop/FOCUS.md
  - storybook/src/stories/Drafts/desktopKeyOwnership.ts (reference to absorb, do not modify)
  - storybook/src/stories/Drafts/useLeaderSpotlightState.ts (reference)
  - web/src/cacheMetricsApi.ts (COLD_RESUME_ADVISORY_* constants)
decided:
  - Keep production keyIntent.ts (50ms IME composition + Process/229) as the single key classification base; absorb canonicalKeyName, desktopClaims, shared isBrowserChord (exempting INTENTIONAL_CHROME_VIM_OVERRIDES on non-macOS Normal), layerAbove, [data-ui-exclusive-layer], leader-disarm event, and LeaderSpotlight state into web/src/desktop/commands/.
  - Enforce Q2/D-03/D-05/D-06 in shortcutCatalog.ts & workspaceShortcuts.ts: ␣K + ⌘⇧P palette/fuzzy search, ␣R rename, ␣TR run config, ␣B tabs group, ␣ZS fold sidebar, ␣Z fold group, ␣UZ stage zen, ␣UT theme picker, ␣S sessions group (␣S1/2/3 views + SS/SZ/SN/SM/SP/SU), ␣A approvals (Y/A/N/C/X/E), ␣WT prompt target, ␣WL1-5 layout, ␣WM/WD/WX/WZ/WN/WP pane actions.
  - Build web/src/desktop/stage/ (pure .ts stores + unit tests):
    1) tilingStore.ts: presets 1 | 1x2 | 2x1 | 1+2 | 2x2, pane slots [1..4], zoom (␣WZ), stage zen (␣UZ) with prior chrome restoration, narrow-window fitSidePanes keeping Work Stage >= 360 design px, persisted to localStorage (device-local).
    2) promptTargetStore.ts: Follow-Last-Writable + Pin Lock (␣WT + P), atomic draft/attachment/caret swap helper, pre-await send capture envelope (sessionId, draftRevision, deliveryMode, cmid), explicit sibling action target resolver (zero sessions[0] fallback).
    3) jumplistStore.ts: Vim jumplist entries (sessionId, paneId, scrollTop, itemId), push/back/forward (Ctrl+- / Ctrl+Shift+- on macOS; Alt+- / Alt+Shift+- elsewhere), auto-return armed state cancelled on manual navigation.
  - Build web/src/desktop/cacheImpactPolicy.ts (D-07): classify option changes (reads manifest cache_impact when present, conservative unknown => breaks_cache), warm-cache check using COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS & COLD_RESUME_ADVISORY_MIN_IDLE_MS, formatted token + warm-age summary (no hardcoded dollar rates).
  - Strictly obey <=800 lines/file, <=150 lines/fn, <=40 hooks, and zero runtime store/api/fetch imports in .tsx files.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Merging desktopKeyOwnership into DesktopCommandProvider breaks an existing mobile-shared import outside web/src/desktop/.
executor: codex/sol-6-2-max — subtle multi-file keyboard/IME/focus state machine and concurrency-safe send-target decoupling.
```

```text
id: T0.3
goal: Design P-01 Shell Resilience and P-02 Settings 8-Section visual specs/Storybook scenes in Cockpit v4 language so Wave 2 and Wave 4 executors have pixel-exact visual contracts.
owns:
  - storybook/src/stories/Drafts/DesktopShellResilience.stories.tsx (new)
  - storybook/src/stories/Drafts/DesktopShellResilience.tsx (new)
  - storybook/src/stories/Drafts/DesktopSettingsCenter.tsx (update to 8-Section IA per L86, add P-02 cards)
  - storybook-canvas.jsonc (if adding Shell Resilience board)
  - docs/design/shell-resilience.md (new, linked in docs/INDEX.md)
  - docs/INDEX.md
depends_on: []
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (D-08, D-09, D-10)
  - docs/desktop-cockpit-v4-requirements.md (L45–L86)
  - docs/design/attention-banner.md
  - docs/design/color-system.md
  - web/src/desktop/DesktopConnectionNotice.tsx
  - web/src/auth/ProductSessionGuard.tsx
  - web/src/PriorSendDecisionSheet.tsx
  - web/src/integration/CowboyIntegrationSettings.tsx
decided:
  - Use strictly web/src/ui/ tokens, UI_TYPE, UI_FONT_WEIGHT, ChromeAction, Notice, Overlay, ModalLayer, CloseAction (no color literals, no edge stripes, no corner keycaps).
  - Cover all 6 P-01 states: offline/reconnecting/stale-authority/HOLD UNCONFIRMED + ␣. retry; Web/Native update countdown banner (⌘R); ProductSessionGuard lock (␣TA); quota-exhausted / Account Parked / Uncertain Effect recovery; Prior-Send decision modal; Empty workspace (0 sessions) + read-only system session.
  - Reorganize DesktopSettingsCenter.tsx to the exact 8-Section IA (L86): remove standalone "Prefer Sol" toggle, remove unbacked notification toggles (Quiet hours/Focus suppression/APNs), add Section 4 Agents & Skills (Matrix Skills, ReviewSkillConfig, DelegationSkillConfig, AgentTools, ContextRollover, Superagent) and Section 8 Diagnostics sub-cards (Runtime metrics/About, Session Maintenance, Telemetry Binding, Code Buffers, Experiments).
verify:
  - nix develop -c bash -c 'cd storybook && ../node_modules/.bin/tsc --noEmit && cd .. && bash tools/check-docs-index.sh'
stop_only_if:
  - A P-01 or P-02 state contradicts an existing Decided L-row in docs/desktop-cockpit-v4-requirements.md.
executor: antigravity/gemini-neon-high — visual/UX/UI design task (P7 forbids GPT/Sol from UI design).
```

```text
id: T1.3
goal: Add read-only Workspace Artifact Directory API (tree listing and file read) for L75 Artifact Browser, strictly confined to the session's workspace/work-item directory, plus TypeScript client API.
owns:
  - components/server-routes/src/lib.rs (register 2 read-only routes)
  - components/server-runtime/src/server/artifact_browser.rs (new)
  - components/server-runtime/src/server/artifact_browser/tests.rs (new, or inline #[cfg(test)])
  - components/server-runtime/src/server/mod.rs (wire module)
  - web/src/api/artifactBrowserApi.ts (new)
  - web/src/api/artifactBrowserApi.test.ts (new)
depends_on: []
context:
  - docs/design/artifact-browser.md (L75 data needs: directory listing with kind/size/mtime, file read for md/ts/json/log/diff/image/binary, missing-file status, >200 files metadata)
  - components/server-routes/src/lib.rs
  - components/server-runtime/src/server/code.rs (or existing workspace file read handler for machine-confined path resolution patterns)
  - web/src/api/httpClient.ts
decided:
  - Routes:
    1) GET /api/sessions/{id}/artifacts/tree?root=<relative_path> -> returns { root, entries: [{ path, name, kind: "dir"|"file", size, mtime_ms, mime_hint }], truncated, total_count }.
    2) GET /api/sessions/{id}/artifacts/file?path=<relative_path>&max_bytes=<cap> -> returns file metadata + UTF-8 text or base64/binary marker (rejecting paths escaping the session's workspace root; canonicalize and check symlink containment; read-only).
  - Reuse existing session workspace & machine file-read path (do not introduce new unverified filesystem access outside session workspace scope; do not modify signed plugin packages or components/registry.json).
  - Keep web/src/api/artifactBrowserApi.ts pure Layer 0 (zero react/@mui/store imports).
verify:
  - nix develop -c just test-rust-filter artifact_browser
  - nix develop -c just clippy
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/api/artifactBrowserApi.test.ts && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Reading files on a remote Machine requires a Machine wire protocol version bump beyond current protocol 70 (if so, report needs_context with the exact existing Machine RPCs available).
executor: codex/sol-6-2-max — Rust server route + path containment + machine workspace read integration.
```

---

### Wave 2 — Production Shell Chrome, Sidebar Navigator v4, Attention Banner & Approval Dock v4
Starts after Wave 1 (`T1.1`, `T1.2`, `T0.3`, `T1.3`) integrates and passes `just check-compact`. All 3 tasks run in parallel with disjoint `owns`.

```text
id: T2.1
goal: Migrate Desktop top tab strip, status line, quota strip, shell resilience surfaces (P-01), and boot skeleton to Cockpit v4 while preserving zero Mobile regressions and shared rate-limited usage data.
owns:
  - web/index.html (Desktop skeleton only — keep pre-module recovery guard & Mobile untouched)
  - web/src/BootSkeleton.tsx (keep bootSnapshot.test.ts exact match)
  - web/src/desktop/DesktopTabStrip.tsx
  - web/src/desktop/DesktopTabStripMenus.tsx
  - web/src/desktop/DesktopTabOverflowButton.tsx
  - web/src/desktop/DesktopStatusLine.tsx
  - web/src/desktop/DesktopStatusLineView.tsx
  - web/src/desktop/DesktopProviderUsage.tsx
  - web/src/desktop/DesktopConnectionNotice.tsx
  - web/src/desktop/ConnectionNoticeStrip.tsx
  - web/src/desktop/DesktopShellResilienceHost.tsx (new: Web/Native update banner ⌘R, parked/uncertain/prior-send/empty/read-only banners using T0.3 spec)
  - web/src/desktop/useDesktopShellChromeController.ts (new Layer 2 controller)
depends_on: [T1.1, T1.2, T0.3]
context:
  - docs/design/shell-resilience.md (from T0.3)
  - storybook/src/stories/Drafts/DesktopTopTabStrip.tsx
  - storybook/src/stories/Drafts/DesktopShellResilience.tsx
  - web/src/ui/workbench/TabStrip.tsx, QuotaStrip.tsx, ChromeBar.tsx
  - web/src/bootSnapshot.test.ts
  - web/src/desktop/DesktopApp.tsx
decided:
  - Top tabs: ␣1–␣9, ␣0 (L21), full ␣B group (D/O/R/L/A/P/K/U/< >), × only on selected closable tab (L4), preview italic tab, pinned tabs.
  - StatusLine: QuotaStrip (L52, vendor brand first, reset times shed gracefully, shares existing Service usage store & loading state — ZERO new upstream polling), mode/pane segments, Leader chip [⌨ ␣].
  - Keep ProductSessionGuard auth logic strictly untouched; only mount its existing trigger/guard slot (␣TA) in the v4 chrome header/banner without rewriting auth internals.
  - Update both index.html and BootSkeleton.tsx identically so bootSnapshot.test.ts passes.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/bootSnapshot.test.ts src/desktop && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Wiring ProductSessionGuard requires modifying src/auth/* internals.
executor: codex/sol-6-2-medium — well-specified chrome migration using existing L2 workbench primitives and T0.3 design.
```

```text
id: T2.2
goal: Migrate Desktop Sidebar Navigator to Cockpit v4 (Workspace/Automations/Trash views, full Create form, Folder Defaults, Move Pick across sidebar & tabs, Trash/Restore/Undo/Organize, Reorder, Letter Jump ␣␣, Session Info & per-session mute).
owns:
  - web/src/desktop/DesktopSessionsRail.tsx
  - web/src/desktop/DesktopSidebarAction.tsx
  - web/src/desktop/sessionsRailGroups.ts
  - web/src/desktop/useDesktopSessionActions.tsx
  - web/src/desktop/sidebar/** (new decomposed v4 sidebar views, Create modal, FolderDefaults, MovePick, Trash/Undo, SessionInfo, Layer 2 controller)
  - web/src/desktop/commands/DesktopRecentDialog.tsx
depends_on: [T1.1, T1.2]
context:
  - docs/desktop-cockpit-v4-requirements.md (L12–L14, L23, L31, L36–L37, L40–L41, L54, L62, L65, L84)
  - storybook/src/stories/Drafts/DesktopWorkspaceSidebar.tsx, DesktopCreateSession.tsx, DesktopFolderDefaults.tsx, DesktopMovePick.tsx, DesktopRecent.tsx, useDesktopSidebarFlows.tsx
  - web/src/SessionList.tsx, WorkspacePicker.tsx, FolderDefaultsSheet.tsx, SessionTrashSheets.tsx, UndoHistorySheet.tsx
decided:
  - Preserve SessionRowMemo identity memoization so live sessions frames do not re-render unchanged rows.
  - Full production parity: Create form includes real Provider/Model/Account/Machine/Workspace selectors (honoring claude-code=ovh fail-closed placement), Folder Defaults includes runtime_machine/review_directory/auto-file project, Trash includes DeleteFolderToTrash checklist & TrashItemDetails, Undo History (␣SU), Organize by Project (␣SP), Order mode (o) & cross-folder ⇧J/K, visible-row letter jump (␣␣, '), Move Pick spanning folders and tab gaps (M / ␣SM), Session Info & per-session mute, Automations takeover/bulk-trash.
  - Fix 3.5px folder/row alignment; zero edge stripes (L9); micro-badges right-aligned glyphs (L12); all deletes require L65 confirm modal.
  - Every new file <=800 lines, function <=150 lines, hooks <=40; zero runtime store/api imports in .tsx.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop src/trashModel.test.ts src/sessionDelete.test.ts && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Existing session folder/trash store actions lack an operation needed by Move Pick tab-gap drops.
executor: codex/sol-6-2-medium — clear spec from audited v4 drafts + existing production controllers.
```

```text
id: T2.3
goal: Implement production Attention Banner with jump-and-return (L78) and Cockpit v4 Approval Dock (L71) covering tool approvals, ElicitationFields, CallApprovalOverlay, CallCleanup, and Delegated Questions letter answers.
owns:
  - web/src/desktop/DesktopApprovalDock.tsx
  - web/src/desktop/DesktopApprovalDockView.tsx
  - web/src/desktop/DesktopApprovalCommands.tsx
  - web/src/desktop/DesktopApprovalCommands.test.ts
  - web/src/desktop/attention/** (new: DesktopAttentionBanner, Peek card, snooze store, useDesktopAttentionController, jump-and-return coordinator, Elicitation/CallApproval/CallCleanup/Delegated adapters)
depends_on: [T1.1, T1.2]
context:
  - docs/design/attention-banner.md (L78)
  - docs/desktop-cockpit-v4-requirements.md (L64, L71, L78, L81)
  - storybook/src/stories/Drafts/DesktopAttentionBanner.tsx, desktopAttention.ts, attentionReturn.ts, DesktopApprovalDockDraft.tsx, DesktopDelegationPanel.tsx
  - web/src/PermissionOverlay.tsx, ElicitationFields.tsx, CallApprovalOverlay.tsx, CallCleanup.tsx, delegation/DelegatedInputsStrip.tsx, delegation/DelegatedQuestionSheet.tsx
decided:
  - Single-draw invariant (L78): requests for a session currently visible in any stage pane render ONLY in that pane's dock; requests from any other session/child render ONLY in the single top Attention Banner (never foreign requests in the wrong dock).
  - ␣A targets oldest waiting request (or current banner item after ␣AJ/␣AK); Peek expands in place; ␣AG pushes jumplist origin and auto-returns after answer (respecting "After answering elsewhere" setting, cancelled on manual navigation); ␣AZ snoozes 10 min (still counted in status bar).
  - Risk tiers (L71): Read-only = compact single row with ␣AE unfold; Writes = warning card; Production = error card; unknown risk defaults to Writes.
  - Answer keys (L64): ␣AY allow once, ␣AA always, ␣AN no, ␣AC change course (expands inline text field, ⌘↵ send, Esc back), ␣AX never. Never borrow ␣1–␣9 tab digits.
  - Support full production ElicitationFields (radio/checkbox/text/secret/URL/countdown), CallApprovalOverlay, CallCleanup multi-select, and letter answers for Delegated Questions (reachable via ␣TR Context pane).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop/DesktopApprovalCommands.test.ts src/desktop/attention && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Production permission/call-approval stores do not expose the originating sessionId needed to enforce the single-draw invariant.
executor: codex/sol-6-2-max — cross-session state machine (dock vs banner routing, snooze, jumplist auto-return, 4 request kinds).
```

---

### Wave 3 — Core Workbench: Tiling Stage & Agents Group, Prompt Workbench v4, Conversation Reader v4
Starts after Wave 2 integrates and passes `just check-compact`. All 3 tasks run in parallel with disjoint `owns`.

```text
id: T3.1
goal: Upgrade DesktopWorkspace into the Cockpit v4 Tiling Work Stage (5 layouts, pane headers, Zoom/Zen, Work Tab Strip, Agents Group L53, Prompt Target Pin L10, Standalone Draft full-stage L38).
owns:
  - web/src/desktop/DesktopWorkspace.tsx
  - web/src/desktop/DesktopPaneCollapse.tsx
  - web/src/desktop/DesktopPanel.tsx
  - web/src/desktop/DesktopSplitterHint.tsx
  - web/src/desktop/DesktopTopBar.tsx (or DesktopTopBarSessionActions / DesktopTopBarControls if present)
  - web/src/desktop/DesktopGlobalActions.tsx
  - web/src/desktop/tiling/** (new: DesktopTilingWorkStage, DesktopWorkTabStrip, DesktopAgentsGroup, PaneHeaderChrome, useDesktopStageController)
  - web/src/app/AppMainPaneBody.tsx (Desktop branch wiring only — zero Mobile branch changes)
  - web/src/app/AppTopBar.tsx (Desktop branch only)
depends_on: [T1.2, T2.1, T2.2, T2.3]
context:
  - docs/desktop-cockpit-v4-requirements.md (L2, L3, L7, L10, L16, L20, L22, L25, L32, L33, L38, L53, L68, L82)
  - docs/architecture/extensible-engine-and-ui-system.md (§2.1, §2.2)
  - storybook/src/stories/Drafts/DesktopTilingWorkStage.tsx, DesktopWorkTabStrip.tsx, DesktopAgentsGroup.tsx
  - web/src/api/sessionDetachApi.ts
  - web/src/tasks/DesktopTasksView.tsx
decided:
  - 5 tiling presets (␣WL1–5): single, 1x2, 2x1, 1+2, 2x2; narrow-window auto-fold guarantees Work Stage >= 360 design px (L82).
  - Work-pane tab strip (L53): Main | Agents ▾ n | artifact/doc/review tabs; Agents aggregates forks, background tasks, managed calls, reviews, delegations (␣G menu, [g/]g step, P pin to own tab / ␣GP return, X clear finished, Detach calls POST /api/sessions/:id/sidebar-detach).
  - Prompt Target chip (␣WT, L10) shown when >1 writable target exists; pin = warning tint + lock glyph; status line reflects PROMPT -> TARGET (PIN).
  - Standalone Draft (L38) takes full stage with no Prompt pane and status line STANDALONE.
  - Do NOT modify any Mobile JSX branch in AppMainPaneBody.tsx or AppTopBar.tsx.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop src/app && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - AppMainPaneBody.tsx cannot isolate Desktop v4 stage mounting without risking Mobile layout/swipe state.
executor: codex/sol-6-2-max — multi-pane stage orchestration, Agents aggregation, and Desktop/Mobile AppMainPaneBody seam.
```

```text
id: T3.2
goal: Migrate Desktop Prompt Workbench to Cockpit v4 while preserving real CM6 mdlive + Vim editing, Queue/Drafts/Plan companion tabs, Send/Steer split (L73), Slash/File/Attachments/Schedule, and L65 interrupt confirmations.
owns:
  - web/src/desktop/DesktopPromptWorkbench.tsx
  - web/src/desktop/DesktopPromptWorkbenchHelpers.tsx
  - web/src/desktop/DesktopComposer.tsx
  - web/src/desktop/DesktopComposerToolbar.tsx
  - web/src/desktop/DesktopEditorFormatRow.tsx
  - web/src/desktop/DesktopPromptBufferBar.tsx
  - web/src/desktop/DesktopPromptCompanionRail.tsx
  - web/src/desktop/DesktopPendingBufferEditor.tsx
  - web/src/desktop/DesktopPendingListChrome.tsx
  - web/src/desktop/DesktopConversationControls.tsx
  - web/src/desktop/prompt/** (new decomposed v4 PromptControls, PromptPopovers, QueueList, SlashPicker, ConfirmModals, useDesktopPromptController)
depends_on: [T1.2, T2.3]
context:
  - docs/desktop-cockpit-v4-requirements.md (L15, L17, L27, L29, L30, L35, L63, L65, L73, L79)
  - web/src/mdlive/PITFALLS.md (READ ONLY — DO NOT MODIFY web/src/mdlive/* or shared iOS CM6 extensions)
  - storybook/src/stories/Drafts/DesktopPromptPane.tsx, DesktopPromptControls.tsx, DesktopPromptPopovers.tsx, DesktopQueueList.tsx, DesktopSlashPicker.tsx
  - web/src/ComposerEditor.tsx, PendingPanel.tsx, ScheduleSheet.tsx, ProtectedImageLightbox.tsx
decided:
  - Mount the REAL production ComposerEditor (CM6 mdlive + Vim + IME + formatting chords) inside the v4 Prompt chrome — never replace with a plain textarea. Keep the formatting bar in its original look with NO keycaps (L63).
  - Send is always paper plane on ⌘↵ (queues while turn runs); Steer is quiet neutral merge-glyph button on ⌘⇧↵ shown only while a turn runs (L73). Stop (⌘.), Clear (⌘⇧L), Compact (⌘⇧.), Discard draft/queued edit ALL open L65/L79 confirm modals (header × Esc only, no footer Cancel, repeat chord confirms).
  - Companion tabs on one row: [☑ n/m ␣L] [⊞ n ␣Q] [✎ n ␣D] with symmetric toggle (L17/L30); full Queue ordered edit/recall (Up/K, [q/]q, ZZ/ZQ, ⇧J/K, hold/release/retry, ␣TP pause/resume).
  - Wire Slash/Skills (␣/, preserving /cowboy:<skill> dedup), Reference/Attach file picker (␣F), inline image paste/lightbox/delete, Schedule (␣H/␣J), Fork (␣TF), offeredPrompt prediction, and pre-await send capture from T1.2.
  - Omit BTW (␣?) button in v4.0 (D-02a).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop src/pending src/composer && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Any desired Prompt behavior would require editing web/src/mdlive/* or shared Mobile composer files.
executor: codex/sol-6-2-max — intricate CM6/Vim/Queue/Pending/Send-guard state integration.
```

```text
id: T3.3
goal: Align Desktop Conversation Reader, Transcript blocks, Widgets, Follow/Held pin bar (L83), Explore mode, LineageBranchSwitcher, and Q3/Q4 visual cleanup with Cockpit v4.
owns:
  - web/src/desktop/transcriptYank.ts
  - web/src/desktop/reader/** (new: DesktopConversationReader, FollowBar L83, MessageCursorBar L69, DesktopToolInspectorModal, useDesktopReaderController)
  - web/src/explore/ExploreSurface.tsx (Q3 edge-stripe removal only — keep Mobile safe)
  - web/src/pending/OptimisticDraftRowView.tsx (Q3 edge-stripe removal)
  - web/src/Transcript.tsx (Desktop reader token/Q4 alignment if needed — preserve Mobile swipe performance!)
  - web/src/ThoughtCard.tsx (Q4 FirstLineGlyph alignment)
  - web/src/LineageBranchSwitcher.tsx
depends_on: [T1.1, T1.2]
context:
  - docs/desktop-cockpit-v4-requirements.md (L9, L46, L69, L80, L83, T1–T4, Q3, Q4)
  - storybook/src/stories/Drafts/DesktopConversationReader.tsx, DesktopTranscriptRows.tsx, DesktopTranscriptStates.tsx, DesktopToolInspectorModal.tsx, RealTranscriptFeed.tsx, RedesignedTranscriptParts.tsx
  - web/src/widgets/WidgetRenderer.tsx, web/src/ToolDetailsBrowser.tsx
decided:
  - Reuse real production Transcript & WidgetRenderer (all 8 widget kinds intact) inside the v4 ReaderViewport; prose uses Reading font at UI_TYPE.lg / line-height 1.6 (L80), UI controls use UI_FONT_FAMILY.ui, code uses mono.
  - Follow bar strictly obeys L83: Following (anchor glyph) + [Stay here F] (pin icon) / Held · n new (pin glyph) + [Latest G] (↓). NEVER use ⏸ or a spinner.
  - Message cursor bar (L69): Message n / N + y/Y/B/L/o in floating bar without overlapping bubbles; gg/G and Ctrl+D/U/F/B paging everywhere.
  - Wire Explore mode (V, P, [/], N) and interactive LineageBranchSwitcher (␣SB).
  - Clean Q3 legacy edge-stripes (replace inset 3px stripes with L9 tinted surface + hairline + glyph) and Q4 ThoughtCard 3.5px FirstLineGlyph offset. Never add transforms/drop-shadows in Mobile swipe paths.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop src/explore src/widgets && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Q3/Q4 edits to Transcript.tsx or mdlive CSS would touch iOS CM6 behavior in web/src/mdlive/.
executor: codex/sol-6-2-medium — targeted reader chrome, L69/L80/L83 alignment, and Q3/Q4 cleanup.
```

---

### Wave 4 — Run Config, Settings Center (8-Section), Code Review v4, Artifact/Doc/Draft Surfaces
Starts after Wave 3 integrates and passes `just check-compact`. Wave 4A runs `T4.1`, `T4.2a`, `T4.3` in parallel; Wave 4B runs `T4.2b` (Neon) + `T4.4` (Sol Medium).

```text
id: T4.1
goal: Migrate Run Configuration modal (␣TR) to Cockpit v4 with CacheImpactConfirm (L56), SessionAccountControl, PromptCache/Rollover, Superagent scope, Delegated Questions panel, and full Replace/Fork workflow.
owns:
  - web/src/desktop/RunConfigurationDialog.tsx
  - web/src/desktop/RunConfigurationDialogView.tsx
  - web/src/desktop/RunConfigControls.tsx
  - web/src/desktop/runConfigNavigation.ts
  - web/src/desktop/runConfigKeyboard.ts
  - web/src/desktop/runConfigOptions.ts
  - web/src/desktop/runConfig/** (new decomposed Agent/Tools/Context panes, CacheImpactConfirm wiring, Replace/Fork pane, DelegatedQuestions letter-answer pane)
depends_on: [T1.1, T1.2, T2.3]
context:
  - docs/desktop-cockpit-v4-requirements.md (L56, L64, L79)
  - web/src/desktop/FOCUS.md ("Run configuration")
  - storybook/src/stories/Drafts/DesktopRunConfigModal.tsx, DesktopDelegationPanel.tsx
  - web/src/desktop/cacheImpactPolicy.ts (from T1.2)
  - web/src/SessionAccountControl.tsx, SessionPromptCacheCard.tsx, ContextRolloverSettings.tsx, SuperagentSettings.tsx, ForkPointPicker.tsx, ForkConfiguration.tsx, AgentToolsPanel.tsx, SessionContextPicker.tsx
decided:
  - Preserve full Run Config keyboard grammar (J/K, H/L, [/], Ctrl+H/L, gg/G, 1–9 presets, A/M/E/C/F/P mnemonics, ⌘↵ apply / ⌘⇧↵ fork, double-Esc dirty guard).
  - Every cache-impacting option shows CacheImpactMark (⚡); applying a cache-breaking draft on a warm session opens CacheImpactConfirm (L56, ⌘↵ apply / ⇧↵ fork keeping cache / Esc cancel).
  - Context pane hosts Link sessions tree, Replace/Fork form, and Delegated Questions with letter answers (L64; ␣TR opens straight to Context when delegated questions are waiting).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop/runConfig* src/sessionCacheUi.test.ts && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - SessionAccountControl requires modifying Provider OAuth/account credential storage.
executor: codex/sol-6-2-medium — complete spec from FOCUS.md, audited draft, and existing production sub-panels.
```

```text
id: T4.2a
goal: Build Desktop Settings Center v4 shell (L55/L77 Sticky Stack, 8-Section navigation, search /, 1–8, J/K, H/L, u reset), Theme Picker (␣UT, L60), and migrate Sections 1–4, 6, 7 plus Diagnostics sub-cards.
owns:
  - web/src/SettingsShell.tsx (Desktop branch only — keep MobileSettingsRoutesView untouched!)
  - web/src/settings/DesktopSettingsPrimitives.tsx
  - web/src/settings/SettingsDesktopShortcutBar.tsx
  - web/src/settings/v4/** (new: SettingsCenterShell, StickyStack, ThemePickerModal ␣UT, Section1Appearance, Section2EditorKeys, Section3Notifications, Section4AgentsSkills, Section6Machines, Section7UsageQuotas, Section8DiagnosticsCards, useDesktopSettingsController)
  - web/src/desktop/controlCenterTabs.ts
depends_on: [T0.3, T1.1, T1.2]
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (D-09, D-10)
  - docs/desktop-cockpit-v4-requirements.md (L49, L55, L58–L60, L76, L77, L86)
  - storybook/src/stories/Drafts/DesktopSettingsCenter.tsx (updated by T0.3), DesktopThemePicker.tsx, DesktopSettingsCards.tsx
  - web/src/integration/CowboyIntegrationSettings.tsx, ReviewSkillConfigEditor.tsx, DelegationSkillConfigEditor.tsx
  - web/src/AgentToolsPanel.tsx, SuperagentSettings.tsx, ContextRolloverPreferencesSection.tsx, NotificationSettings.tsx, settings/SettingsMachinesPanel.tsx, InfoSheet.tsx, UsageLogs.tsx, ExperimentsPanel.tsx, SessionMaintenancePanel.tsx
decided:
  - 8-Section IA (L86): wire Sections 1, 2, 3, 4, 6, 7 and Section 8's non-auth Diagnostics/Experiments cards cleanly, leaving clean mount slots for Section 5 (Providers & Accounts) and Section 8's Account/Passkeys/Devices/Capacity/Sign-out cards to be filled by T4.2b (Neon).
  - Theme Picker (␣UT): System/Dark/Light mode + independent Dark/Light theme slots, live preview on cursor move, Enter commits, Esc restores, Tab switches group, specimen preview.
  - Usage & Quotas (Section 7): reuse existing Service usage store, card order Gemini -> Claude -> GPT, keep Claude extra usage / reset query / reset action, strictly NO new upstream polling.
  - Appearance (Section 1): restore Padding, Code font size, Web update mode + countdown, 50-style App Icon gallery, bilingual CJK/Latin reading-font preview, Leader panel placement (L76); do NOT add line-height, font scale >100%, auto-compact threshold, or standalone "Prefer Sol" toggle.
  - Notifications (Section 3): real backend controls only (no fake Quiet hours / Focus suppression / APNs).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/settings src/appSettings.test.ts src/desktop/controlCenter* && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - SettingsShell.tsx Mobile branch cannot stay isolated cleanly.
executor: codex/sol-6-2-medium — mechanical shell + non-auth Settings panel migration per T0.3 design.
```

```text
id: T4.2b
goal: Wire Section 5 (Providers & Accounts: Catalog, Install/Update/Remove, OAuth/Device-code/API Key/Shared Browser/Revocation/Admission) and Section 8 Auth/Account cards (Identity, 3-scope Sign-out, Passkeys, Session Capacity, CLI & ACP Devices, Session Protection) plus ProductSessionGuard (␣TA) into Settings Center v4 & DesktopApp.
owns:
  - web/src/settings/v4/Section5ProvidersAccounts.tsx (new)
  - web/src/settings/v4/Section8AccountSecurity.tsx (new)
  - web/src/desktop/DesktopApp.tsx (wire v4 account commands & Theme/Settings providers)
  - web/src/desktop/DesktopSessionGuardBridge.tsx (new: v4 surface wrapper for ProductSessionGuard ␣TA)
depends_on: [T4.2a, T2.1]
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (D-09, D-10, D-16)
  - docs/design/shell-resilience.md (from T0.3)
  - web/src/ProviderManagement.tsx, SubscriptionManagement.tsx, AccountControlsPanel.tsx
  - web/src/auth/ProductAccountMenu.tsx, ProductPasskeysView.tsx, ProductSessionCapacityPanel.tsx, ProductDevicesPanel.tsx, ProductAccountSecurity.tsx, ProductSessionGuard.tsx
decided:
  - Wrap existing production auth/provider operational components inside v4 Sticky Stack two-level cards; preserve src/auth/* isolation rule (src/auth/* MUST NOT import src/store.ts!).
  - Preserve Claude OVH-only placement guard and account browser isolation / share-group rules.
  - Ensure all destructive account/provider actions (Uninstall, Revoke, 3-scope Sign-out, Seat Release) use L65/L79 confirm modals.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/auth src/desktop/DesktopApp.test.ts src/accountControls.test.ts && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - Wrapping an auth panel reveals a missing backend capability.
executor: antigravity/gemini-neon-high — auth/passkeys/OAuth/revocation domain (routed to Neon per D-16 / GPT 6.2 refusal guard).
```

```text
id: T4.3
goal: Mount production DesktopReviewView (all Code Review capabilities) cleanly inside the Cockpit v4 Tiling Stage with v4 chrome, KeyScope/KeyClaim ownership, and complete ␣V* shortcut group.
owns:
  - web/src/desktop/review/DesktopReviewView.tsx
  - web/src/desktop/review/DesktopWorkViewTabs.tsx
  - web/src/desktop/review/DesktopReviewNavigator.tsx
  - web/src/desktop/review/ReviewInspector.tsx
  - web/src/desktop/review/ReviewInlineCommentBar.tsx
  - web/src/desktop/review/ReviewNavigatorSplitter.tsx
  - web/src/desktop/review/useReviewWorkbenchCommands.ts
depends_on: [T1.1, T1.2, T3.1]
context:
  - docs/desktop-cockpit-v4-requirements.md (L68, L70, L74, L82)
  - web/src/desktop/FOCUS.md ("Review view")
  - storybook/src/stories/Drafts/DesktopCodeReview.tsx
decided:
  - Keep 100% of production Code Review internals intact: unified/split CM6 diff, Language Layer (gd/gD/gy/gI/gr/K/gO), hunk/file/unreviewed/problem jumps (]c/[c, ]f/[f, ]u/[u, ]d/[d), project checks (␣VK), file tabs (gt/gT, ␣VQ/VP), reviewed marks (␣VM/VU), explain/review in fork (␣VE/VR), History (␣VH), Worktrees (␣VW), Pull Requests (␣VG), All-Changes Stream (␣VT), Stage Note (␣VN/VB), Review Settings (␣V,), Ask to revert on ⌥⌘Z (never ⌘R), hover card as tooltip (never role="dialog"), and Ctrl+C passthrough.
  - Wrap regions in FocusFrame/KeyScope, adopt ChromeAction/ChoiceMenu/CloseAction, and yield leader chords (␣…) to the single hub dispatcher (L82).
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop/review && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - DesktopReviewView requires changing shared Mobile review components under web/src/mobile/review/.
executor: codex/sol-6-2-medium — well-scoped chrome/focus/keyboard wrapper over existing tested Code Review internals.
```

```text
id: T4.4
goal: Build production Artifact Browser (L75), DocReviewSurface (L43), Standalone Draft v4 chrome (L44), EditorExtensionsDialog v4 (␣X), and DesktopShortcutsDialog v4 (⌘/).
owns:
  - web/src/desktop/artifacts/** (new: DesktopArtifactBrowser, viewers for md/item.ts/image/json/log/diff/code/binary, cross-file NotesBar, useArtifactBrowserController wired to web/src/api/artifactBrowserApi.ts)
  - web/src/desktop/docReview/** (new: DesktopDocReview, device-local annotation store keyed by docPath+revision, markdown compiler for ⌘↵ stage & ␣Y copy)
  - web/src/desktop/DesktopDraftToolbar.tsx
  - web/src/documents/DraftEditorHeader.tsx (Desktop v4 Obsidian-style view header — preserve Mobile!)
  - web/src/editorExtensions/EditorExtensionsDialog.tsx (v4 ModalLayer/Overlay chrome)
  - web/src/desktop/commands/DesktopShortcutsDialog.tsx (v4 ModalLayer/Overlay chrome)
depends_on: [T1.1, T1.2, T1.3, T3.1, T3.2]
context:
  - docs/design/artifact-browser.md (L75)
  - docs/desktop-cockpit-v4-requirements.md (L42–L44, L75, L81, L83)
  - storybook/src/stories/Drafts/DesktopArtifactBrowser.tsx, DesktopArtifactViewers.tsx, DesktopDocReview.tsx
  - web/src/api/artifactBrowserApi.ts (from T1.3)
decided:
  - Artifact Browser (L75): files column (24% clamped 220–360 design px, folds to header switcher ▾ ␣F below 720 design px), all 8 viewer types, Tab region switch, [f/]f, -, log viewer uses L83 pin Follow/Held bar (never ⏸), cross-file NotesBar compiles to sendable Markdown into bound Prompt (⌘↵) or clipboard (␣Y).
  - DocReview (L43): works for workspace_file, session_plan, message_ref (pop-out reply), and cowboy_draft; annotations persist locally per device (localStorage/IndexedDB by docPath+revision).
  - Standalone Draft (L44): Obsidian-style view header (breadcrumb, ␣UE Source/Live toggle, ⋯ ␣M document menu with Title R / Copy to Session Y / History H / Export E / Readable Width W), Properties block, faint bottom-right status; no bottom action bar.
verify:
  - nix develop -c bash -c 'cd web && bun run typecheck && bun test src/desktop/artifacts src/desktop/docReview src/documents && cd .. && bun tools/check-ui-boundaries.ts && bun tools/check-structure.ts'
stop_only_if:
  - DraftEditorHeader.tsx shares layout props with Mobile that cannot be cleanly gated on desktop mode.
executor: codex/sol-6-2-medium — complete visual/interaction spec already proven in audited drafts + T1.3 API.
```

---

### Wave 5 — Full Production E2E Verification, Performance Audit & Draft Cleanup
Starts after Wave 4 integrates and passes `just check-compact`.

```text
id: T5.1
goal: Retarget just v4-key-audit and just v4-scale-audit to run against real production <DesktopApp /> (CowboyLiveApp + MockCowboyServer), pass just check-compact, just desktop-browser-gate (light/dark + hawk Chrome), and just desktop-perf-profile, fixing any cross-surface regressions.
owns:
  - tools/cdp-v4-keyboard-conformance.ts
  - tools/cdp-v4-scale-audit.ts
  - storybook/src/stories/App/CowboyLiveApp.stories.tsx
  - storybook/src/runtime/mockCowboyServer.ts (add artifact-tree/file mock endpoints for live app story)
  - any targeted cross-surface regression fixes in web/src/desktop/**
depends_on: [T4.1, T4.2b, T4.3, T4.4]
context:
  - docs/desktop-cockpit-v4-requirements.md (L45, L50, L82)
  - web/AGENTS.md (browser gates, perf profile, OTel fixtures)
decided:
  - v4-key-audit must pass 0 failures in both macOS and Linux modes across 65% and 100% scale on real <DesktopApp />.
  - v4-scale-audit must pass 0 clips/overlaps across 10.4/13/15.6px root × 1280/1512/1920 viewports.
  - desktop-browser-gate must pass pinned Firefox + Chromium (light + dark) + hawk Chrome trusted-input screenshots.
  - Mobile conformance checks must remain 100% green.
verify:
  - nix develop -c just check-compact
  - nix develop -c just v4-key-audit
  - nix develop -c just v4-scale-audit
  - nix develop -c just desktop-browser-gate
  - nix develop -c just desktop-perf-profile
stop_only_if:
  - A browser conformance failure reveals a missing backend feature or requires a product UX trade-off.
executor: codex/sol-6-2-max — multi-surface E2E verification, CDP conformance, and regression triage.
```

```text
id: T5.2
goal: Visually inspect final Desktop & Mobile screenshots across light/dark themes and scales, retire obsolete storybook/src/stories/Drafts/* files (retaining Foundations/Primitives stories), and prepare the final release summary for the owner.
owns:
  - storybook/src/stories/Drafts/**
  - storybook-canvas.jsonc
  - docs/desktop-cockpit-v4-requirements.md (mark P8 Phase 4 complete)
  - docs/desktop-cockpit-v4-parity.md (update parity status)
depends_on: [T5.1]
context:
  - docs/desktop-cockpit-v4-implementation-plan.md (D-15)
decided:
  - Verify real Desktop & Mobile live screenshots visually (P6) before deleting obsolete Drafts/*.
  - Do not push or deploy until final wave gate passes; report exact commit SHA and release readiness.
verify:
  - nix develop -c just check-compact
  - nix develop -c bash -c 'cd storybook && ../node_modules/.bin/tsc --noEmit'
  - bash tools/check-docs-index.sh
stop_only_if:
  - Visual inspection reveals a layout, contrast, or Mobile regression.
executor: antigravity/gemini-neon-high — visual acceptance & final polish (P6/P7).
```
