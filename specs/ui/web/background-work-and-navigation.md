---
description: Read before changing task summaries, reconnect reconciliation, background traffic or new-session navigation.
---

# Background work and navigation

### req-wb8d01: Background transfers yield to interactive traffic

Use passive same-origin download samples and browser network hints; do not send measurement traffic. Small or instant transfers do not establish throughput, and recovery uses hysteresis. Low-priority polls skip hidden/offline ticks, slow by four on constrained links and never overlap their own previous run; prefetch waits for visible unconstrained online state.

Source: `web/src/network/bandwidth.ts`.

- Verified-by: `test:web/src/network/bandwidth.test.ts::small or instant transfers say nothing about the link`
- Verified-by: `test:web/src/network/bandwidth.test.ts::a slow link becomes constrained only after a few samples`
- Verified-by: `test:web/src/network/bandwidth.test.ts::recovery needs a clear margin, so the condition does not flap`
- Verified-by: `test:web/src/network/bandwidth.test.ts::the browser's own hint wins when it has one`
- Verified-by: `test:web/src/network/bandwidth.test.ts::a low-priority poll never starts while its previous run is in flight`

### req-wb8d02: Background summaries retain exact identity and origin

Delegate projection uses task identity, compact preset, reason and working-first order. Command preview may omit setup but retains raw command and known exit. Origin links require a precise tool identity, never command-text inference.

Background membership requires an independent asynchronous lifetime; a foreground tool completion (including failure) remains a transcript result. Needs-you comes first, then active work (agents before calls), then finished work by finish time. Delivered, pending and unknown delivery failures are finished work, not human blockers. Only proven non-delivery or a human-only blocker pins a result; native and observed tasks report delivered with a live owner and never have undeliverable results. Retired native work is ended/interrupted; an ambiguous disconnected incarnation remains neutral. Acknowledgements for blockers that cease to qualify do not enter the warning tally. The background line is the left-aligned final item of the scrollable transcript, with its intrinsic height committed once so the bottom follow anchor and Prompt boundary remain stable. It shows individually ordered attention and running chips, only the latest finish within ten minutes, and a muted tally. It wraps to at most three Desktop or two Mobile lines; overflow names hidden running work. The line is hidden while idle. Presentation omission must not discard source command or exit evidence.

Source: `web/src/backgroundWorkModel.ts`, `web/src/tasks/backgroundAdmission.ts`, `web/src/backgroundLineModel.ts`.

- Verified-by: `test:web/src/backgroundWorkModel.test.ts::delegate projection uses task identity, compact preset, reason and working-first ordering`
- Verified-by: `test:web/src/backgroundWorkModel.test.ts::line keeps actor-required failures first and shows only the latest result`
- Verified-by: `test:web/src/backgroundWorkModel.test.ts::command preview skips setup but retains the raw command and known exit`
- Verified-by: `test:web/src/backgroundWorkModel.test.ts::origin links must identify one precise tool, never infer from command text`
- Verified-by: `test:web/src/backgroundPriority.test.ts::Antigravity retained sync success/failures are transcript only; confirmed async survives and preserves exit`
- Verified-by: `test:web/src/backgroundPriority.test.ts::active work precedes finished history, with agent tier first among active work`

### req-wb8d03: Elapsed and scheduled state rely on evidence

Completed calls remain reachable in Agents; their duration no longer ticks. Scheduled waits retain observed deadline; elapsed deadline is not evidence of completion. Aggregate counts are disjoint and quiet at zero.

Source: `web/src/backgroundWorkModel.ts`.

- Verified-by: `test:web/src/backgroundWorkModel.test.ts::completed calls remain reachable and duration never ticks`
- Verified-by: `test:web/src/backgroundWorkModel.test.ts::scheduled waits retain the observed deadline and never infer completion`
- Verified-by: `test:web/src/backgroundWorkModel.test.ts::aggregate counts are disjoint and quiet when zero`

### req-wb8d04: Reconnect reconciles exact children beyond the tail

Completion beyond reconnect tail still becomes Done; uncovered cached children are looked up individually. not_found is not finished. Select the highest observed sequence and fence older worker incarnations; superseded reconciliation publishes nothing.

Source: `web/src/backgroundTasks.ts`, `web/src/useBackgroundTasks.ts`.

- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T1 an offline completion beyond the reconnect tail shows Done`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T1/I6 uncovered cached children are looked up; not_found is never finished`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T5 the highest observedSeq is shown`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T6 a worker change fences older-incarnation snapshots`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::a superseded reconciliation publishes nothing`

### req-wb8d05: Background task attention does not fabricate terminal state

Not reporting is nonterminal and does not count as working; a managed call retains Working with Reconnecting badge when its Machine is away. Roll up nested attention so a collapsed group cannot hide a blocked child. The bar does not add legacy counts.

Source: `web/src/backgroundTaskSummaries.ts`, `web/src/backgroundWorkModel.ts`.

- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T13 Not reporting is non-terminal; Ended is terminal`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::T12 a call keeps Working with a Reconnecting badge while its Machine is away`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::the bar never counts a not-reporting row as working`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::nested attention rolls up so (+N) cannot hide a blocked child`
- Verified-by: `test:web/src/backgroundTasksReconcile.test.ts::the bar never adds the legacy background count`

### req-wb8d06: New session navigation precedes workspace readiness

Select the new session before the Machine finishes preparation or sessions broadcast arrives. A first message in flight drops setup form; a replaced session opens its continuation, not an unrelated first session. Mobile creation actions remain in non-overlay sheet footer.

Source: `web/src/app/AppDialogsHost.tsx`, `web/src/sessionSelection.ts`, `web/src/sessions/CreateSessionDialog.tsx`, `web/src/transcript/TranscriptEmptyViews.tsx`.

- Verified-by: `test:web/src/newSessionWorkspace.test.ts::new session navigation precedes Machine preparation completion`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::new session stays selected before the sessions broadcast arrives`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::a session with its first message on the way drops the setup form`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::a replaced session reopens its continuation, not the first session`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::mobile new session actions stay in the non-overlay sheet footer`
