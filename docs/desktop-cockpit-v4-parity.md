# Desktop Cockpit v4 — production parity audit

## 1. Summary

**Post-implementation status (2026-12-06, Wave 5 complete on `feat/new-design-canvas`):**
- All production Desktop v4.0 capabilities (Waves 1–5 per [`desktop-cockpit-v4-implementation-plan.md`](desktop-cockpit-v4-implementation-plan.md)) are now wired in `web/src/desktop/**`, `web/src/settings/v4/**`, `web/src/SettingsShell.tsx`, and the workspace artifact API (`T1.3`), with zero Mobile regressions.
- Verified sequentially on real `<DesktopApp />` (`App/Cowboy Live App` + `MockCowboyServer`) and isolated production fixtures: `just check-compact`, `just v4-key-audit` (108 macOS/Linux cases, 0 failures), `just v4-scale-audit` (234 states, 0 hard clips/overlaps), `just desktop-browser-gate` (16 pinned Firefox/Chromium light/dark combinations + trusted Hawk Chrome acceptance), `just desktop-perf-profile`, and direct visual screenshot inspection across Desktop/Mobile and Dark/Light themes.
- Explicitly deferred to v4.1 per `D-02`/`D-09`: ephemeral `BTW` (`␣?`), standalone Remote Desktop / DB Explorer tiles (L38 ships for Standalone Drafts), and unbacked Notification controls (`Quiet hours`, `Focus suppression`, separate APNs toggle).
- Removed by owner decision (preserved): font size > 100%, configurable reading line height (fixed 1.6), Auto-Compact Context Threshold, and standalone "Prefer Sol" toggle (superseded by Settings Section 4 `Agents & Skills` skill editors).
- Pre-cutover `storybook/src/stories/Drafts/` prototypes have been retired in `T5.2` (`D-15`). The detailed table below is preserved verbatim as the pre-cutover source-audit baseline (`27dfea6d`) that drove Waves 1–5.

Pre-cutover source baseline: DesktopApp.tsx mounts App.tsx; SettingsShell.tsx mounts the desktop Control Center. Prototype baseline: merged 27dfea6d design. This is a source audit, not live production/browser acceptance.

- Settings: 78 control groups; present (mock only): 17; missing: 58; removed by decision: 3; present (wired): 0.
- Features: 80 workflow groups; present (mock only): 45; missing: 35; removed by decision: 0; present (wired): 0.
- P0: 65 groups, including 24 missing outright. All mock P0s still require production integration.

Present (wired) requires real production-backed behavior, not a real React primitive or typed fixture. Mock only means the core interaction or representation exists; it does not imply complete semantics. Missing means no matching complete entry point identified. Group counts are not individual buttons. Production paths below are relative to web/src/. Persistence identifies owning helper/API family rather than guessing endpoint paths.

## 2. Settings parity

v4 sections: 1 Appearance & Reading; 2 Editor & Keys; 3 Notifications; 4 Providers & Updates; 5 Machines & Placement; 6 Usage & Quotas; 7 Account & Security. Draft evidence for each destination: storybook/src/stories/Drafts/DesktopKeyboardModals.tsx:594–1400. Production sections are mounted by SettingsShell.tsx:708–725.

