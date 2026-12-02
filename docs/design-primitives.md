# Cowboy Design Primitives & Storybook 11 Component Architecture

This document distills Cowboy's actual product contracts, frontend codebase
(`web/src/`, `components/app-shell/`, `components/provider-ui/`, `plugins/*`),
and UX specifications into concrete **Cowboy Design Primitives**, a complete
**Cowboy-level vs. Provider-level component inventory**, and the **Storybook 11**
architecture used for rapid visual testing, real-component prototyping, and
executable design artifacts.

It inherits Columbus org-wide principles from
`columbus/projects/ux-design/PRINCIPLES.md` and
`columbus/projects/ux-design/DESIGN-PRIMITIVES.md`, and aligns with Cowboy's
normative interaction documents:

- [`docs/ux-principles.md`](ux-principles.md) — core product efficiency laws
- [`web/src/desktop/FOCUS.md`](../web/src/desktop/FOCUS.md) — normative Desktop
  keyboard & focus grammar
- [`docs/desktop-efficiency-redesign.md`](desktop-efficiency-redesign.md) —
  Desktop cockpit layout and Vim motion contract
- [`docs/mobile-spatial-presentation.md`](mobile-spatial-presentation.md) —
  1:1 mobile swipe compositor and drawer physics
- [`docs/provider-ui-ownership.md`](provider-ui-ownership.md) &
  [`docs/core-web-plugin-host.md`](core-web-plugin-host.md) — Provider IR
  authoring vs. Cowboy host rendering boundary
- [`docs/branding-and-app-icons.md`](branding-and-app-icons.md) — Curlseal 50
  colorways and invariant semantic palettes
- [`docs/composer-state-model.md`](composer-state-model.md) &
  [`docs/widgets.md`](widgets.md) — composer surface state machine and widget
  contracts

---

## 1. Product Philosophy: Fighter-Jet Cockpit for Power Users

Cowboy is built for high-throughput super-individuals operating multiple AI
agents across machines — **like a pilot flying a fighter jet**, never watered
down for passive beginners.

- **Efficiency beats minimalism**: Never hide a frequent operation to make a
  toolbar look emptier, and never shrink a touch target to cram more icons in.
- **Desktop and Mobile are separate products**: They share protocol, stores,
  API clients, domain logic, attachments, and Markdown machinery — not a
  one-size-fits-all responsive layout.
- **Infinite extensibility without sacrificing coherence**: New AI Providers,
  MCP/DOM widgets, editor plugins, machines, and accounts plug into bounded
  Cowboy-owned slots and declarative contracts while Cowboy guarantees layout,
  accessibility, motion, theming, and security invariants.

---

## 2. Cowboy Design Primitives

### 2.1 Brand, Theme & Density Primitives

- **50 Curlseal colorways, accent-only variation** (`appearanceThemes.ts`,
  `assets/brand/cowboy-curlseal-palettes.json`): Default is **26 · Lilac Flow**
  (`#D8C0FF → #9776DB` on `#211B34`). Switching styles changes `primary` and
  `secondary` accents only; neutral surfaces and semantic `error` / `warning` /
  `success` / `info` palettes stay invariant in both light and dark modes.
- **Global Reading Settings & Product Defaults** (`web/src/readingSettings.ts`,
  `web/src/fonts.ts`):
  - **Root Font Scale**: default **`65%`** (`FONT_SCALE_DEFAULT = 0.65`,
    presets `50%`–`125%`), applied at `<html>` (`root.style.fontSize`) and
    `--cowboy-font-scale` so typography, MUI chrome, keycaps, and icons scale
    together without shrinking touch targets.
  - **Reading Font Family**: default **`Source Serif 4`** + **`Noto Serif SC`**
    (`DEFAULT_FONT_ID = "source-serif-4"`, presets: `Source Serif 4`, `System`,
    `Inter`, `IBM Plex Sans`, `Atkinson Hyperlegible`, `Lora`, `Newsreader`),
    self-hosted via `@fontsource` and exposed as `--cowboy-reading-font`.
  - **Side Gutter Padding**: default **`8px`** (`PADDING_DEFAULT = 8`, presets
    `8px`–`48px`), exposed as `--cowboy-reading-padding` for transcript and
    composer gutters.
  - **Reading Line Height**: default **`1.6`** (`LINE_HEIGHT_DEFAULT = 1.6`,
    presets `1.3`–`2.0`), exposed as `--cowboy-reading-line-height`.
  - In Storybook 11, all four settings appear as live toolbar globals
    defaulting to the exact production defaults (`65%`, `Source Serif 4`, `8px`,
    `1.6`) and compose multiplicatively with Apple Dynamic Type.
