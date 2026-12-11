---
description: Read before changing Desktop tabs, focus layers, region shortcuts, Vim prompt keys or splitters.
---

# Desktop cockpit and keyboard ownership

### req-wb8b01: Desktop working set keeps stable numeric slots

At most nine visible top tabs (digits 1–9), fewer on a narrow strip;
overflow remains open and accessible by the Tabs menu. The legacy
10-slot lookup/registration does not create a live tenth top tab. The
registration must test the committed visible working set. Preserve active tab even if nine or more tabs are pinned. Active work and pins outrank idle frecency; promoting overflow replaces the coldest idle slot without renumbering peers.

Source: `web/src/desktop/desktopTabWorkingSet.ts`,
`web/src/desktop/DesktopTabStrip.tsx`,
`web/src/desktop/shell/useDesktopTabActions.ts`.

- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::keeps all tabs visible when within the 9-tab working set`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::reserves a visible slot for an unpinned active tab even when 9 or more tabs are pinned`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::the current tab, pins and live work outrank even the hottest idle tabs`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::promoting an overflow tab replaces exactly the coldest idle slot and leaves all other digits unchanged`

### req-wb8b02: Folded work protects the owning root tab

A ready agent or passive-only daemon does not keep an idle tab working. Busy/starting sessions, non-passive background work, pending delegations and attention protect their containing root, not extra child slots.

Source: `web/src/desktop/desktopTabWorkingSet.ts`.

- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::live session metadata protects actual work and attention, not ready or failed sessions`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::passive-only daemons do not keep an idle desktop tab working`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::active descendants protect their root rather than consume working-set slots`

### req-wb8b03: Focus ownership follows a single exclusive stack

Layers open and close LIFO; replacing metadata or removing a covered layer must not promote or duplicate it. DOM fallback joins the same stack as explicit registration. Covered workspace regions do not claim spotlight from the top layer.

Desktop option popups own their native selection and local Vim motions before the enclosing modal or workspace router. A specialized picker may keep its own cursor and grammar; it must not hand motions to a covered pane.

Source: `web/src/desktop/desktopLayerFocusStore.ts`, `web/src/desktop/commands/menuNavigation.ts`.

- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::open and close layers in LIFO order, projecting the top kind on the root`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::metadata replacement and covered removal never promote or duplicate a layer`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::DOM fallback joins the same stack without replacing explicit registration`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::spotlight can reach only the underlying layer, never a covered workspace or a layer above it`
- Verified-by: `test:web/src/desktop/commands/menuNavigation.test.ts::ordinary MUI menus inherit Vim keys even inside a self-managed modal`
- Verified-by: `test:web/src/desktop/commands/menuNavigation.test.ts::a covered popup never acquires the top layer's keys`
- Verified-by: `test:web/src/desktop/commands/menuNavigation.test.ts::desktop installs the default popup grammar before the modal and workspace routers`

### req-wb8b04: Escape goes to the actual keyboard owner

Desktop preclaims ordinary Escape against native-window dismissal, but leaves editor Escape untouched for CodeMirror/Vim and the v4 exclusive layer. Modal ownership wins over stale editor focus. Do not claim IME or unrelated keys.