| Section | Control | Production source | Behavior/storage | v4 status | Proposed location |
|---|---|---|---|---|---|
| Appearance | Icon family/style/color | AppIconSettings.tsx | Device appearance preference | present (mock only) | 1 |
| Appearance | Theme | settings/DesktopSettingsPrimitives.tsx:430 | System/light/dark palette | present (mock only) | 1 |
| Appearance | Reading font | settings/DesktopSettingsPrimitives.tsx:439 | readingSettings localStorage | present (mock only) | 1 |
| Density | Font size ≤100% | settings/DesktopSettingsPrimitives.tsx:467 | readingSettings localStorage | present (mock only) | 1 |
| Density | Font size >100% | settings/DesktopSettingsPrimitives.tsx:467 | readingSettings localStorage | removed by decision | — |
| Density | Padding | settings/DesktopSettingsPrimitives.tsx:472 | Transcript/prompt gutter; readingSettings | missing | 1 |
| Density | Line height | settings/DesktopSettingsPrimitives.tsx:477 | Reading rhythm; readingSettings | removed by decision | — |
| Appearance | Web update mode | ClientUpdateSettings.tsx:12 | Manual/automatic apply; device preference | missing | 1 |
| Appearance | Countdown | ClientUpdateSettings.tsx:18 | Automatic update delay; device preference | missing | 1 |
| Workflow | Vim keybindings | settings/DesktopSettingsPrimitives.tsx:497 | Modal editing; device preference | present (mock only) | 2 |
| Workflow | Leave Insert | settings/DesktopSettingsPrimitives.tsx:316 | Escape sequence; Vim config | present (mock only) | 2 |
| Workflow | Vim config | settings/DesktopSettingsPrimitives.tsx:324 | map/noremap, timeout, errors; Vim config | missing | 2 |
| Workflow | Source mode | settings/DesktopSettingsPrimitives.tsx:501 | Literal Markdown; composerSourceMode localStorage | present (mock only) | 2 |
| Workflow | Debug mode | settings/DesktopSettingsPrimitives.tsx:504 | Input logs; composerDebugSetting | missing | 2 |
| Delegation | Prefer Sol | settings/DesktopSettingsPrimitives.tsx:384 | Planning default; useDelegationPreferences | missing | 2 |
| Agent tools | Agent kind and reset | AgentToolsPanel.tsx:334 | Select/reset provider defaults; fetchAgentTools/saveAgentTools | missing | 2 |
| Agent tools | Allow calls | AgentToolsPanel.tsx:83 | Enable calls; saveAgentTools | missing | 2 |
| Agent tools | Default agent | AgentToolsPanel.tsx:97 | Call provider/preset; saveAgentTools | missing | 2 |
| Agent tools | Concurrent calls | AgentToolsPanel.tsx:150 | Concurrency; saveAgentTools | missing | 2 |
| Agent tools | Calls per turn | AgentToolsPanel.tsx:167 | Budget; saveAgentTools | missing | 2 |
| Agent tools | Images | AgentToolsPanel.tsx:185 | Enable image calls; saveAgentTools | missing | 2 |
| Agent tools | Own account | AgentToolsPanel.tsx:194 | Caller account; saveAgentTools | missing | 2 |
| Agent tools | Memory tools | AgentToolsPanel.tsx:207 | Shared memory; saveAgentTools | missing | 2 |
| Agent tools | Automatic recall | AgentToolsPanel.tsx:217 | Recall; saveAgentTools | missing | 2 |
| Agent tools | Review routing | ReviewRoutingTable.tsx | Reviewer routing; remote tools policy | missing | 2 |
| Agent tools | Context renewal defaults | ContextRolloverPreferencesSection.tsx | Provider cache rollover/keepalive policy; remote preferences | missing | 2 |
| Agent tools | Super-agent | SuperagentSettings.tsx:190 | Enable and manage coordinator projects; remote settings | missing | 2 |
| Super-agent | Add project | SuperagentSettings.tsx:274 | ID, pattern, model, coordinator; remote settings | missing | 2 |
| Super-agent | Participation | SuperagentSettings.tsx:364 | Default participation, follow-up budget, proposals; remote settings | missing | 2 |
| Review | Directory | ReviewDirectorySetting.tsx | Review root; session configuration | missing | 2 / Review |
| Review | Soft wrap | mobile/review/ReviewSettings.tsx:110 | Wrap code; useReviewSettings | missing | 2 |
| Review | Wrap Markdown preview | mobile/review/ReviewSettings.tsx:116 | Wrap preview; useReviewSettings | missing | 2 |
| Review | Context | mobile/review/ReviewSettings.tsx:136 | Diff context amount; useReviewSettings | missing | 2 |
| Review | Whitespace changes | mobile/review/ReviewSettings.tsx:158 | Whitespace diff policy; useReviewSettings | missing | 2 |
| Review | Diagnostics | mobile/review/ReviewSettings.tsx:172 | Problems; useReviewSettings | missing | 2 |
| Review | Inlay hints | mobile/review/ReviewSettings.tsx:180 | Hints; useReviewSettings | missing | 2 |
| Review | Semantic highlighting | mobile/review/ReviewSettings.tsx:187 | Language colors; useReviewSettings | missing | 2 |
| Notifications | System notifications | NotificationSettings.tsx:230 | Permission, toggle subscription; system preferences | present (mock only) | 3 |
| Notifications | Send test | NotificationSettings.tsx:166 | Test alert; system API | missing | 3 |
| Notifications | Show session names | NotificationSettings.tsx:177 | Lock-screen privacy; updateSystemNotificationPreferences | missing | 3 |
| Notifications | Needs your input | NotificationSettings.tsx:40 | Input/permission category; system preferences | missing | 3 |
| Notifications | Failures | NotificationSettings.tsx:41 | Error category; system preferences | missing | 3 |
| Notifications | Tasks finished | NotificationSettings.tsx:42 | Completion category; system preferences | present (mock only) | 3 |
| Notifications | In-app sound | NotificationSettings.tsx:209 | Background chime; setNotifySetting | present (mock only) | 3 |
| Notifications | In-app vibration | NotificationSettings.tsx:215 | Haptics; setVibrateSetting | missing | 3 |
| Providers | Catalog | ProviderManagement.tsx:510 | Discover providers; catalog API | present (mock only) | 4 |
| Providers | Installed versions and history | ProviderManagement.tsx; PluginLifecycleHistory.tsx | Lifecycle/version API | present (mock only) | 4 |
| Providers | Install/remove/update | ProviderManagement.tsx; ProviderUpdateDialog.tsx | Exact releases; plugin API | missing | 4 |
| Providers | Login and recovery | SubscriptionLogin.tsx; SubscriptionLoginRecovery.tsx | Account authentication; subscription API | missing | 4 |
| Providers | Authorization method | SubscriptionLogins.tsx; SubscriptionAuthorization.tsx | Select login flow; subscription API | missing | 4 |
| Providers | API key | SubscriptionApiKey.tsx | Provider credential; subscription API | missing | 4 |
| Providers | Account identity/default | SubscriptionManagement.tsx; ProviderAccountIdentity.tsx | Named accounts; subscription API | missing | 4 |
| Providers | Revoke/sign out | SubscriptionRevocation.tsx; AccountControlsPanel.tsx:85 | Clear state; account API | missing | 4 |
| Providers | Admission and stop units | AccountControlsPanel.tsx:82 | Admission and retry fences; account API | missing | 4 |
| Providers | Account browser | SubscriptionBrowserActions.tsx | Open management; subscription API | missing | 4 |
| Machines | Inventory/resources | settings/SettingsMachinesPanel.tsx:487; MachineResourceOverview.tsx | Presence and resources; machine summary | present (mock only) | 5 |
| Machines | Refresh inventory | settings/SettingsMachinesPanel.tsx:279 | Recheck versions/projects; machine controller | missing | 5 |
| Machines | Delete registration | settings/SettingsMachinesPanel.tsx:500 | Remove with confirmation; machine controller | missing | 5 |
| Machines | Component rollout | settings/SettingsMachinesPanel.tsx:124 | Update/convergence; machine controller | missing | 5 |
| Machines | Projects | MachineProjects.tsx; settings/SettingsMachinesPanel.tsx:544 | Workspace inventory; machine API | missing | 5 |
| Machines | Code intelligence | settings/SettingsMachinesPanel.tsx:562 | Adapter readiness; machine summary | missing | 5 |
| Info | Usage limits/reset times | InfoSheet.tsx:222 | Quota windows and freshness; usage API | present (mock only) | 6 |
| Info | Refresh usage | InfoSheet.tsx:561 | Refresh accounts; usage API | missing | 6 |
| Info | Account details | InfoSheet.tsx:312; ProviderUsageActivityDetails.tsx | Usage/activity API | missing | 6 |
| Info | Credits | ProviderUsageCredits.tsx | Credit balance; usage API | missing | 6 |
| Info | Reset now/schedule | UsageResetFlow.tsx; InfoSheet.tsx:524 | Reset action; usage API | missing | 6 |
| Info | Cache metrics | ProviderCacheMetricsSection.tsx | Token/cache history; usage API | present (mock only) | 6 |
| Info | Customize layout | AboutLayoutEditor.tsx; InfoSheet.tsx:624 | Reorder/hide cards; layout store | missing | 6 |
| Info | Runtime metrics/maintenance | InfoRuntimeMetrics.tsx; InfoSheet.tsx:660 | Resource/maintenance detail; info API | missing | 6 |
| Logs | Usage history/filters | UsageLogs.tsx; ObservabilityFilters.tsx | Usage logs API | missing | 6 |
| Account | Identity/sign out | auth/ProductAccountMenu.tsx | Product auth API | missing | 7 |
| Account | Passkeys | auth/ProductPasskeysPanel.tsx; auth/ProductPasskeysView.tsx | List/enroll/remove; auth API | present (mock only) | 7 |
| Account | Session capacity | auth/ProductSessionCapacityPanel.tsx | Capacity/policy; auth API | present (mock only) | 7 |
| Account | Devices | auth/ProductDevicesPanel.tsx | Authorize/revoke; auth API | missing | 7 |
| Account | Session protection | auth/ProductAccountSecurity.tsx; auth/SessionPolicySummary.tsx | Reauthentication/lock; auth API | missing | 7 |
| Experiments | Policy/list | ExperimentsPanel.tsx:107 | Enabled policy and AI policy; experiments API | missing | 2 or 7 |
| Experiments | Details/proposals | ExperimentsDetailView.tsx | Inspect/decide proposals; experiments API | missing | 2 or 7 |
| Legacy | Auto-compact threshold | Owner audit brief | Former workaround | removed by decision | — |