- **OS-native base font size** (`web/src/theme.ts`):
  - macOS desktop: `13px` (native app density like Zed)
  - Windows / Linux desktop: `14px`
  - Touch (iPhone / iPad): `16px` (prevents iOS input focus auto-zoom; scales
    with global font preference using relative units, never hardcoded pixel
    floors that break scaling).
- **Opaque focus boundaries + quiet focus fill** (`desktopFocusBoundary`,
  `desktopFocusFill`): Desktop panes and regions use an opaque `color-mix`
  perimeter frame (zero layout shift) paired with a subtle primary tint fill
  (`7.5%` dark / `4.5%` light) so focus reads identically over Composer paper
  and Draft selected rows.
- **iOS standalone status-bar sync**: Live theme switches replace the
  `<meta name="theme-color">` node (rather than mutating `content` in place)
  and paint `html`/`body` to match `background.default` so rising keyboards and
  iOS standalone bars never flash.

### 2.2 Mobile Primitives ("Read Above, Operate Below")

- **Bottom-anchored thumb workbench**: Recurring controls live in bottom docks
  and floating action islands (`MobileSessionsDock`, `MobileSheetActionGroup`,
  `MobileComposerAccessoryDock`, Review bottom workbench) — never requiring a
  top-of-screen reach.
- **Gradient fade behind floating controls** (`readerBottomEdge` +
  `FLOATING_CONTROLS_BOTTOM` from `@cowboy/app-shell`): Session lists and
  readers fade softly behind floating bottom button islands instead of hard
  clipping, with safe-area bottom floors so the final row always scrolls clear.
- **Left-handed island + context summary** (`Sheet.islandContext`,
  `SheetContextDock`, `SheetContextSummary`): Cover readers and inspectors place
  the round navigation island on the left beside a compact, quiet context
  summary matching the island's floating surface treatment.
- **Touch targets decoupled from text size**: Frequent controls keep `≥44px`
  and primary review/bottom nav tabs keep `≥48px` in both dimensions at every
  font scale. Controls wrap on touch instead of horizontally scrolling along
  the home-indicator gesture edge.
- **1:1 60 fps swipe compositor laws** (`mobile-spatial-presentation.md` §2.1):
  - Sessions/Review drawers and the Agent↔Review pager run as a single standing
    compositor layer driven directly by `translate3d`.
  - Selected chrome inside swipeable peeks is **paint-only** (background/color
    only — no sliding `Switch` thumbs, nested `transform`, `box-shadow`, or
    `backdrop-filter` toggled on swipe claim).
  - Keyboard/fullscreen expand transitions commit synchronously via `flushSync`
    inside the originating user gesture so UIKit preserves the keyboard
    transaction and caret.

### 2.3 Desktop Primitives (Keyboard-First, Vim-Native, Always-Visible Shortcuts)

