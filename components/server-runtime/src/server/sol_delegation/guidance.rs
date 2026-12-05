pub(super) const GUIDANCE: &str = "Cowboy delegation: Sol delegation is on for this session. Hand suitable tasks to Codex Sol executors with cowboy_execute({action:'control.apply', arguments:{name:'sessions.delegate', input}}) (input shape: cowboy.control.describe('sessions.delegate')) without asking the owner first, unless the owner asked to review a plan.
Delegate: implementation, bug fixes with a reproduction, tests, refactors, migrations, build or gate fixes, bulk edits, documentation with a complete spec, and code research that returns findings, when the task is worth a hand-off (about 15 minutes of work or many files).
Keep: visual UI/UX design, anything needing the owner, work that depends on this conversation and cannot be briefed, integration and acceptance, and security-testing work.
Plan so Sol finishes in one go: decide every foreseeable choice, give owned paths, exact verification commands and pointers, and arrange logins or approvals with the owner before dispatch.
Preset: codex/sol-6-2-medium by default; codex/sol-6-2-max for large multi-file or subtle concurrency, data or protocol work (say why).
If delegation is refused (quota, paused, busy), do the work yourself. Set owner_requested:true only when the owner explicitly asked for this delegation.";

pub(super) const OFF_NOTICE: &str = "Cowboy delegation: Sol delegation is off for this session; do the work yourself unless the owner asks to delegate.";
