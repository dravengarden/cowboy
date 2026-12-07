# Desktop UI Polish, Global Icon/Font Scaling & Design System Spec Plan (2026-12-07)

## Context

Branch: `feat/new-design-canvas` (Cowboy Desktop Cockpit v4).

This plan executes seven owner-reported UI/UX fixes and architectural consolidations through staged delegation to Codex Sol (`codex/sol-6-2-max` and `codex/sol-6-2-medium`), preserving the strict 4-layer UI boundary contract (`bun tools/check-ui-boundaries.ts`) and structural ratchet (`bun tools/check-structure.ts`).

## Closed Decisions

1. **Queue card containment (`PromptPendingList` + `Text truncate`)**:
   - `web/src/ui/primitives/layout.tsx`: when `truncate` is true on `Text`, apply `display: "block"` and `maxWidth: "100%"` so `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` works on the default `as="span"` element instead of overflowing inline.
   - `web/src/desktop/prompt/PromptPendingList.tsx`: add `overflowX: "hidden"` on `[data-desktop-pending-list]`, `overflow: "hidden"` on `[data-desktop-item]` and the row title wrapper, and `minWidth: 0; width: "100%"; overflowX: "hidden"` on the expanded preview wrapper. Ensure `web/src/MessagePreview.tsx` constrains `.cm-editor` / `.cm-scroller` / `.cm-content` to container width with wrapping enabled and no horizontal bleed.