The widget form still unwinds on a plain Escape pre-cancelled by this native guard; other cancelled keys keep their existing owner. Its geometry-based row motions traverse the entire scroll body before the pinned answer bar. On Windows/Linux physical Ctrl-[ is only the scoped Insert-to-Normal transition (legacy modal field, widget field, or palette search); it is not a Normal-mode Peek dismissal. Inline rename's Enter/Escape commits/cancels its own field before any sidebar Peek dismissal; IME candidate keys never complete a rename.

Sessions `gh` toggles the sticky device-local details preference and the
inline row button shares that command. `j/k` and other cursor moves carry
expanded details to the next eligible keyboard cursor. A pointer hover
reveals only the inline button; clicking a different row's button transfers
the open card and native focus to it. Exclusive layers, inline rename and
Order unwind before the first list Escape collapses Peek; a subsequent Escape retains
its normal meaning. Their suppression must not reset the preference.

Source: `web/src/desktop/desktopNativeEscapeGuard.ts`, `web/src/desktop/commands/desktopKeyOwnership.ts`, `web/src/desktop/commands/widgetFormKeys.ts`, `web/src/rename/renameController.ts`.

- Verified-by: `test:web/src/desktop/desktopNativeEscapeGuard.test.ts::Desktop preclaims modal Escape even over a stale editor focus`
- Verified-by: `test:web/src/desktop/desktopNativeEscapeGuard.test.ts::Desktop leaves an unmodified editor Escape to CodeMirror and Vim`
- Verified-by: `test:web/src/desktop/desktopNativeEscapeGuard.test.ts::Desktop never claims IME or unrelated keys`
- Verified-by: `test:web/src/desktop/desktopNativeEscapeGuard.test.ts::v4 exclusive layers receive an unmodified Escape even above a stale editor`
- Verified-by: `test:web/src/desktop/commands/widgetFormKeys.test.ts::an Escape pre-cancelled by the native fullscreen guard still unwinds the form`
- Verified-by: `test:web/src/desktop/commands/widgetFormKeys.test.ts::row motions traverse a clipped form body before its pinned answer bar`
- Verified-by: `test:web/src/desktop/commands/desktopKeyOwnership.test.ts::Ctrl-[ is scoped to palette Insert and widget fields, not their Normal cursor or workspace`
- Verified-by: `test:web/src/rename/renameController.test.ts::IME owns candidate Enter and Escape, including legacy 229 and the post-composition hold`

### req-wb8b05: Vim sink belongs only to focused region

A stale Prompt sink cannot consume workspace keys after Conversation gains focus; Normal/Visual focus targets the mounted command sink, not contentDOM. Insert composition ownership must survive imperative focus.
A candidate-window blur to BODY during native composition or its commit hold is
not a confirmed focus exit. Preserve Insert and the native caret through the
late commit; wait for a real focus destination before implicit Vim
normalization. A confirmed exit respects the editor's post-composition hold;
workspace region transfers preserve mode, while true outside exits normalize.

Source: `web/src/desktop/desktopComposerOwnership.ts`, `web/src/desktop/DesktopWorkspace.tsx`,
`web/src/desktop/vim/vimFocusExit.ts`.

- Verified-by: `test:web/src/desktop/desktopComposerOwnership.test.ts::a Vim sink owns keys only while its containing region is focused`
- Verified-by: `test:web/src/desktop/desktopComposerOwnership.test.ts::workspace capture blocks a stale Prompt sink after Conversation is highlighted`
- Verified-by: `test:web/src/desktop/desktopComposerOwnership.test.ts::workspace focuses the active buffer's Normal/Visual sink without touching contentDOM`
- Verified-by: `test:web/src/desktop/desktopComposerOwnership.test.ts::imperative focus does not refocus an Insert editor with native composition ownership`
- Verified-by: `test:web/src/desktop/vim/vimCursorOwnership.test.ts::a candidate BODY blur does not normalize Vim or rewrite the native caret before a late commit`
- Verified-by: `test:web/src/desktop/vim/vimCursorOwnership.test.ts::a confirmed focus destination settles only after the per-editor IME commit hold`
- Verified-by: `test:web/src/desktop/vim/vimCursorOwnership.test.ts::a later concrete focus destination resolves the candidate BODY exit without another editor blur`

### req-wb8b06: Prompt shortcuts use live mode and completion ownership

Empty New Prompt ArrowUp recalls the last pending message unless completion is open. Vim Normal [q / ]q cycle send order; ZZ / ZQ save or discard. Visual motions do not recall a pending prompt; use actual sink mode, not stale status.

Source: `web/src/desktop/DesktopPromptVimShortcuts.ts`.

- Verified-by: `test:web/src/desktop/DesktopPromptVimShortcuts.test.ts::empty New Prompt ArrowUp recalls last pending message unless completion is open`
- Verified-by: `test:web/src/desktop/DesktopPromptVimShortcuts.test.ts::Vim Normal [q/]q cycles send order and ZZ/ZQ saves or discards buffer`
- Verified-by: `test:web/src/desktop/DesktopPromptVimShortcuts.test.ts::empty-prompt k uses the active sink's real mode, not a stale buffer status`
- Verified-by: `test:web/src/desktop/DesktopPromptVimShortcuts.test.ts::Visual motions do not recall the last pending prompt`

### req-wb8b07: Splitter keyboard selection follows focus

Select splitters from the focused pane; Tab cycles visible splitters in both directions. Width resizing retains the selected bar or follows the focused pane; adjustments require the typed DOM contract.

Source: `web/src/desktop/desktopSplitterKeyboard.ts`.

- Verified-by: `test:web/src/desktop/desktopSplitterKeyboard.test.ts::splitter selection follows the focused pane`
- Verified-by: `test:web/src/desktop/desktopSplitterKeyboard.test.ts::Tab cycles visible splitters in both directions`
- Verified-by: `test:web/src/desktop/desktopSplitterKeyboard.test.ts::width resize keeps a selected bar and otherwise follows the focused pane`
- Verified-by: `test:web/src/desktop/desktopSplitterKeyboard.test.ts::splitter adjustment accepts only the typed DOM contract`

### req-qgg26n: Reader follow and request attention never become duplicate actions

Reader Follow/Held mode is view state, not agent Pause/Stop. One bounded
floating reader dock holds Follow and message actions in the corresponding
mode; it reserves space without in-flow banner shifts or covering a bubble.
The focused message's unchanged L (Shift+L) action is named "Open as
document", with a document glyph and accessible name "Open this message as
a document". It opens the originating message for reading and annotation.
Each such work tab and its overflow entry show the first meaningful Markdown
heading or, without one, the first non-empty readable line, stripped of
Markdown syntax with collapsed whitespace. Existing width-driven truncation
keeps the full title in the hover hint. Missing text falls back to the
originating session's title plus " · message", or "Message" without a
session; the tab and annotation identities do not change.
A request draws once by exact origin: in the visible owning dock, elsewhere
through the attention banner/Peek; no foreign request in another
session's dock. Answer paths use actual Provider option kinds (AY/AA/
AN/AC/AX, bounded mnemonic fallback excluding reserved letters and
tab digits); changing the request disables stale armed keys. A question
does not inherit a write-risk tier; conservative classification for
unknown permission effect. Form submission is a distinct action.