- **Three-pane resizable & collapsible cockpit**:
  - `Sessions` rail (`272px` default), `Prompt` workbench (`420px` default,
    maximizable), and `Conversation` reader (primary pane).
  - Every pane can be hidden, restored, or maximized (`␣ [` / `]` / `\`).
  - Controls expand from real container width — never hidden by a coarse
    viewport breakpoint.
- **Three-level focus hierarchy**: `pane` → `region` → `item`
  (`data-desktop-pane`, `data-desktop-region`, `data-desktop-item`). Top Bar is
  a workspace region, not a fourth pane.
- **Six universal keyboard primitives** (`web/src/desktop/FOCUS.md`):
  1. **Modes** (Insert/text fields own keys; `Esc`/`Ctrl-[` returns to Normal)
  2. **Motions** (`j/k/h/l`, `gg/G`, `Ctrl-D/U/F/B` across every list/tree/reader)
  3. **Item Verbs** (`l`/`Enter` open, `i` edit/rename, `m` move, `s` settings,
     `o` reorder)
  4. **Leader (`␣` / `Cmd+K`)** with LazyVim groups (`␣T` Top bar, `␣␣`
     session jump) and 180 ms which-key panel (`DesktopLeaderMenu`)
  5. **Scoped Labels** (`DesktopHintLayer` — scoped to one list or modal, never
     page-wide)
  6. **Direct Chords** (`Mod+Enter` send/confirm, `Mod+S` save, `Mod+.` stop
     from anywhere, `Mod+Shift+P` palette, `Mod+/` help)
- **Always-visible shortcut grammar** (`ShortcutKeycap`, `DesktopKeycap`,
  `DesktopShortcutBar`):
  - Every reachable Desktop control displays its live keycap slot using one
    shared visual grammar across 4 variants (`default`, `global`, `context`,
    `modal`) and 3 live availability states (`inactive`, `available`, `active`).
  - When Leader is armed, matching on-screen slots light up immediately
    (`data-shortcut-state="active"`), making the which-key menu optional once
    learned.
- **Unified Prompt / Queue / Draft editing**: Queue and Draft editors share the
  exact same visual chrome, Vim editing semantics, and keyboard-first delivery
  controls as the main Prompt composer (`DesktopPromptBufferBar`,
  `DesktopPendingBufferEditor`, `DesktopComposerToolbar`).

### 2.4 High-Density Execution, Transcript & Continuity Primitives

- **Scannable execution status**: Execution state communicates `Doing` / `Done`
  / `Failed` clearly (`StatusChip`, `ToolStatusSlot`, `TaskRow`,
  `SessionStatusDot`). Managed calls mobile preview rail uses compact 3-line
  high-density cards.
- **Borderless continuity & bottom-edge loading light**: Handoff, compaction,
  and thinking transitions use quiet borderless continuity surfaces
  (`ContinuityDivider`, `InlineHandoffStatusStrip`, `ThoughtCard`) with a
  unified bottom-edge loading light and tightened bubble radii
  (`MESSAGE_BUBBLE_RADIUS_PX = 12`, `MESSAGE_BUBBLE_TAIL_RADIUS_PX = 4`).
- **Glanceable operational telemetry**: Account and session surfaces present
  compact human-readable aggregates (`SessionCacheGlanceCue`,
  `SessionContextCue`, `ProviderQuotaStatus`) while keeping raw logs/traces
  accessible to CLI/AI diagnostics without cluttering the UI.
- **Widgets as bounded host-rendered surfaces**: `WidgetCard` renders validated
  structured data (`WidgetNodes`, `WidgetTable`, `WidgetInputs`,
  `WidgetInspector`, `WidgetDomApp`, `WidgetMcpApp`) with decisions delivered as
  ordinary confirmed prompts (`WidgetConfirm`) rather than bespoke side-channel
  state.

### 2.5 Infinite Extensibility: Cowboy-Level vs. Provider-Level Boundary

Cowboy enforces a **hard architectural wall** between Cowboy-owned UI and
Provider-owned presentation:

| Dimension | Cowboy-Level (`@cowboy/app-shell` + `web/src/`) | Provider-Level (`@cowboy/provider-ui` + `plugins/*/provider.json`) |
| --- | --- | --- |
| **Ownership** | Cowboy core product chrome, layout, navigation, theme, accessibility, reduced-motion, keyboard/swipe physics, privileged effects | Per-provider identity, accents, vector marks, activity animations, thought cadence, setup/empty/settings cards, usage windows |
| **Format** | React 19 + MUI 7 components (pure props + callbacks) | **Pure declarative JSON IR (`ProviderUiManifest`)** authored with `@cowboy/provider-authoring` — zero Provider JS executed in the browser |
| **Rendering** | Direct React components (`MessageBubble`, `ToolCard`, `DesktopModal`, `Sheet`, `WidgetCard`, `MobileSessionsDock`, `ShortcutKeycap`, etc.) | Cowboy host interpreters (`ProviderSurface`, `ProviderMark`, `ProviderMarkStack`, `ProviderThoughtSteps`, `AssetActivityMark`, `ProviderQuotaStatus`) |
| **State & Effects** | Managed by Cowboy stores / `ServicesProvider` / hooks | Bounded per-slot `providerUiOwner.ts` state machine; callbacks are core-local references, never serialized Plugin code |
| **Storybook Strategy** | Stories pass typed props & mock callbacks directly to pure views | Stories load **real first-party `plugins/*/provider.json` fixtures** (Claude Code, Codex, Antigravity, Grok, DeepSeek) through `ProviderSurface` / `ProviderThoughtSteps` / `ProviderMark` |

---

## 3. Complete Cowboy Frontend Component Audit

Cowboy's frontend spans ~350 `.tsx` modules across `components/app-shell/`,
`components/provider-ui/`, and `web/src/`. Below is their classification into
the four architectural tiers for Storybook 11 coverage and ongoing extraction.

### Tier 0 — Platform Shell Primitives (`components/app-shell/`)

Already cleanly packaged as reusable, app-agnostic shell primitives:

- **Overlays & Sheets**: `BottomSheet`, `DetentSheet`, `SettingsSheet`,
  `MobileSheetActionGroup`, `SheetContextDock`, `SheetContextSummary`
- **Edges & Motion**: `ScrollEdges`, `readerBottomEdge`, `readerTopEdge`,
  `FLOATING_CONTROLS_BOTTOM`
- **Navigation & Media**: `NavShell`, `MobileNavigation`, `TemporaryNav`,
  `ImageLightbox`, `ConnectionBanner`, `NativeReleaseUpdate`
- **Theme Core**: `useThemeMode`, `ThemeChoice`

### Tier 1A — Cowboy-Level Pure Components (Story-Ready Today)

Components already decoupled (or trivially prop-driven) and exported via
`web/src/components/index.ts` or direct pure imports:

| Category | Components | Primary Surface |
| --- | --- | --- |
| **Theme & Foundations** | `CowboyThemeProvider`, `appearanceThemes` (50 Curlseal palettes), `theme.ts` tokens | Shared |
| **Keyboard & Shortcuts** | `ShortcutKeycap`, `DesktopKeycap` (`DesktopShortcut`, `LeaderKeycap`), `DesktopShortcutBar`, `DesktopModalKeyHint`, `Kbd`, `DesktopLeaderMenu`, `DesktopHintLayer`, `DesktopStatusLine` | Desktop |
| **Sheets & Modals** | `Sheet`, `ConfirmSheet`, `DesktopModal`, `ConfirmConsequence`, `ObsidianSheet` | Mobile + Desktop |
| **Mobile Floating Docks** | `MobileSessionsDock`, `MobileComposerAccessoryDock`, `MobileComposerFormatActions`, `MobileDecisionActions`, `MobileSessionActivityButton` | Mobile |
| **Transcript & Execution** | `MessageBubble`, `ToolCard`, `ThoughtCard`, `ContinuityDivider`, `InlineHandoffStatusStrip`, `CallNoticeLine`, `SubagentCard`, `TaskRow`, `StatusChip`, `NoticeRow`, `ToolStatusSlot`, `TranscriptFileChip`, `TranscriptCachedCaption`, `ClearBranchNotice`, `TurnStatusOverlay`, `NextAgentCue`, `PreparingConversation` | Shared |
| **Tools & Widgets** | `WidgetCard`, `WidgetNodes`, `WidgetTable`, `WidgetInputs`, `WidgetConfirm`, `WidgetInspector`, `ShellCommandPreview`, `StructuredResult`, `ToolStatusChip`, `Collapsible` | Shared |
| **Session Metadata & Badges** | `SessionStatusDot`, `SessionAttention`, `SessionMachineBadge`, `SessionCallsBadge`, `SessionCacheGlanceCue`, `SessionCacheSparkline`, `SessionContextCue`, `SessionOfflineBadges`, `SessionRowTitle`, `SessionUpdateBadge`, `AccountBadge`, `SegmentedTabs`, `ApprovalChoiceButtons` | Shared |
| **Composer & Delivery Parts** | `DeliveryPicker`, `QueuedAttachmentChips`, `SendDeliveryIcon`, `NativeDeliveryRow`, `DesktopPromptBufferBar`, `DesktopDraftToolbar`, `DesktopEditorFormatRow` | Mobile + Desktop |

### Tier 1B — High-Value Split Candidates (Extract Pure `<XView>` From Container)

Large feature components that currently mix store/network/effect logic with rich
UI. Split these on-demand whenever redesigning or visually testing them:

1. **Session List & Destination Tree** (`SessionList.tsx`,
   `SessionDestinationTree.tsx`, `DraftDestinationPicker.tsx`) — extract pure
   tree/row presentation so Desktop sidebar, Mobile Sessions drawer, and Move
   Draft modal share one visual story matrix.
2. **Composer & Pending Panel** (`Composer.tsx` ~2,300 lines,
   `PendingPanel.tsx`, `DesktopPendingBufferEditor.tsx`) — follow
   `docs/composer-state-model.md` (`useComposerSurfaces` reducer) and separate
   pure composer/queue/draft views from `flushSync`/transport orchestration.
3. **Code Review Surfaces** (`desktop/review/*`, `mobile/review/*`) — extract
   pure views for `ReviewChangesList`, `ReviewChangesOverview`,
   `ReviewInlineCommentBar`, and Mobile Review bottom workbench.
4. **Machine Browser & Account Flows** (`machineBrowser/DesktopBrowserModal.tsx`,
   `AccountBrowserEntry.tsx`, `SubscriptionManagement.tsx`) — separate pure
   modal/card views (especially shared vs. per-account browser distinction) from
   live CDP/noVNC transport hooks.
5. **Background Tasks & Calls** (`BackgroundTasksBar.tsx`,
   `BackgroundTasksInspector.tsx`, `ManagedCallsDock.tsx`, `TaskRoster.tsx`) —
   separate pure status bars and 3-line call preview rail cards from polling
   hooks.

### Tier 2 — Provider-Level Data-Driven Surfaces (`@cowboy/provider-ui`)

All Provider-specific visuals flow through Cowboy's closed host renderers:

| Component | Contract Input | What It Renders |
| --- | --- | --- |
| `ProviderMark` / `ProviderMarkStack` / `ProviderAssetGraphic` | `ProviderUiManifest` (`display`, `ui.assets`) | Vector logos, bounded linear gradients, stacked multi-provider badges |
| `ProviderSurface` | `ProviderUiManifest` + `slot` (`card`, `setup`, `empty`, `settings`) + `ProviderHostContext` | Declarative Provider cards, status badges, action buttons, and activity nodes (`glyph_cycle`, `terminal_prompt`, `asset_signal`, `asset_pulse`, `progress_ring`, `asset_levitate`) |
| `ProviderThoughtSteps` | `ProviderUiManifest` (`host.transcript.thought`) + thought steps | Provider-owned thought grammar: `timeline`, `workcell`, `signal`, or `terminal` |
| `ProviderQuotaStatus` / `ProviderQuotaStatusRow` / `ProviderUsageCredits` | Sanitized usage windows & rate limits | Compact 5h / Weekly / Extra usage bars and reset timers |
| `ProviderAccountIdentity` / `ProviderAccountSwitch` / `ProviderUpdateCard` | Provider account & release projections | Named subscription identity, switching, and compatible update notices |

### Tier 3 — Domain Containers, Transport & Conformance Harnesses (Not Storybook Primitives)

- Root shells & controllers: `App.tsx`, `desktop/DesktopApp.tsx`,
  `desktop/DesktopWorkspaceController.tsx`, `mobile/shell/MobileProductShell.tsx`
- Auth & security gates: `auth/ProductAuthGate.tsx`, `auth/PasskeyReauthLock.tsx`,
  `setup/MachineSetupGate.tsx`
- Store/WS/IDB/plugin plumbing: `providerCatalog.ts`, `providerUiOwner.ts`,
  `pluginHost/PluginSlot.tsx`, `services/context.tsx`
- Existing browser conformance harnesses: `web/src/*BrowserConformance.tsx`,
  `web/src/*BrowserChecks.tsx` (remain part of `just check-compact` /
  `just desktop-browser-gate`).

---

## 4. Storybook 11 Workbench Architecture (`storybook/`)

### 4.1 Isolation from Production Builds

Cowboy's Nix release build (`flake.nix` → `cowboy-web-bundle`) hashes root
`bun.lock` and `web/package.json` into a fixed-output derivation. To keep
production builds lean and avoid `depsHash` churn, Cowboy's Storybook 11
workbench lives in a **standalone `storybook/` directory** (outside root
`workspaces` and `web/package.json`):

```text
storybook/
├── .storybook/
│   ├── main.ts            # Storybook 11 + Vite 8 + @columbus/storybook-addon-apple-device
│   └── preview.tsx        # CSF 4 definePreview() wrapping real CowboyThemeProvider + ServicesProvider
├── src/
│   ├── fixtures/
│   │   └── providers.ts   # Real first-party ProviderUiManifest fixtures (Claude, Codex, Antigravity, Grok, DeepSeek)
│   └── stories/
│       ├── Foundations/   # Curlseal palettes, typography, semantic tokens, surfaces
│       ├── Cowboy/        # Desktop shortcuts, Modals, Sheets, Mobile docks, Transcript, Widgets
│       ├── Provider/      # ProviderMark, ProviderSurface, ProviderThoughtSteps, ProviderQuotaStatus
│       └── Prototypes/    # Full-page Mobile & Desktop interactive compositions
├── package.json           # Storybook 11 (CSF 4) + addon-a11y + addon-vitest + addon-docs + Vitest
└── tsconfig.json
```

### 4.2 Authoring Standards (Storybook 11 Bleeding-Edge)

1. **CSF 4 Factories only**: Every story imports `preview` from
   `../../.storybook/preview` and defines `const meta = preview.meta({ ... })` +
   `export const StoryName = meta.story({ ... })`.
2. **Real theme, zero copied CSS**: Every story runs inside the real
   `CowboyThemeProvider`, synchronized automatically with the Apple Device
   toolbar's Light/Dark toggle (`globals.appleDeviceAppearance`) and optional
   Curlseal colorway switcher (`globals.cowboyAppearance`).
3. **Non-locking device defaults**: Per-story viewport, orientation, keyboard,
   and theme presets use `parameters.appleDevice.defaults` (never locked
   `story.globals`) so reviewers can switch freely across iPhone 18 Pro,
   iPhone 17, iPhone SE, iPad Pro 11", and Desktop live.
4. **Hierarchy mirrors ownership**:
   - `Foundations/*` — Tokens, Curlseal themes, focus geometry, typography
   - `Cowboy/Desktop/*` — Always-visible shortcuts, modals, status/shortcut bars,
     prompt workbench chrome
   - `Cowboy/Mobile/*` — Bottom floating docks, sheets, context islands
   - `Cowboy/Transcript/*` — Bubbles, thoughts, tools, continuity dividers,
     handoff strips, widgets
   - `Provider/*` — Pure-data Provider IR cards, marks, activities, thought
     variants, and quota displays across all first-party Providers
   - `Prototypes/*` — Full-page interactive Mobile & Desktop compositions built
     exclusively from real components + fixtures for owner review before
     backend wiring.
5. **Executable visual & interaction testing**:
   - Every key story runs `@storybook/addon-a11y` and `play()` interaction
     assertions;
   - `Apple Debugger` audits 44 px touch targets, horizontal overflow, gesture
     edges, and WCAG 2.2 contrast live;
   - Built Storybook (`npm run build-storybook`) + `index.json` + component
     manifest serve as the machine-readable Design Artifact alongside this
     Markdown document.

## 5. Pure-View Extraction Status (Zero-Drift Production ↔ Storybook)

`web/src/components/index.ts` exports **100+ real production Cowboy views**
across Tier 0 (`@cowboy/app-shell`), Tier 1A (shared pure primitives), and
decoupled Tier 1B feature views extracted from the web monoliths:

- **Shared cross-surface primitives**:
  `InfoRow` & `DetailRow` (`components/InfoRow.tsx`, deduplicating `SessionOverviewRows`,
  `InfoSheet`, `ProviderUsageActivityDetails`, and `ManagedCallsDock`),
  `DesktopSettingsChoice` / `DesktopSettingsRow` / `DesktopSettingsSectionTabs` /
  `MachineNpmUpdateButton` (`settings/DesktopSettingsPrimitives.tsx`),
  `AttachmentPreviews` & `ComposeBar` (`pending/`), `FolderActivityBadges` /
  `MovePickLabel` / `ScheduleBadge` / `LoadingState` (`sessions/SessionListChrome.tsx`).
- **Decomposed feature modules (monolith slimming + pure-view seams)**:
  - `ManagedCallsDock.tsx` (1,827 → 640 lines, below 800-line limit) → `managedCalls/{CallBadges,CallListViews,CallDetailViews}.tsx`
  - `DesktopPaneCollapse.tsx` (800 → 294 lines, below limit) → `desktop/DesktopSessionsRail.tsx` (`DesktopSessionsRailView`)
  - `DesktopTopBarControls.tsx` (1,602 → 1,235 lines) → `desktop/DesktopProviderUsage.tsx` (`DesktopProviderUsage`, `DesktopUsageExtras`)
  - `DesktopStatusLine.tsx` (768 → 566 lines) → `desktop/DesktopStatusLineView.tsx` (`DesktopStatusLineView`)
  - `DesktopTabStrip.tsx` (793 → 622 lines) → `desktop/DesktopTabStripMenus.tsx` (`DesktopTabStripView`)
  - `SettingsShell.tsx` (2,176 → 1,214 lines) → `settings/{DesktopSettingsPrimitives,SettingsMachinesPanel}.tsx`
  - `SessionList.tsx` (3,688 → 2,590 lines) → `sessions/{SessionListChrome,CreateSessionDialog,createSessionSubmit}.tsx`
  - `PendingPanel.tsx` (3,103 → 2,457 lines) → `pending/{AttachmentPreviews,OptimisticDraftRow,PendingComposeBar}.tsx`
  - `ExploreSurface.tsx` (2,373 → 1,900 lines) → `explore/{ExplorePageTurnFooter,useExplorePages}.tsx`
  - `LineageBranchSwitcher.tsx` (764 → 346 lines) → `lineage/LineageTreeViews.tsx` (`BranchListBody`, `BranchRow`, `LineageNodeRail`)
  - `SessionPromptCacheCard.tsx` (767 → 392 lines) → `cache/PromptCacheSections.tsx` (`PromptCacheHeader`, `LiveCacheWindowBox`, `PromptCacheEfficiency`, `RecentTurnsDisclosure`, `PromptCacheControls`)
  - `ProviderManagement.tsx` (1,727 → 1,606 lines) → `providerManagement/ProviderManagementCards.tsx`
  - `SessionStatusBar.tsx` → pure `SessionStatusBarView`; `SessionTrash.tsx` → exported `TrashItemDetails`.
  - `ProductPasskeysPanel.tsx` (837 → 670 lines, below limit) → `auth/SessionPolicySummary.tsx`
  - `AgentToolsPanel.tsx` (772 → 399 lines) → `agentTools/AgentToolsPrimitives.tsx` (`CallTargetCard`, `PresetChoice`, `ReviewPreferenceRows`)
  - `UsageLogs.tsx` (762 → 543 lines) → `usage/UsageLogDetail.tsx` (`LogDetail`)
  - `setup/MachineSetupPage.tsx` (635 → 343 lines) → `setup/MachineSetupPrimitives.tsx` (`CopyBlock`, `SetupReference`, `SetupSettings`)
  - `desktop/commands/DesktopShortcutsDialog.tsx` (695 → 163 lines) → `shortcutCatalog.ts` & `ShortcutCatalogViews.tsx` (`ShortcutSection`, `ShortcutsFilterBar`, `KeySequence`)
  - `documents/DraftWorkspace.tsx` (943 → 800 lines, at limit) → `documents/DraftWorkspaceAux.tsx`
  - `ToolDetailsBrowser.tsx` (1,053 → 855 lines) → `tools/ToolTranscriptContext.tsx` (`ToolTranscriptContext`, `toolIcon`, `toolContextBlocks`)
- **Real production Storybook 11 CSF 4 suites (`storybook/src/stories/`)**:
  - `Foundations/Design Tokens`
  - `Cowboy/Desktop/Shortcuts & Modal`, `Cowboy/Desktop/Run Configuration & Usage`, `Cowboy/Desktop/Tab Strip, Status Line & Sessions Rail`
  - `Cowboy/Mobile/Sessions Dock & Sheets`
  - `Cowboy/Review/Desktop Code Review`, `Cowboy/Review/Mobile Code Review`
  - `Cowboy/Execution/Background Tasks & Approvals`, `Cowboy/Execution/Plan Dock & Widgets`
  - `Cowboy/Workbench/Sessions, Buffers & Accessories`, `Cowboy/Workbench/Delivery, Move Draft Tree & Machine Browser`, `Cowboy/Workbench/Settings, Status Banners & Shared Rows`, `Cowboy/Workbench/Lineage, Prompt Cache, Calls & Explore`, `Cowboy/Workbench/Agent Tools, Security Policy & Shortcuts`
  - `Cowboy/Transcript/Primitives`
  - `Cowboy/Auth/Login & Passkey Lock`
  - `Cowboy/Provider/Accounts & Release Updates`, `Provider/Pure-Data Provider Surfaces`
  - `Prototypes/Cowboy Full-Page Surfaces` (`Desktop · 3-Pane Vim Cockpit` & `Mobile Agent`, mounting the real production views above end-to-end)
