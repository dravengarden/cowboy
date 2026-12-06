# Desktop attention integration (T2.3)

The production adapters live here; the legacy one-conversation
`DesktopApprovalDock` remains a compatible local consumer. The top work-area
mount belongs to T3.1 (`DesktopWorkspace` / `AppMainPaneBody`), not the
Conversation child. Mount **one** `DesktopAttentionProvider` around the stage,
Prompt and status line, above any keyed session/tab subtree. Inside it:

- Mount `DesktopAttentionBanner` in **normal flow below the tab strip**,
  before the tiling slots. Do not mount one per pane.
- Supply `visiblePanes` from the **active visible stage slots** only. For
  each slot that shows a session, mount
  `<DesktopApprovalDock sessionId={sessionId} paneId={slot.id} />` outside its
  reader scroll area. Hidden tabs/zoomed-away slots are not visible. If two
  visible slots show the same session, only the first listed slot owns its dock.
- Implement the `DesktopAttentionNavigation` port with the stage's usual
  navigation (including standalone Draft flush). Its `location` changes on
  manual item/pane navigation, and `captureLocation()` reads the actual
  current signed transcript offset and item/pane identity at the gesture.
  `openSession(sessionId, requestKey, newPane)` opens that exact session;
  `restoreLocation(location)` restores the exact prior item, pane and
  scroll offset. Use `expectDesktopJumpArrival` from `sessionVisits.ts`
  before any legacy MRU route commit that would otherwise push the jump
  again. The controllers share `desktopJumplist()`, not a second history.
  `focusRequest` can focus the now-visible dock using its
  `data-approval-session`/request identity. Use
  `useDesktopAttention()?.cancelAutoReturn()` before explicit manual
  navigation gestures (including a change to a different tab of the same
  session); the location observer is also a cancellation fence.
- The status line consumes `useDesktopAttentionSummary()`: `count` includes
  snoozed requests, `target` is the current actionable Answer target. The
  existing shared Composer's overlays are suppressed by the same dock
  claim contract (even for a foreign pinned Prompt target). The host also
  scopes out the legacy actionable delegated rows in shared Desktop
  Prompt/transcript while those callers migrate; do not separately render
  `DelegatedInputsStrip` / actionable `DelegatedInputRows` in the v4 panes.

For T3.1's Agents/Calls inspector, mount `DesktopCallCleanup` with the actual
parent, current managed-call list and refresh callback. Cleanup is an
explicit selection of ended rows; it does not enter the blocking inbox.

For T4.1 use `useDesktopDelegatedQuestionCount(sessionId)` to open Run Config
on Context when questions wait; mount `DesktopDelegatedQuestions` only
while that Context is visible (`active` prop). It shares the stage's answer
state for sequence-bound questions, also supports watch-only question
payloads, and uses region-local letter answers (not global commands below
the exclusive modal). For Editor & Keys use `useAttentionReturn()`,
`setAttentionReturn`, and `ATTENTION_RETURN_OPTIONS` (Return / Stay).
