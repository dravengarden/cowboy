# `sessions.delegate`: one validated action to hand a task to an executor

Status: decided design, 2026-12-04. Thin wrapper over `sessions.create`; no new
state machine. Strategy (planning, choosing executors, verification) stays in
the `deep-plan` / `dispatch-plan` skills.

## Why

Delegations dispatched with raw `sessions.create` repeatedly failed on
mechanical details: presets must be `provider/preset`, `cwd` must be a
workspace id, executors start from the default branch and miss unmerged
predecessor commits, every brief repeated the executor contract, and executors
could not read the planner's review results so the planner pasted them (its
own output tokens). This action makes those steps deterministic.

## Action

`control.apply` name `sessions.delegate`, input:

```ts
{
  preset: string,                 // required, "provider/preset"; provider derived from it
  cwd?: string,                   // workspace id; default: the caller's execution workspace
  machine_id?: string,            // default: the caller's execution Machine
  title: string,                  // as sessions.rename
  task_id: string,                // [A-Za-z0-9._-]{1,64}
  owns?: string[],                // <= 32 repo-relative paths/globs, informational
  base?: {commit: string} | {branch: string}, // commit = full 40/64-hex SHA
  brief: string,                  // the task text written by the planner, <= 64 KiB
  share_calls?: string[],         // <= 8 managed call ids owned by the caller
  wait_ms_before_async?: number   // passed through to the sessions.create wait
}
```

## Behaviour

1. **Validate before creating anything**, each with a fixed, actionable
   refusal that echoes no input: preset format and existence for that
   Provider (`preset_unavailable` with the valid ids); workspace id
   (`unknown_workspace` with the valid ids); Machine placement (same rules as
   `sessions.create`); `task_id` and `base` formats; `share_calls` ownership
   and terminal state (`call_not_shareable`).
2. **Compose `initial_prompt`** deterministically:
   - a header: `[Cowboy delegation] task <task_id> from <planner session id>
     ("<planner title>"); owned paths: <owns or "as stated below">`;
   - if `base`: `First, before anything else: git merge --no-edit <sha>` (or
     `git fetch origin <branch> && git merge --no-edit origin/<branch>`), and
     report a merge conflict as `blocked` without resolving unrelated code;
   - if `share_calls`: one line per call naming how to read it
     (`cowboy.calls.result("<id>",{offset:0,chars:12000})`);
   - the planner's `brief`;
   - the executor contract, a versioned constant `EXECUTOR_CONTRACT_V1` with
     exactly the contract block of the `dispatch-plan` skill (STATUS /
     QUESTION / EVIDENCE lines, stop only for listed cases, finish within the
     turn, no reviews, integrate latest default branch and re-verify, commit,
     report once).
3. **Create** through the existing `sessions.create` path with `notify:true`
   (forced) and the composed prompt, inheriting all its authorization, the
   creator link, placement and the `wait_ms_before_async` behaviour.
4. **Record** a session setting `delegation_task:<child>` =
   `{task_id, owns, planner, base, contract: "v1", shared_calls}` written with
   the creator link, readable through `sessions.info` (`delegation` field) and
   shown as the task id in the Tasks pane watch row.
5. **Shared call reads.** `calls.result` / `calls.inspect` from the child
   session are allowed for exactly the ids in its `shared_calls`, when the
   call's parent is the child's creator and owner matches. Read-only; never
   continue, cancel or reuse. Revoked automatically when the child or the
   call is deleted.
6. **Receipt**: the `sessions.create` receipt plus `task_id`.

## Out of scope

Workspace start-point at a commit on the Machine (the `base` merge step is the
v1 mechanism), any new delegation state or lifecycle, executor reviews.

## Tests

Validation refusals (each case, nothing created); prompt composition (with and
without base/share_calls; contract constant included verbatim); creation
through the same path (notify forced, wait passthrough); setting recorded and
exposed; shared reads allowed only for listed ids, creator's calls, same
owner, terminal state; denied for other sessions and after deletion; receipt
replay.