## 3. Feature parity

Draft evidence by destination (under storybook/src/stories/Drafts/): Sidebar — DesktopWorkspaceSidebar.tsx; stage/tabs/global actions — DesktopCockpitV4.stories.tsx; Prompt and companions — DesktopPromptPane.tsx; Run config — DesktopRunConfigModal.tsx; transcript — RealTranscriptFeed.tsx, RedesignedTranscriptParts.tsx, DesktopTranscriptRows.tsx; review/plan/call panes — DesktopSurfaceContent.tsx; inspector — DesktopToolInspectorModal.tsx; docs — DesktopDocReview.tsx. Mock actions use storybook/src/runtime/desktopMockModel.ts and mockCowboyServer.ts.

| Capability | Production source | Shortcut | v4 status | Proposed location | Priority |
|---|---|---|---|---|---|
| Workspace tree/open session | SessionList.tsx; desktop/DesktopWorkspace.tsx | Space SS, j/k, Enter | present (mock only) | Sidebar | P0 |
| Folder hierarchy/fold | SessionFolderUi.tsx | Space SZ, za/zM/zR | present (mock only) | Sidebar | P0 |
| Create session/folder/draft | NewSessionActions.tsx; WorkspacePicker.tsx | Space N | present (mock only) | Create | P0 |
| Creation provider/model/account/machine/workspace defaults | WorkspacePicker.tsx; SessionPresetPicker.tsx; SessionStartSettings.tsx | Space N | missing | Create form | P0 |
| Folder defaults/project binding | FolderDefaultsEditor.tsx; FolderDefaultsSheet.tsx | row comma | missing | Folder | P0 |
| Rename | desktop/useDesktopSessionActions.tsx; SessionRowTitle.tsx | Space R / R | present (mock only) | Sidebar | P0 |
| Move session/draft | SessionDestinationTree.tsx; DraftMoveSurfaces.tsx | Space SM / M | missing | Sidebar | P0 |
| Organize by project | SessionList.tsx | Space SP | missing | Sidebar | P1 |
| Reorder | SessionList.tsx | Shift J/K, O | missing | Sidebar | P1 |
| Folder focus/descendant fold | SessionFoldControl.tsx | za | present (mock only) | Sidebar | P1 |
| Trash and restore | SessionTrash.tsx; DeleteFolderToTrash.tsx; SessionTrashSheets.tsx | X, Space S3 | present (mock only) | Trash | P0 |
| Permanent delete/details | TrashItemDetails.tsx; DeleteSessionShell.tsx | Trash menu | missing | Trash | P1 |
| Undo history | UndoHistorySheet.tsx | Space SU | missing | Sidebar | P1 |
| Attention/offline/keepalive badges | SessionAttention.tsx; SessionOfflineBadges.tsx; SessionKeepaliveStatus.tsx | — | present (mock only) | Sidebar | P0 |
| Search/filter | desktop/DesktopSessionsRail.tsx; SessionList.tsx | / | present (mock only) | Sidebar | P0 |
| Letter jump | desktop/commands/sessionJump.ts; desktop/commands/listNavigation.ts | Space Space, apostrophe | missing | Sidebar | P0 |
| Recent/alternate | desktop/commands/DesktopRecentDialog.tsx; desktop/sessionVisits.ts | Space O/Tab | missing | Tabs | P0 |
| Tabs open/select/close | desktop/DesktopTabStrip.tsx | Space digits/BD | present (mock only) | Tabs | P0 |
| Tab pin/keep/reopen/move/bulk close | desktop/DesktopTabStripMenus.tsx | Space B P/K/U/<>/O/R/L/A | missing | Tabs | P0 |
| Focus/resize | desktop/desktopFocusResolution.ts; desktop/desktopSplitterKeyboard.ts | Ctrl H/J/K/L, Space WR/WW | present (mock only) | Stage | P0 |
| Collapse/restore panes | desktop/DesktopPaneCollapse.tsx | Space ZS/ZP/ZC/ZZ/ZA | present (mock only) | Stage | P0 |
| Palette and shortcut guide | desktop/commands/DesktopCommandPalette.tsx; desktop/commands/DesktopShortcutsDialog.tsx | Space K | present (mock only) | Modal | P0 |
| Extensions resources | editorExtensions/EditorExtensionsDialog.tsx | Space X | missing | Modal | P1 |
| Live Markdown/Vim editor | desktop/DesktopComposer.tsx; ComposerEditor.tsx | Space P/I | present (mock only) | Prompt | P0 |
| Formatting/source | desktop/DesktopEditorFormatRow.tsx; composerCommands.tsx | Space M/UE | present (mock only) | Prompt | P0 |
| Slash commands/skills | desktop/DesktopComposerToolbar.tsx | Space / | missing | Prompt editor | P0 |
| Reference file | desktop/DesktopComposerToolbar.tsx | Space F | missing | Prompt | P0 |
| Attachments/images paste/select/preview | ComposerEditor.tsx; composerImageSelection.tsx; ProtectedImageLightbox.tsx | Space A | present (mock only) | Prompt | P0 |
| Send/stop | desktop/DesktopPromptWorkbench.tsx | Mod Enter/period | present (mock only) | Prompt | P0 |
| Steer/queue first/back/send and pause | DeliveryPicker.tsx; PriorSendDecisionSheet.tsx; NativeDeliveryRow.tsx | Alt Enter | present (mock only) | Prompt | P0 |
| Queue/edit/enqueue/remove | PendingPanel.tsx; desktop/DesktopPendingBufferEditor.tsx | Space Q/I/X | present (mock only) | Companion | P0 |
| Queue recall/ordered edit | desktop/DesktopPromptVimShortcuts.ts; desktop/promptBuffer.ts | Up/K, [q/]q, ZZ/ZQ | missing | Prompt | P0 |
| Queue hold/release/retry/reorder | QueuedDeliveryAction.tsx; PendingPanel.tsx | Shift J/K | missing | Queue | P0 |
| Session draft save/edit/send | desktop/DesktopPromptBufferBar.tsx; desktop/DesktopDraftToolbar.tsx | Mod S/Space D | present (mock only) | Companion | P0 |
| Draft move/copy to session | DraftDestinationPicker.tsx; DraftMoveSurfaces.tsx | Mod Enter/Space Y | present (mock only) | Draft | P0 |
| Standalone draft history/export/width | desktop/DesktopDraftToolbar.tsx; DraftDestinationViews.tsx | Space H/E/UW | present (mock only) | Draft | P1 |
| Schedule/run next | ScheduleSheet.tsx; desktop/DesktopComposerToolbar.tsx | Space H/J | present (mock only) | Prompt | P0 |
| Automation edit/pause/delete | TriggerSessions.tsx; DesktopTasksHeader.tsx | Space S2 | present (mock only) | Automations | P1 |
| Run configuration agent settings/presets | desktop/RunConfigurationDialog.tsx; desktop/RunConfigControls.tsx | Space TR | present (mock only) | Run config | P0 |
| Replace/fork/apply/revert | desktop/RunConfigurationDialogView.tsx; ConfigRevertBack.tsx | Mod Enter/Shift Enter | present (mock only) | Run config | P0 |
| Session tools/linked context | AgentToolsPanel.tsx; SessionContextPicker.tsx | Space TR | present (mock only) | Run config | P0 |
| Session account switch | SessionAccountControl.tsx; ProviderAccountSwitch.tsx | Run config | missing | Run config | P0 |
| Maintenance/hibernate/renewal | SessionMaintenancePanel.tsx; ContextRolloverSettings.tsx | — | missing | Run config | P1 |
| Session superagent scope | SuperagentSettings.tsx:69 | — | missing | Tools | P1 |
| Delegation/delegated inputs | delegation/SessionDelegationSection.tsx; delegation/DelegatedInputsStrip.tsx; delegation/DelegatedQuestionSheet.tsx | — | missing | Tools/decision | P0 |
| Compact/clear confirmation | desktop/DesktopConversationControls.tsx; ClearBranchNotice.tsx | Prompt context keys | present (mock only) | Prompt | P0 |
| Reload runtime | SessionReloadDialog.tsx; desktop/DesktopTopBarSessionActions.tsx | Space TL | present (mock only) | Stage | P0 |
| Fork at message/config/handoff | ForkPointPicker.tsx; ForkConfiguration.tsx; ForkOutcome.tsx; MessageForkAction.tsx | Space TF | present (mock only) | Transcript/Prompt | P0 |
| Lineage/ancestor transcript | LineageBranchSwitcher.tsx; InlineAncestorTranscript.tsx; InlineHandoffStatusStrip.tsx | — | present (mock only) | Stage | P1 |
| Transcript rich text/reasoning/tool cards | Transcript.tsx; TranscriptItems.tsx; ThoughtCard.tsx; Markdown.tsx | j/k | present (mock only) | Conversation | P0 |
| Follow/history paging/yank | desktop/review/conversationViewCommands.ts; desktop/transcriptYank.ts | F,G,y/Y,gg | missing | Conversation | P0 |
| Explore pages/index | explore/; desktop/review/conversationViewCommands.ts | V,P,[],N | missing | Conversation | P1 |
| Message actions/resource lightbox | MessageActions.tsx; ResourceLightbox.tsx | y/Y | present (mock only) | Transcript | P0 |
| Widgets inputs/tables/images/confirmation | widgets/WidgetRenderer.tsx; widgets/WidgetInputs.tsx; widgets/WidgetConfirm.tsx | Tab,H/L,Enter | missing | Transcript | P0 |
| Tool inspector | ToolDetailsBrowser.tsx | widget Enter | present (mock only) | Modal | P0 |
| Plan progress | PlanDock.tsx | Space L | present (mock only) | Companion | P0 |
| Subagent transcript/details | SubagentCard.tsx; SubagentTranscript.tsx | Space G | present (mock only) | Background | P0 |
| Managed calls result/transcript | ManagedCallsDock.tsx; CallTranscript.tsx; CallNoticeLine.tsx | Space G | present (mock only) | Background | P0 |
| Call cancel/cleanup/approval | CallCleanup.tsx; CallApprovalOverlay.tsx | Space G/digits | missing | Background | P0 |
| Background task inspector | BackgroundTasksBar.tsx; BackgroundTasksInspector.tsx | Space G | present (mock only) | Status/pane | P0 |
| Permission choices/elicitation | PermissionOverlay.tsx; ElicitationFields.tsx; desktop/DesktopApprovalDock.tsx | Space 1–9 | present (mock only) | Decision dock | P0 |
| Review directory/context selection | desktop/review/DesktopReviewView.tsx; desktop/review/useDesktopReviewContext.ts; ReviewDirectoryPicker.tsx | Space V/VX/VA | present (mock only) | Review | P0 |
| Changes/unified/split diff | desktop/review/ReviewChangesList.tsx; desktop/review/ReviewCodeEditor.tsx; desktop/review/ReviewSplitMirror.tsx | Space VC/VD/VZ | present (mock only) | Review | P0 |
| Review file tree/filter | desktop/review/ReviewFilesList.tsx; desktop/review/DesktopReviewNavigator.tsx | Space VF / | missing | Review | P0 |
| History/worktrees/pull requests | desktop/review/ReviewHistoryList.tsx; desktop/review/ReviewWorktreesList.tsx; desktop/review/ReviewPullPicker.tsx | Space VH/VW/VG | missing | Review | P1 |
| Review file tabs/preview keep | desktop/review/useReviewTabsState.ts; desktop/review/DesktopWorkViewTabs.tsx | gt/gT, Space VQ/VP | missing | Review | P0 |
| Reviewed marks/unreviewed filter | desktop/review/useDesktopReviewChanges.ts | Space VM/VU | missing | Review | P0 |
| Inline comments/findings/send | desktop/review/ReviewInlineCommentBar.tsx; desktop/review/ReviewInspector.tsx | Space VS | present (mock only) | Review | P0 |
| Explain/review in fork | desktop/review/reviewDelegation.ts | Space VE/VR | missing | Review | P0 |
| Language navigation/outline/hover | desktop/review/ReviewLanguageLayer.tsx; desktop/review/useReviewLanguage.ts | gd/gD/gy/gI/gr/K/gO | missing | Review | P0 |
| Next hunk/file/problem/unreviewed | desktop/review/reviewDocumentKeys.ts | ]c/[c, ]f/[f, ]u/[u, ]d/[d | missing | Review | P0 |
| Run project checks | desktop/review/useReviewWorkbenchCommands.ts | Space VK | missing | Review | P0 |
| Code buffer sync/cleanup | CodeBufferSynchronizationPanel.tsx; CodeBufferCleanupPanel.tsx | — | missing | Review | P1 |
| Context meter/staleness | desktop/DesktopTopBarUsage.tsx; SessionContextCue.tsx | — | present (mock only) | Prompt/status | P0 |
| Quota/cache detail | desktop/DesktopProviderUsage.tsx; SessionCacheMetricsSection.tsx | Space TU | present (mock only) | Status/6 | P0 |
| Provider update | ProviderUpdateCard.tsx; ProviderUpdateDialog.tsx | Space TN | present (mock only) | 4 | P0 |
| Web app update retry/cancel/reload | ClientUpdateSettings.tsx; clientUpdateBrowserFixture.tsx | Mod R | present (mock only) | Banner | P0 |
| Connectivity retry/offline | desktop/DesktopConnectionNotice.tsx; desktop/ConnectionNoticeStrip.tsx | Space . | missing | Status | P0 |
| Product session verification | desktop/DesktopTopBarControls.tsx; auth/ProductSessionGuard.tsx | Space TA | missing | Decision | P0 |
| Per-session notification mute | NotificationSettings.tsx; SessionList.tsx | row menu | missing | Sidebar | P1 |

## 4. Shortcut parity

Compare actual router DesktopCockpitV4.stories.tsx:1410–1770 with
web/src/desktop/commands/shortcutCatalog.ts, workspaceShortcuts.ts,
desktopLeaderKeydown.ts, desktopSurfaceKeydown.ts and web/src/desktop/FOCUS.md.
A painted keycap is not a working binding.

| Production binding | Draft divergence / required preservation |
|---|---|
| Space Space; apostrophe | Picker replaces letter-labelled session jump; restore visible-row labels. |
| Space Tab/O; Space [/] | Recent/alternate and tab navigation absent from global router. |
| Space B D/O/R/L/A/P/K/U/<> | Space B toggles sidebar instead; restore complete tab group. |
| Space R | Opens run config instead of rename. |
| Space K; Cmd/Alt K | Palette uses colon or Mod Shift P; Mod K opens picker rather than contextual leader. Q2. |
| Space P/I/C; Ctrl H/J/K/L | P focuses Prompt; restore Insert-at-caret, Conversation focus and spatial navigation from every mode. |
| Space S1/2/3, SS/SZ/SN/SM/SP/SU | Views and SS exist; fold, new folder, move, organize, undo missing from router. |
| Space TR/TU/TA/TN/TL/TT/TF | TR/TU/TN/TL exist; TA missing; TT toggles bar rather than focusing; TF toast only. |
| Space L/Q/D | Companion routes exist; preserve symmetric toggle and empty draft creation. |
| Space V then VV/VC/VF/VH/VW/VG/VX/VA/VU/VM/VD/VZ/VL/VI/VO/VK/VQ/VP/VS/VE/VR | No complete Review group; preserve all review commands. |
| Space G | Background tasks direct route missing. |
| Space WW/WR; Space ZS/ZP/ZC/ZZ/ZA | WR exists; W group adds layout controls/WZ zoom; bare Space Z/UZ invokes Zen instead of fold group. |
| Space comma; Space X; Space period | Settings exists; Extensions and reconnect missing. |
| Space 1–9 | Draft digits select tabs even with pending approval; restore approval priority. Space A approves instead. |
| Space UE/UW; Space / F A H J M | Preserve source/width, slash/reference/attachment, run-next and formatting; H schedules, but draft H must open history. |
| Draft Space R/Y/H/E; Mod Enter/S | Preserve title, copy, history, export and save; global R/H collide. |
| Mod Enter, Mod S, Alt Enter, Mod period, Mod R | Send/stop shown; preserve delivery picker and update reload precedence, save queue edit without sending. |
| Queue Up/K, [q/]q, ZZ/ZQ; Shift J/K, O | Preserve recall, ordered edit, save/discard, reorder. |
| Lists j/k, gg/G, Ctrl D/U/F/B, zz/zt/zb, za/zM/zR, A/R/M/X/comma | Basic navigation exists; page scroll, cursor alignment, fold and row grammar must survive. |
| Conversation j/k, gg/G, F, y/Y, V, Tab/Shift Tab, H/L, Enter; Explore P/[/]/N | Restore following, yank, widgets and Explore. |
| Review gt/gT, [c/]c, [f/]f, [u/]u, [d/]d, gd/gD/gy/gI/gr/K/gO | Real code navigation not demonstrated by mock diff. |
| Mod B/I, Mod Shift X/E/K/7/8/9, Mod Alt 1–3, Mod Z/Shift Z | Preserve editor formatting and local undo independently of global undo. |
| Modal j/k/h/l, digits, brackets, gg/G, I/A/Enter, Mod Enter, Esc, Space/Cmd/Alt K | Preserve geometry/field selection, Run Configuration pane brackets/Ctrl H/L and A/M/E/C/F/P options. |
| IME and Vim jj | Draft checks isComposing; preserve sequence/timeout, modal/native Escape guards. |

## 5. v4-only concepts

- Multi-surface tiling (five layouts, master swap, pane detach, Prompt target pin): DesktopTilingWorkStage.tsx and DesktopCockpitV4.stories.tsx; L2/L7/L10/L16. Production has resize and tabs, not this arrangement.
- Ephemeral BTW side question and promote into fork: DesktopBtwOverlay.tsx; L18.
- Dedicated rendered Doc section annotation workflow and draft promotion/demotion: DesktopDocReview.tsx, DesktopPromptPane.tsx; L42–44. Production draft and review comments are related, not equivalent.
- Standalone remote browser/DB/desktop stage tiles: DesktopSurfaceContent.tsx, DesktopWorkspaceSidebar.tsx; L38. Existing extensions/account browser entry is not a general DB pane.
- Quiet hours, focus suppression and separate APNs toggle as presented in Settings 3: DesktopKeyboardModals.tsx:947–1040; no backend support implied by labels.

## Removed by decision

- Configurable reading line height: fixed 1.6.
- Auto-Compact Context Threshold: obsolete upstream workaround. Manual compact remains.
- Font scale presets above 100%: retain 50–100%, default 65%.
- L9/L12/L13/L20/L23/L29/L31/L40/L44/L48 remove visual treatments, not functionality: edge stripes, text status pills, row outlines, rejected switcher treatments, chrome text labels, grip column, standing folder action chips, old draft bottom bar, duplicate close buttons.
- L14 drops bottom Auto/Trash bar (views retained); L18 drops top-bar BTW (moved); L19 drops Provider update pill (Settings attention); L35 drops slash utility chip (skills still need editor entry).

## Acceptance boundary

Exercise each P0 against acknowledged API and live state, including failed/cancelled operations, reconnect and persistence after reload. Simulated undo of Stop/Clear/Compact is not a production recovery contract. Verify shortcut conflicts with pending approvals, modal focus, native shell and IME. Prototype wire fixtures do not prove live behavior.
