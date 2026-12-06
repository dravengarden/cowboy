# Sidebar Task Folding & Main-Agent Approval MVP Plan

Status: approved implementation plan, 2026-12-06.

## Goal

Reduce sidebar noise from delegated, spawned, and forked child sessions while letting the owner resolve child permissions, questions, and call approvals directly from the parent (main) session without switching away.

1. **Sidebar folding (Desktop & Mobile shared tree)**:
   - Fold `delegation` (`sessions.delegate`), `spawned` (`sessions.create`), and `forked` (`forked_from`) sessions under their surviving root parent session by default.
   - Show a compact parent fold summary control (e.g. `↳ N` with live spinner/attention color, optional `⑂ M` for forks, and expand/collapse chevron).
   - Order folded children stably in 3 buckets (`needs_attention` > `active/loading` > `idle/done`, newest first within each bucket using list order — never `updated_at_ms`).
   - Cap expanded children to `max(5, urgent + active)` by default with an inline `Show N more` / `Show fewer` overflow row; always reveal the currently active session.
   - Support explicit **Detach** (`↗` button and menu action, persisted cross-device) plus automatic detach when a child is moved to a different folder.
2. **Main-agent in-place permission/input handling**:
   - Extend the parent session's approval strip (`DelegatedInputsStrip`) to cover **all** currently folded child sessions (delegation, spawned, forked — even without an open `peer_watch`), reusing the existing child-targeted approval/question/call-approval endpoints.
   - Auto-expand `DelegatedInputsStrip` whenever a new pending input key arrives for the active parent session; respect manual collapse until a new key appears.
   - Aggregate folded children's pending attention onto the parent's sidebar badge, folder activity badges, and `SessionAttentionMenu` (selecting a folded child from `SessionAttentionMenu` navigates to its parent and reveals/focuses the approval strip).

## Non-Goals

- Top multi-tab bar / workspace stage tabs.
- Expanding read-only historical `Managed Calls / Reviews` into sidebar child rows (keep existing `SessionCallsBadge` on the parent row).
- Changing hiding/routing rules for `Swarm`, `Tier B Subagents`, `Workflow`, `Trigger`, or `continued_from` handoff history sessions.
- Editing `web/src/App.tsx` or Composer CM6 editor internals.
- Production deployment (handled separately after all waves integrate and pass full gates).

## Decisions

### D1. Backend `SessionMeta` Parent & Detach Projection (No DB Migration)

Extend `SessionMeta` (`components/store/src/model.rs`) with four backward-compatible optional fields (`#[serde(default, skip_serializing_if = ...)]`):

- `parent_session_id: Option<String>` — resolved from existing persisted settings in priority order:
  1. `delegation_task:<id>` -> `planner` (sets `parent_relation = Some(SessionParentRelation::Delegation)` and `delegation_task_id = Some(task_id)`)
  2. `session_created_by:<id>` -> creator session id (sets `parent_relation = Some(SessionParentRelation::Spawned)`)
  3. `session_spawned_from:<id>` -> creator session id (sets `parent_relation = Some(SessionParentRelation::Spawned)`)
- `parent_relation: Option<SessionParentRelation>` — serialized as `"delegation"` or `"spawned"` (forks keep using `forked_from`).
- `delegation_task_id: Option<String>` — short task id from `delegation_task:<id>.task_id`.
- `sidebar_detached: bool` — persisted via new setting key `session_sidebar_detached:<id>` (`SESSION_SIDEBAR_DETACHED_PREFIX`), default `false`.

Lifecycle:
- **Startup restore** (`components/server-runtime/src/server/startup_restore.rs`): hydrate `parent_session_id`, `parent_relation`, `delegation_task_id`, and `sidebar_detached` from loaded settings onto every session's `SessionMeta` (mirroring `continued_from` / `forked_from`).
- **Session spawn** (`components/server-agent-api/src/server/agent_api/control/spawn.rs`): immediately project parent fields onto live `SessionMeta` and emit `broadcast_session_updated`.
- `sidebar_detached` affects only sidebar grouping and parent child-input aggregation; it never alters delegation contracts, creator call-budget grants, or `forked_from` lineage history.