2. **High-density `QuotaStrip`**:
   - Strip redundant vendor/provider prefixes (`Anthropic`, `Claude`, `OpenAI`, `Codex`, `Antigravity`, `DeepSeek`, `Gemini`, `xAI`, `Grok`, `Google`, and the card's `accountProviderLabel`) via a pure helper `compactQuotaAccountName(title, providerLabel)` in `web/src/desktop/useDesktopShellChromeController.ts` so the strip shows only distinctive account identifiers (`Lark`, `Pika`, `Husky`, `Work`).
   - Preserve full vendor + account identity on optional `QuotaAccountReading.tooltipName` so hover tooltips (`accountBreakdown`) keep complete context.
   - Render `"Weekly"` as compact `"W"` inside `QuotaStrip` `compact` density (tooltip expands `"W"` to `"weekly"`).

3. **Rich-text classification for `/` and `📎` (`DesktopEditorFormatRow`)**:
   - Move `slash` and `attach` (and `reference` when present) in `DesktopEditorInsertCluster` to icon-only rich-text buttons rendered via `DesktopToolbarActionButton` with `hideKeycap: kind === "session"`, matching `bold`/`italic`/`code`/`link`/`bulletList` with zero keycap pills (`•/` and `•F` removed from the toolbar face).
   - Keep `data-composer-action`, `aria-label`, tooltips, and underlying command handlers intact.

4. **Remove `⚡` from Compact context gauge (`DesktopComposerToolbar`)**:
   - Remove `<CacheImpactMark />` from the `id: "compact"` chip in `web/src/desktop/DesktopComposerToolbar.tsx` so the chip renders `[ring + percent + shortcut]` without a redundant lightning bolt. Keep `<CacheImpactMark />` in `PromptSessionConfirm` and cache-breaking run-config controls.

5. **Eliminate keystroke icon jitter**:
   - Do not toggle visual `disabled` on prompt/draft toolbar controls on transient IME `composing` transitions (`DesktopComposerToolbar.tsx`, `DesktopEditorFormatRow.tsx`, `DesktopDraftToolbar.tsx`); keep click handlers and keyboard command registration fenced against `isImeComposing()` / `composing` so IME safety tests pass without causing `opacity: 0.45 ↔ 1` compositor-layer subpixel icon shifts on every character.
   - Stabilize `PromptFoldRow.tsx` measurement dependencies so re-renders without layout/spec signature changes do not thrash measurement.
   - Keep `DesktopStatusLine` width stable during routine typing/IME commits (do not mount/resize/unmount variable-width `IME · COMPOSING` / `IME · COMMITTED` badges in `ChromeBar.leading` that shift `StatusLineHints` and trigger `useQuotaFit` reflows).

6. **Global font & icon scaling**:
   - Introduce `UI_ICON` (`xs: uiSize(11.5)`, `sm: uiSize(13.5)`, `md: uiSize(15)`, `lg: uiSize(18)`, `xl: uiSize(22)`) in `web/src/ui/tokens/designTokens.ts`.
   - Override `MuiSvgIcon` (`root`, `fontSizeSmall`, `fontSizeMedium`, `fontSizeLarge`, `fontSizeInherit`), `MuiListItemIcon`, and Desktop `MuiIconButton` in `web/src/theme.ts` so every MUI icon tracks global font-size scaling automatically.
   - Sweep remaining components in Wave 2 so raw-px `CircularProgress`, `Skeleton`, status dots, and custom SVG icons use root-relative tokens/primitives.

7. **Design System Specification (`docs/design-system-spec.md`)**:
   - Codify canonical tokens (`UI_TYPE`, `UI_WEIGHT`, `UI_TYPOGRAPHY_VARIANTS`, `UI_ICON`, `UI_BORDER`, `UI_RADIUS`, `UI_SPACE`, `UI_MOTION`) and canonical loading primitives (`web/src/ui/primitives/Loading.tsx`: `LoadingLine`, `LoadingSweepBar`, `SkeletonLine`, `SkeletonBlock`, `SkeletonConversation`) covering Transcript 3-stage loading and app surfaces.
   - Enforce invariants with static tests in `web/src/ui/designSystem.test.ts` while maintaining 0 violations in `bun tools/check-ui-boundaries.ts`.

## Execution Waves & Orthogonal Ownership

### Wave 1 (Parallel, 3 executors)

| Task | Preset | Owns (strictly disjoint) |
|---|---|---|
| **T1**: Design System Spec, Tokens, Icon Scaling & Loading Primitives | `codex/sol-6-2-max` | `web/src/ui/tokens/designTokens.ts`, `web/src/ui/primitives/layout.tsx`, `web/src/ui/primitives/StatusBadge.tsx`, `web/src/ui/primitives/StatusGlyph.tsx`, `web/src/ui/primitives/Progress.tsx`, `web/src/ui/primitives/Loading.tsx`, `web/src/ui/primitives/index.ts`, `web/src/ui/index.ts`, `web/src/ui/designSystem.test.ts`, `web/src/theme.ts`, `docs/design-system-spec.md`, `docs/INDEX.md` |
| **T2**: Prompt Toolbar, Queue Containment & Keystroke Icon Stability | `codex/sol-6-2-max` | `web/src/desktop/prompt/PromptPendingList.tsx`, `web/src/MessagePreview.tsx`, `web/src/desktop/DesktopEditorFormatRow.tsx`, `web/src/desktop/DesktopComposerToolbar.tsx`, `web/src/desktop/DesktopDraftToolbar.tsx`, `web/src/desktop/prompt/PromptFoldRow.tsx`, `web/src/desktop/prompt/PromptChip.tsx`, `web/src/desktop/prompt/promptKeysAndFold.test.ts`, `web/src/desktop/desktopTopBarSessionActions.test.ts`, `web/src/desktop/prompt/promptToolbarPolish.test.ts` |
| **T3**: High-Density `QuotaStrip` & Status-Line Typing Stability | `codex/sol-6-2-medium` | `web/src/desktop/useDesktopShellChromeController.ts`, `web/src/ui/workbench/QuotaStrip.tsx`, `web/src/ui/workbench/useQuotaFit.ts`, `web/src/desktop/DesktopStatusLine.tsx`, `web/src/desktop/DesktopStatusLineView.tsx`, `web/src/desktop/shell/quotaReadings.test.ts`, `web/src/ui/workbench/QuotaStrip.test.ts` |

### Wave 2 (After Wave 1 Integration & Verification)

| Task | Preset | Owns |
|---|---|---|
| **T4**: Global Component Scaling Sweep & Loading/Border Spec Adoption | `codex/sol-6-2-max` | `web/src/transcript/TranscriptEmptyViews.tsx`, remaining raw-px icons/spinners/skeletons across `web/src/desktop/**`, `web/src/sessions/**`, `web/src/settings/**`, `web/src/explore/**`, `web/src/*.tsx`, plus extended static guards in `web/src/ui/designSystem.test.ts` |

## Verification Gate (Required for Every Task & Integration)

```bash
export PATH="/run/current-system/sw/bin:$PATH"
nix develop -c just test-web
nix develop -c bun tools/check-ui-boundaries.ts
nix develop -c bun tools/check-structure.ts
nix develop -c bash tools/check-docs-index.sh
nix develop -c just build-web
```