Go to request and return only after its matching answer receipt; manual
navigation, changed request or disappearance without confirmation cannot
auto-return. A Change course answer declines first, then stages guidance
for that target. One authoritative request/receipt remains independent of
which surface is visible.

Source: `web/src/desktop/attention/`,
`web/src/ui/workbench/PaneControlDock.tsx`,
`web/src/desktop/tiling/messageDocModel.ts`.

- Verified-by: `test:web/src/desktop/reader/readerFocus.test.ts::the L message verb keeps its key and uses the accessible document name and glyph`
- Verified-by: `test:web/src/desktop/tiling/messageDocModel.test.ts::message document titles prefer the first Markdown heading over introductory prose`
- Verified-by: `test:web/src/desktop/tiling/messageDocModel.test.ts::message document labels resolve their exact originating messages, not the active session or raw ids`
- Verified-by: `test:web/src/desktop/tiling/messageDocModel.test.ts::empty or unavailable message text falls back to its session title, then Message`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::PaneControlDock is a single out-of-flow row with a bounded overlay anchor`
- Verified-by: `test:web/src/desktop/attention/attentionQueue.test.ts::one draw per origin across tiled panes, child vs parent and identical wire ids`
- Verified-by: `test:web/src/desktop/DesktopApprovalCommands.test.ts::actual ACP kinds, not wording or order, choose semantic Answer letters`
- Verified-by: `test:web/src/desktop/DesktopApprovalCommands.test.ts::a request replacement cannot inherit a leader already aimed elsewhere`
- Verified-by: `test:web/src/desktop/attention/attentionJump.test.ts::Go pushes the exact origin, focuses the request and returns only on its confirmed answer`
- Verified-by: `test:web/src/desktop/attention/attentionJump.test.ts::a disappearance without an answer receipt cannot auto-return`