### D2. Detach Persistence & HTTP Endpoint

- Register `SESSION_SIDEBAR_DETACHED_PREFIX: &str = "session_sidebar_detached:"` in `components/store/src/model/settings_keys.rs` (including round-trip test coverage).
- Add `POST /api/sessions/{id}/sidebar-detach` in `components/server-runtime/src/server/session_api.rs` and `components/server-routes/src/lib.rs`:
  - Request JSON: `{ "detached": true }` (optional body or omitted `detached` defaults to `true`; `false` re-attaches).
  - Authorization & validation mirror `api_session_hibernate`: require authenticated principal with access to the session; reject `closing`, `trashed_at_ms.is_some()`, `is_managed_child`, and `is_orchestrated_child`.
  - Persist setting to store + hub, update `SessionMeta.sidebar_detached`, broadcast `session_updated`, and broadcast `peer_watches_updated` to the previous/current surviving root parent so its child-input strip updates immediately.
  - Record `api_session_sidebar_detach` in `contracts/agent-api-coverage.json` as `exception:browser` (pure sidebar display layout preference).
- **Cross-folder auto-detach**: in the frontend tree (`sessionChildGroups.ts`), if a child's effective folder differs from its root parent's effective folder, treat it as a top-level row automatically.

### D3. Main-Agent In-Place Approvals for All Folded Children

- Extend `GET /api/sessions/{id}/watches` response (`components/server-runtime/src/server/peer_notices/registry.rs`) while keeping `watches` unchanged for compatibility:
  ```json
  {
    "watches": [ ... ],
    "child_inputs": [
      {
        "child": "sess-...",
        "task": "t3 or child title",
        "relation": "delegation" | "spawned" | "forked",
        "input": { /* existing PeerWatchInput: permission | question | call_approval */ }
      }
    ]
  }
  ```
- Backend `child_inputs` resolution:
  - Resolve each live, non-closing, non-trashed, non-detached session's surviving root parent by walking `parent_session_id.or(forked_from)` with cycle protection, stopping at the top-most surviving non-closing non-trashed ancestor belonging to the same owner and visible to the authenticated principal.
  - For every child whose surviving root parent equals `sender`, collect `hub.pending_attention_inputs(&child.id)` and `call_approval_input(state, &child)`.
  - `task` is `child.delegation_task_id` if non-empty, else `child.title` (fallback `child.id`).
  - `relation` is `"delegation"` / `"spawned"` from `parent_relation`, else `"forked"` when attached via `forked_from`.
- **Live invalidation (no polling)**:
  - Whenever a session's pending attention changes (permission request/resolved, question, call approval prompt/resolution) and it has a surviving non-detached root parent, emit `hub.broadcast_peer_watches_updated(&root_parent)`.
  - On the frontend, `useDelegatedInputs(parentId)` merges `watches[].inputs` and `child_inputs` (deduplicated by `(child, kind, request_id)` and newest `prompt_revision` for `call_approval`), and invalidates whenever any folded child of `parentId` changes its `attention` counts or `callApproval` presence.
- **In-place answering**:
  - Reuse `usePermissionResponse(input.child, input.request_id)`, `DelegatedQuestionSheet`, and `useCallApprovalAnswer(input.child)` — all address the child directly without waking the parent agent.
- **Strip UX (`DelegatedInputsStrip.tsx` & `DelegatedInputRows.tsx`)**:
  - Track dismissed input keys per session (`dismissedKeysBySession`). Whenever any currently pending `entry.key` is not in the dismissed set, auto-expand the strip; clicking the header collapses it and records the current key set so it stays collapsed until a *new* request arrives.
  - Show a compact relation glyph (`↳` for delegation/spawned, `⑂` for fork) beside the task name on each row, keeping `Open task ↗` as secondary action.
  - Keep paint-only chrome and bounded height (`min(40vh, 360px)` desktop / `min(42vh, 340px)` mobile) so Mobile horizontal swipe stays jank-free.
