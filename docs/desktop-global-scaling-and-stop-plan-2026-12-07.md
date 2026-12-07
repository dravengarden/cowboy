# Desktop Global Font/Icon Scaling, Transcript Scaling & Always-Visible Stop Plan (2026-12-07)

## Context & Root Causes

Live inspection and user screenshots after deploying `f6f21d5e7` identified four concrete issues:

1. **Browser 12px minimum font-size floor freezes `1rem`-based scaling (`50%`–`75%`)**:
   - `web/src/readingSettings.ts` sets `html { font-size: ${fontScale * 100}% }`. At the default `fontScale = 0.65`, `16px × 0.65 = 10.4px`.
   - On browsers with a 12px minimum font-size default (e.g., Chinese-locale macOS Chrome/Safari), `getComputedStyle(document.documentElement).fontSize` is clamped to `12px` across every preset from `50%` (`8px`) through `75%` (`12px`).
   - Because `uiSize(px)`, `desktopSize(px)`, `glyphSize(px)`, and `useUiScale()` resolve against `1rem`, **Transcript prose (`UI_TYPE.lg`), icons, chips, and chrome heights remain completely frozen across `50%`–`75%`** (stuck at `1.2981 × 12px = 15.58px` for prose and `27.7px` for 24px chips).
2. **Oversized `18px` icons inside `24px` chrome chips**:
   - `web/src/theme.ts` sets `MuiSvgIcon.styleOverrides.root.fontSize = UI_ICON.lg` (`18px`).
   - Design-system icon wrapper spans (`ChromeAction.tsx`, `Action.tsx`, `TabStrip.tsx`, `Navigator.tsx`, `WorkbenchDock.tsx`, `RunConfigStrip.tsx`, `ChromeBar.tsx`, `ChoiceMenu.tsx`, `Row.tsx`, `Notice.tsx`, `StatusBadge.tsx`) set `fontSize` on the wrapper without setting `"& .MuiSvgIcon-root": { fontSize: "inherit" }`, so bare MUI icons ignore the wrapper and blow up to `18px` (or `20.8px` under the 12px clamp) inside `24px` chips.
3. **Transcript streaming jump and raw `rem` leftovers**:
   - `DESKTOP_READER_SX` in `web/src/Transcript.tsx` only applies `UI_FONT_FAMILY.reading` and `UI_TYPE.lg` to `& [data-message-copy-id]`, omitting streaming bubbles before copy actions mount and leaving Mobile transcript prose on raw `1rem`.
   - Remaining raw `rem` font sizes across Transcript, Markdown, ThoughtCard, and Desktop panes bypass `--cowboy-ui-unit`.
4. **Stop button hidden when idle, mismatched status-bar fonts, and oversized insert icons**:
   - `DesktopComposerToolbar.tsx` sets `held: !session.stop.busy` (`visibility: "hidden"`) on the Stop chip instead of keeping it visible and `disabled: !session.stop.busy`.
   - `DesktopStatusLineView.tsx` sets `fontFamily: "monospace"` on `StatusLineSegment` instead of `UI_FONT_FAMILY.mono`, clashing visually with adjacent `StatusSegment` (`GRID:1`, `PROMPT → MAIN`).
   - `DesktopEditorFormatRow.tsx` (`/` and `AttachFile`) and `desktopToolbarActionSx` use `15px` (`UI_ICON.md`) with heavy weight on `/` instead of matching `UI_ICON.sm` (`13.5px`) used by `PromptChip` and `ChromeAction`.

## Design Decisions

