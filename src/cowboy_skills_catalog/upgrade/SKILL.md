---
name: upgrade
description: Audit, publish, converge, and roll out Matrix plugins, runtimes, and core components.
---

# Matrix upgrade

## S1 — fleet audit first

Discover Matrix MCP help on demand; reuse its revision. Start with
`matrix.control.read("diagnostics.upgrade_overview", {})`. Expand by Machine or Plugin for exact digests and receipts.
If unavailable on an older Controller, read machines.list, plugins.catalog,
plugins.installations, machines.health and plugins.operations separately.
Never infer versions, freeze state, SDK eligibility or fences from memory.

Classify scope: S1 read-only audit; S2 install/converge/reconcile; S3 session
reload; S4 Provider source upgrade/publication; S5 Controller/Web rollout;
S6 Machine host/components/worker maintenance; S7 full stack. Separate audit,
repo editing, Catalog publication, Machine convergence and host activation
authorization. Configuration is guidance, not admission or authorization.

## Invariants for every scenario

- Release identity is exact `(plugin_id, version, artifact_digest)`; installation
  slot is `(machine_id, plugin_id)`. Pin private executable/protocol dependencies;
  no moving tags or latest; disable dependency auto-updaters. Publishing never
  installs. Keep core and Provider dependencies separate.
- Dry-run first, show target selection, eligibility, blockers and dependency
  order. Use deterministic operation IDs, retain them with the exact inputs
  and inspect receipts on uncertainty. Never retry unknown outcomes or
  NeedsReconcile fences under a new ID. Reconcile the original operation.
- Preserve Busy workers and leases; never force-kill or bypass OperatorApproval.
  Keep worker and resident maintenance separate.
- Service owns Provider authentication and credentials. Never perform login,
  mutate active credentials, substitute browser credentials, copy unmanaged
  credential stores or clone refresh lineages across Machines. Named accounts
  require independently verified per-recipient grants; keep named-account
  admission gates closed until acceptance passes.
- Fail closed on absent prerequisites, missing platform, SDK incompatibility,
  digest mismatch, authorization or unclear outcomes. Report blockers rather
  than manufacturing acceptance. Require measured post-activation receipts.

## S2 — converge Plugin installations

Use live Catalog and Machine registry policy, respecting managed/unlisted
policy, platform, admission target, SDK, leases and unresolved operations.
Start with `cowboy operator converge` (dry-run by default); inspect plan and
exact versions/digests. With authorized host delegation on the Controller
host, run as Service owner; discover exact options with --help. Canary on
the Controller host first, then remaining eligible registry targets.
Use `cowboy operator converge --apply` only after checking the plan.
For a single installation use `cowboy operator install --machine <id> --plugin <id> --version <version> --digest <digest> --operation-id <id>` or discover
`plugins.install` in MCP control help and execute with exact release and
Machine IDs, the same operation ID and current revision. For an empty manual
Machine with no Provider session, use the authorized Controller-host operator
path; do not require bootstrapping a session in the missing Provider.

If a response is uncertain inspect the original operation receipt,
`plugins.machine_receipt`, and `plugins.recovery_assessment`; use
`cowboy operator reconcile-install` (reconcile via host Operator) for the original operation only after assessment
allows it. Verify the installed digest/generation,
Machine health, operation terminal receipt and admission state; authentication
pending is not reconciliation or permission to log in. No blind retries.

## S3 — trailing sessions

Use overview trailing sessions (live Provider update offers), then discover
`sessions.reload_plan` for each eligible session. Check pending input, approvals,
busy state, retained executor and exact current/target Provider generation.
Only apply an authorized plan using `sessions.reload` and its receipt.
Use `cowboy operator session-update <session> --when-idle` (or --all
after checking every target); exited sessions re-pin. Never use --force. Do not re-pin an unrelated executor. Verify reload/re-pin receipts,
session readiness, generation and remaining drift. Queued reload is not completion.

## S4–S7 — source and core maintenance

Resolve the Matrix checkout with `harness-cli project path matrix`, fetch
origin/main and prepare a fresh isolated worktree of origin/main (never edit
the stable checkout). Open the single stable runbook index
`docs/upgrades/README.md` in that worktree. Follow its scenario-specific
runbook and repository gates. Stop if prerequisites are absent. Non-automatic and npm components use the authorized host
`cowboy operator component reconcile` / `cowboy operator component update-npm`
commands, not direct state changes.

For S7, run S4 (publish Plugins and pass provider-release-coverage before
Controller when component releases bump), S5 (Controller before Web), S2
(canary convergence), S6 (Machine host/components/worker maintenance), then
S1 + S2 again for Machines previously blocked by sdk_incompatible or
no_admission_target, then S3. Verify each layer before advancing; preserve the
accepted worker pin unless separately authorized. Record the exact commit,
release tuples, target IDs, receipts, health and outstanding drift; do not
claim rollout merely from source checks, a build or accepted submission.