- **Attention aggregation (`SessionAttention.tsx` & `sessionAttentionModel.ts`)**:
  - Parent row's `SessionActionBadge` counts own attention plus folded children's pending attention (`approvals`, `questions`, `other`, call approvals) without double-counting open `awaiting.inputs`.
  - In `SessionAttentionMenu`, clicking an entry for a folded child navigates to its parent session (where the auto-expanded approval strip handles it in place) rather than pulling the user out of the main agent.

### D4. Sidebar Folding Tree, Ordering, Cap & Interaction

- **Pure grouping module (`web/src/sessions/sessionChildGroups.ts`)**:
  - Eligible child: not `isManagedChild`, not `isTriggerSession`, not `trashed_at_ms`, not `sidebar_detached`, and has `parent_session_id` or `forked_from`.
  - Resolve top-most surviving, non-trashed, eligible ancestor with cycle guard (max 1 visual nesting level).
  - Require `effectiveFolder(child) === effectiveFolder(rootParent)`; otherwise hoist to top-level.
  - Orphaned children (parent deleted/trashed/missing) automatically hoist to top-level.
- **3-bucket stable ordering**:
  - Bucket 0 (`needs_attention`): `(attention.approvals + attention.questions + attention.other) > 0` or in `callApprovalSessionIds` or `status === "crashed" || status === "interrupted"`.
  - Bucket 1 (`active`): `status === "busy" || status === "starting" || (awaiting?.delegations ?? 0) > 0 || (background_tasks ?? 0) > 0`.
  - Bucket 2 (`idle`): all other states (`running`, `exited`).
  - Within each bucket preserve the incoming display order (newest-first, stable across `updated_at_ms` ticks).
- **Default collapsed & cap**:
  - Collapsed by default; device-local expanded parent ids persisted in `localStorage` under `"cowboy:session-children:expanded"`.
  - Auto-expand parent when `activeId` is one of its folded children.
  - When expanded (and not `showAll`), visible count is `Math.max(5, bucket0.length + bucket1.length)`; if `activeId` is beyond the cut, include `activeId` (or show all for that parent) so it is always visible.
  - When hidden children remain, emit a `session-child-overflow` row (`Show N more`), toggling to `Show fewer` when expanded.
- **Tree & drag/keyboard safety**:
  - New `SessionTreeRow` variants in `web/src/sessionTree.ts`:
    - `SessionChildRow`: `{ kind: "session-child"; session: SessionMeta; parentId: string; relation: "delegation" | "spawned" | "forked"; needsAttention: boolean; depth: number; folder: string | null }`
    - `SessionChildOverflowRow`: `{ kind: "session-child-overflow"; parentId: string; hiddenCount: number; expandedAll: boolean; depth: number; folder: string | null }`
  - `FolderRow.activity` aggregates folded children's `working`/`attention`/`live` counts so collapsed folders never hide active or blocked delegated work.
  - `dropTargetFolder`, `projectSessionDrop`, and `useSessionListOrdering` ignore `session-child` / `session-child-overflow` as drag sources and keep top-level drag-reorder untouched.
  - Desktop keyboard (`useSessionListCommands.ts`): on a parent row with children, `l` expands (if collapsed) or opens (if already expanded), `h` collapses (if expanded) or jumps to folder; on a child row, `h` focuses its parent row; `j`/`k` navigate all visible rows naturally.
- **Structure ratchet discipline**:
  - `web/src/sessions/SessionListRows.tsx` is at 768/800 lines. Place all new parent fold badge, child row, and overflow row JSX in a new file `web/src/sessions/SessionListChildRows.tsx`.
  - Preserve `SessionRowMemo` memoization and `tsxApiImports` layering (API fetches in `web/src/api/*`, store hooks in `.ts` adapters).

## Tasks

### Wave 1 (Parallel)