1. **CSS Custom-Property Scaling Unit (`--cowboy-ui-unit`)**:
   - `useGlobalFontScale()` in `web/src/readingSettings.ts` continues writing `root.style.fontSize = "${fontScale * 100}%"` and `--cowboy-font-scale`, and ALSO writes:
     ```css
     --cowboy-ui-unit: calc(16px * var(--cowboy-font-scale));
     ```
   - `storybook/.storybook/preview.tsx` writes:
     ```css
     --cowboy-ui-unit: calc(16px * var(--cowboy-font-scale) * var(--apple-dynamic-type-scale, 1));
     ```
   - `uiSize(px)` in `web/src/ui/tokens/designTokens.ts` returns:
     ```ts
     `calc(${String(Number((px / UI_DEFAULT_ROOT_PX).toFixed(4)))} * var(--cowboy-ui-unit, 1rem))`
     ```
     - CSS custom-property `<length>` values are immune to browser `minimum_font_size` clamping on `<html>`.
     - Standalone tests/fixtures that do not mount `useGlobalFontScale()` have `--cowboy-ui-unit` unset and cleanly fall back to `1rem`.
     - All unary-minus callers (`-${uiSize(x)}`) are converted to `uiSize(-x)` so CSS never emits invalid `-calc(...)`.
   - `SurfaceProfile.tsx` sets `--cowboy-desktop-size-unit` to `"var(--cowboy-ui-unit, 1rem)"` on Desktop and `"16px"` on touch; `glyphSize(px)` in `desktopSize.ts` uses `calc(${px / 16} * var(--cowboy-ui-unit, 1rem))`.
   - `useUiScale()` reads `--cowboy-font-scale` (and optional `--apple-dynamic-type-scale`) before falling back to `getComputedStyle(document.documentElement).fontSize / UI_DEFAULT_ROOT_PX`.
2. **Design-System Icon Slot Containment**:
   - Every design-system icon slot explicitly sets its intended `UI_ICON` step (`UI_ICON.sm` for 24px chips like `ChromeAction`, `StatusSegment`, `ChoiceMenu` rows, and `TabStrip` chips; `UI_ICON.md` / `UI_ICON.lg` where appropriate) AND `"& .MuiSvgIcon-root": { fontSize: "inherit" }` (or explicit `UI_ICON.*` on `"& .MuiSvgIcon-root"`) so MUI's default `18px` never overflows compact controls.
3. **Transcript & Desktop Unified Font-Scale Adoption**:
   - Mark message bodies consistently (`data-transcript-message-body="true"`) across streaming and settled user/assistant messages; target both `[data-transcript-message-body]` and `[data-message-copy-id]` in `Transcript.tsx` so Desktop (`UI_TYPE.lg`) and Mobile (`glyphSize(16)` / `var(--cowboy-ui-unit, 1rem)`) prose scale smoothly without streaming→settled jumps.
   - Replace remaining raw `rem` font sizes in Transcript, Markdown, ThoughtCard, and Desktop panes with `UI_TYPE.*` / `UI_ICON.*` / `uiSize(...)` / `glyphSize(...)`.
4. **Always-Visible Disabled Stop Button + Status Bar & Insert Button Polish**:
   - `DesktopComposerToolbar.tsx`: replace `held: !session.stop.busy` on `stop` with `disabled: !session.stop.busy` and `tone: session.stop.busy ? "error" : "neutral"`. Stop remains always visible in the toolbar, disabled and muted when idle, red and enabled when a turn is running.
   - `DesktopStatusLineView.tsx` & `DesktopStageStatus.tsx`: unify `StatusLineSegment` to use `UI_FONT_FAMILY.mono` / `UI_FONT_FAMILY.ui`, `UI_TYPE.sm`, and aligned weight/height with `StatusSegment`.
   - `DesktopEditorFormatRow.tsx` & `desktopToolbarAction.ts`: align `/` and toolbar icon buttons to `UI_ICON.sm` (`uiSize(13.5)`), using `UI_FONT_FAMILY.mono` and `UI_WEIGHT.strong` for `/`.

## Orthogonal Parallel Tasks (Shared Base Commit)

