# T3.2 Prompt integration

- Mount a single `DesktopComposer` with the stage's explicit writable Prompt
  session ID and `targetStore` (the live T1.2 `StageStore<PromptTargetState>`).
  The component keys its bound editor by session ID. Never substitute a
  reader-only pane's session or the first session for an unavailable target.
  Without a stage store the legacy single-session host binds its own one-target
  store.
- Before a Follow-Last-Writable or explicit target change, call
  `readBoundPromptSnapshot(targetStore)` from `usePromptBinding.ts`. Pass the
  returned value, if present, as `outgoing` to `swapPromptTarget` in the same
  synchronous operation. Respect `composing` and `stale`; don't force a swap
  across an active composition. The existing composer draft repository owns
  content persistence and attachment bytes; the stage owns authority, the
  binding revision, caret, target and pin.
- Render the real Desktop composer, not another editor in the pane header.
  Send/Steer, companion focus, queue hold, interrupt confirmation, and attachment
  handling belong to this mounted workbench. Do not introduce parallel session
  command registrations for its buttons.
- The browser fixture under this directory exports
  `runPromptBrowserConformance`. It uses the production CM6, Desktop command
  host, workbench and product themes; the legacy desktop-composer fixture
  should be retargeted to the v4 chip labels/geometry during integration.