```text
id: t1
goal: Add backend SessionMeta parent/detach projection, POST /api/sessions/{id}/sidebar-detach, and all-folded-children child_inputs on GET /api/sessions/{id}/watches with live wakeups
owns:
  - components/store/src/model.rs
  - components/store/src/model/settings_keys.rs
  - src/core/session_parent.rs
  - src/core.rs
  - src/core/session_broadcast.rs
  - src/core/session_attention.rs
  - src/protocol_contract.rs
  - components/server-agent-api/src/server/agent_api/control/spawn.rs
  - components/server-runtime/src/server/startup_restore.rs
  - components/server-runtime/src/server/session_api.rs
  - components/server-routes/src/lib.rs
  - components/server-runtime/src/server/peer_notices.rs
  - components/server-runtime/src/server/peer_notices/registry.rs
  - contracts/agent-api-coverage.json
depends_on: []
context:
  - Plan: docs/design/sidebar-tasks-fold-mvp-plan.md (D1, D2, D3)
  - Read first: components/store/src/model.rs, components/store/src/model/settings_keys.rs,
    src/core/session_lineage.rs, components/server-agent-api/src/server/agent_api/control/spawn.rs,
    components/server-runtime/src/server/peer_notices/registry.rs
decided:
  - D1: SessionMeta adds parent_session_id, parent_relation ("delegation"|"spawned"), delegation_task_id, sidebar_detached; hydrated on startup_restore and on spawn::finish
  - D2: settings_keys registers SESSION_SIDEBAR_DETACHED_PREFIX ("session_sidebar_detached:"); POST /api/sessions/{id}/sidebar-detach validates ownership/visibility/non-managed/non-orchestrated, persists, broadcasts session_updated + parent peer_watches_updated; contracts/agent-api-coverage.json marks exception:browser
  - D3: GET /api/sessions/{id}/watches adds child_inputs alongside watches for all live, non-closing, non-trashed, non-detached descendants (delegation, spawned, forked) of the sender; child attention/call-approval updates broadcast peer_watches_updated to surviving root parent
verify:
  - nix develop -c just test-rust-filter "sidebar_detach|session_parent|peer_notices|settings_keys|protocol_contract"
  - nix develop -c just clippy
  - nix develop -c just structure-check
  - nix develop -c just check-compact
stop_only_if:
  - A module-edges-baseline cycle prevents wiring a helper within the owned files
executor: codex/sol-6-2-max — multi-crate Rust changes touching SessionMeta, startup restore, visibility/authorization checks, and live broadcast concurrency
```

```text
id: t2
goal: Implement frontend wire types, detach API, pure sidebar child-folding tree & ordering/cap logic, and unified child-inputs subscription/model
owns:
  - web/src/protocol.ts
  - web/src/api/peerWatchesApi.ts
  - web/src/api/sessionDetachApi.ts
  - web/src/sessions/sessionChildGroups.ts
  - web/src/sessions/sessionChildGroups.test.ts
  - web/src/sessions/useSessionChildFold.ts
  - web/src/sessionTree.ts
  - web/src/sessionTree.test.ts
  - web/src/delegation/delegatedInputsModel.ts
  - web/src/delegation/delegatedInputs.test.ts
  - web/src/usePeerWatches.ts
  - web/src/delegation/useDelegatedInputs.ts
  - web/src/sessionAttentionModel.ts
depends_on: []
context:
  - Plan: docs/design/sidebar-tasks-fold-mvp-plan.md (D1, D2, D3, D4)
  - Read first: web/src/protocol.ts, web/src/sessionTree.ts, web/src/SessionFolderUi.tsx,
    web/src/delegation/delegatedInputsModel.ts, web/src/usePeerWatches.ts, web/src/sessionAttentionModel.ts
decided:
  - D1/D2: SessionMeta wire fields + ChildPendingInput type; setSessionSidebarDetached API in web/src/api/sessionDetachApi.ts
  - D3: peerWatchesApi parses watches + optional child_inputs; delegatedInputsModel merges & deduplicates them with relation tag and clear headlines; useDelegatedInputs revalidates on folded-child attention/callApproval changes; sessionAttentionModel aggregates folded children attention
  - D4: sessionChildGroups.ts implements 1-level root-parent resolution, cycle/orphan/cross-folder handling, 3-bucket stable sort, max(5, urgent+active) cap, activeId reveal; sessionTree.ts emits SessionChildRow and SessionChildOverflowRow without breaking existing callers or drag-drop helpers
  - Keep all API calls in web/src/api/* and hooks in non-JSX .ts files (tsxApiImports)
verify:
  - nix develop -c bash -lc 'cd web && bun run typecheck && bun run lint && bun run test'
  - nix develop -c just structure-check
stop_only_if:
  - Existing tests outside owned files strictly require editing non-owned files due to SessionTreeRow union expansion
executor: codex/sol-6-2-medium — pure TypeScript data models, tree algorithms, hooks, and Bun unit tests from a complete specification
```