- **S1 (`codex/sol-6-2-max`) — Browser-Proof Global Scaling Unit + Design System Icon Slots**:
  - Owns: `web/src/readingSettings.ts`, `web/src/surface/SurfaceProfile.tsx`, `web/src/surface/desktopSize.ts`, `web/src/ui/tokens/designTokens.ts`, `web/src/ui/primitives/{useUiScale,Action,Row,Notice,StatusBadge}.tsx` (`.ts` for `useUiScale`), `web/src/ui/workbench/{ChromeAction,ChromeBar,ChoiceMenu,CloseAction,Navigator,RunConfigStrip,TabStrip,WorkbenchDock}.tsx`, `web/src/SessionMachineBadge.tsx`, `web/src/SessionUpdateBadge.tsx`, `storybook/.storybook/preview.tsx`, `web/src/ui/designSystem.test.ts`, `web/src/readingSettings.test.ts`.
- **S2 (`codex/sol-6-2-max`) — Reliable Transcript & Desktop-Wide Global Font-Scale Adoption**:
  - Owns: `web/src/Transcript.tsx`, `web/src/TranscriptItems.tsx`, `web/src/TranscriptCachedCaption.tsx`, `web/src/ThoughtCard.tsx`, `web/src/Markdown.tsx`, `web/src/MarkdownImpl.tsx`, `web/src/markdown/markdownStyles.ts`, `web/src/MessageActions.tsx`, `web/src/MessageForkAction.tsx`, `web/src/transcript/{TranscriptBubbleViews,TranscriptEmptyViews,TranscriptRecoveryPrimitives,TranscriptThinkingViews,DelegatedInputRows}.tsx`, `web/src/desktop/{DesktopPromptWorkbenchHelpers,DesktopPromptCompanionRail,DesktopTabStrip,DesktopTabStripMenus,DesktopTabOverflowButton,DesktopCommandPalette,DesktopRecentDialog,ShortcutCatalogViews}.tsx`, `web/src/desktop/review/{ReviewInlineCommentBar,ReviewAllChangesStream,DesktopReviewView}.tsx`, `web/src/desktop/sidebar/DesktopNavigator.tsx`, `web/src/transcriptFontScale.test.ts`.
- **S3 (`codex/sol-6-2-medium`) — Always-Visible Disabled Stop Button + Status Bar Font Alignment + Insert Icon Polish**:
  - Owns: `web/src/desktop/DesktopComposerToolbar.tsx`, `web/src/desktop/DesktopEditorFormatRow.tsx`, `web/src/desktop/desktopToolbarAction.ts`, `web/src/desktop/prompt/PromptChip.tsx`, `web/src/desktop/prompt/PromptFoldRow.tsx`, `web/src/desktop/DesktopStatusLineView.tsx`, `web/src/desktop/tiling/DesktopStageStatus.tsx`, `web/src/desktop/desktopTopBarSessionActions.test.ts`, `web/src/desktop/prompt/promptKeysAndFold.test.ts`.

## Verification Gates

- Per task and after integration: `nix develop -c bun run --cwd web typecheck`, `nix develop -c bun run --cwd web lint`, `nix develop -c bun tools/check-ui-boundaries.ts --no-drafts`, `nix develop -c bun tools/check-structure.ts`, `nix develop -c bash tools/check-docs-index.sh`, `nix develop -c just test-web`, `nix develop -c just build-web`.
- Live headless Chromium verification across `50%`, `60%`, `65%`, `75%`, `100%` (including simulated 12px root floor via `Page.setFontSizes` / `minimumFontSize: 12`), verifying:
  - Transcript prose (`UI_TYPE.lg`) scales cleanly at every step instead of freezing between `50%` and `75%`.
  - `ChromeAction` icons render at `13.5px` (at 65%) inside `24px` chips, never `18px`/`20.8px`.
  - Stop button (`[■ ⌘.]`) is always visible (`visibility: visible`) and `disabled` when idle.
  - Status bar segments share `UI_FONT_FAMILY.mono` and consistent visual weight.
  - Storybook preview republish passes `12/12` isolated CDP QA.
