# Desktop v4 stage integration

The production Desktop branch in App mounts DesktopCockpitShell. The Mobile
branch uses the previous AppMainPaneBody / AppTopBar / AppMobileSessionsDrawer
unchanged. The old one-pane DesktopWorkspace export is retained only for the
existing isolated browser fixture consumers until their Wave 5 migration.

- `useOptionalStage()` (stageContext.ts) is the Desktop-only seam for later
  Prompt and reader controllers. The bound Prompt session is
  `stage.prompt.bound?.sessionId`, not the T1 route, activeSessionId, or a
  fallback session. If bound is null the stage mounts no Composer.
- `stage.prompt.store` is the T1.2 prompt target store; the tile controller
  reprojects session authority and saves the outgoing draft/caret before
  swapping the keyed real Composer. T3.2's pre-await send capture should
  consume this binding, while the existing shared Composer remains responsible
  for durable draft/attachment content and its session-specific actions.
- `stage.showTab(slot, {id, surface})` registers and selects a local T2 tab
  without opening a worker. `stage.nav.pick(key)` is explicit top-level
  navigation; the stage's attention/jumplist port restores root item, tab, slot
  and signed offset through the same navigation/standalone Draft flush.
- Only active visible conversation tiles own approval docks. The one
  DesktopAttentionProvider sits above the stage and Prompt; no child reader
  should mount a second inbox. Stage status consumes its summary.
- Plan is a live ACP plan reader, Code is the existing root-bound Review,
  attached Drafts are readable document tabs (the editor opens as a standalone
  item), and the artifact directory uses the read-only artifact API.
  Wave 4 replaces these readers with richer document/annotation surfaces.
  Do not mount an ambient-root Review under a different session's label.
- DesktopHeldPromptRows is the held-message recovery area for the current
  explicit Prompt target; T3.2 can move its row notice next to its corresponding
  redesigned Queue row while retaining the exact cmid-bound callbacks.