### Wave 2 (Depends on Wave 1 integration commit)

```text
id: t3
goal: Deliver Desktop & Mobile sidebar folded child rows with Detach UX, auto-expanding main-agent approval strip, Attention Inbox parent routing, and light/dark browser conformance
owns:
  - web/src/sessions/SessionListChildRows.tsx
  - web/src/sessions/SessionListRows.tsx
  - web/src/sessions/SessionListMenus.tsx
  - web/src/sessions/useSessionListState.ts
  - web/src/sessions/useSessionListOrdering.ts
  - web/src/sessions/useSessionListCommands.ts
  - web/src/SessionList.tsx
  - web/src/SessionAttention.tsx
  - web/src/delegation/DelegatedInputsStrip.tsx
  - web/src/transcript/DelegatedInputRows.tsx
  - web/src/delegatedInputsBrowserConformance.tsx
  - web/src/sessionFoldBrowserConformance.tsx
depends_on: [t1, t2]
context:
  - Plan: docs/design/sidebar-tasks-fold-mvp-plan.md (D2, D3, D4)
  - Visual reference: /srv/storage/fast0/agent/worktrees/cowboy/cowboy-ui-system/storybook/src/stories/Drafts/DesktopWorkspaceSidebar.tsx
  - Read first: web/AGENTS.md, web/src/sessions/SessionListRows.tsx, web/src/delegation/DelegatedInputsStrip.tsx,
    web/src/transcript/DelegatedInputRows.tsx, web/src/SessionAttention.tsx
decided:
  - Keep SessionListRows.tsx strictly under 800 lines by placing parent fold pill, indented child row, and overflow row components in SessionListChildRows.tsx
  - Parent row shows compact fold toggle (↳ N / ⑂ M + spinner/warning tone + chevron); child row shows indented guide, status/fork glyph, truncated title, Desktop hover/focus ↗ Detach button; Desktop & Mobile session menus include "Detach to top-level"
  - Drag-reorder ignores session-child / session-child-overflow; Desktop keyboard supports l/h expand/collapse on parent and h jump-to-parent on child
  - DelegatedInputsStrip auto-expands on any new pending key per session and stays collapsed after manual dismiss until a new key arrives; DelegatedInputRows displays ↳/⑂ relation glyph; paint-only chrome preserved
  - SessionAttentionMenu routes folded child entries to their parent session so approvals finish in place in the main agent
  - Do not modify web/src/App.tsx or Composer CM6 code
verify:
  - nix develop -c bash -lc 'cd web && bun run typecheck && bun run lint && bun run test'
  - nix develop -c just structure-check
  - Light & dark browser conformance for delegated-inputs and session-fold (tools/idb-browser-conformance.ts or just cdp-browser-conformance)
  - nix develop -c just check-compact
stop_only_if:
  - Focusing the parent approval strip from SessionAttentionMenu requires changes outside owned paths (such as App.tsx)
executor: antigravity/gemini-neon-high — Desktop & Mobile UI layout, visual density, interaction polish, and light/dark UX conformance
```
