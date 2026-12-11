# Provider-neutral calls, reviews and delegation from declared capabilities

## Context

Owner requirement (2026-12-11, Columbus `chg-ty9hns` D.14): whether another
session can call, review with, or delegate to a Provider must be a global,
data-driven property. Matrix core must not name Providers, presets or model
families for these decisions. The immediate driver is `matrix-pi-*` (official
Pi CLI runtime with OpenAI, DeepSeek and later Gemini), which today cannot be
a call target at all; the same hardcoding blocks every future Provider.

Hardcoded Provider knowledge on `origin/main` (2026-12-11):

| Decision | Hardcoded today | Location |
| --- | --- | --- |
| Who can be a call target | `CALL_TARGETS = ["codex","claude-code","antigravity"]` | `components/server-runtime/src/server/agent_tools.rs:25` |
| Default enabled targets | `DEFAULT_CALL_TARGETS = ["codex","claude-code"]` | `agent_tools.rs:29` |
| Context-only targets | `CONTEXT_ONLY_TARGETS = ["antigravity"]` | `agent_tools.rs:36` |
| Same family | `claude*` / `codex*` prefix match | `agent_tools.rs:114-122` |
| Reviewer model classification | unqualified model names; unknown Providers treated as Claude family | `managed_calls/selection.rs:35-53,709-751`, `runner.rs:888-898` |
| Executor profile selection | Codex and Antigravity only | `server-agent-api/.../control/delegate.rs:123-144`, `session_api/delegation_creation.rs:35-47` |
| Durable worker execution ledger | `provider == "antigravity"` | `src/worker/execution_launch.rs:261-265` |
| Native-only credential custody | `NATIVE_ONLY_PROVIDERS = ["claude-code"]` | `components/wire/src/provider_account.rs:382` |
| Portable delivery restriction | `provider == "antigravity"` | `server-accounts/.../portable.rs:247-260` |
| Named-only accounts | `NAMED_ONLY_PROVIDERS` list | `components/store/.../provider_accounts` |
| Tools preference validation | invalid target resets the policy to built-in defaults | `agent_tools.rs:703-727,764-770,859-879` |

Related approved work: `chg-tn61bc` (model facts keyed by model, agent cards,
one resolver, risk classes). This change relies on its model facts for model
identity and does not redefine the resolver; it removes the Provider-id
branches the resolver and its neighbours still depend on.

## Options & Trade-offs

1. **Add `matrix-pi-*` to each list.** Smallest diff, but repeats the problem
   for every new Provider and contradicts the owner requirement. Rejected.
2. **Provider manifests declare capabilities; owner policy decides use;
   model facts give identity (chosen).** Every branch above becomes a lookup in
   signed data or owner policy, with shipped defaults that reproduce today's
   behaviour exactly.
3. **Owner policy only (no manifest capabilities).** Policy cannot prove a
   Provider enforces read-only execution or structured output; those are
   properties of the signed runtime. Rejected.

## Decision & Invariants

### Sources of truth

1. **Capabilities live in the signed Provider manifest.** A Provider is a
   call target only if its manifest declares
   `runtime.managed_profiles.read_only_v1` and its publisher is first-party.
   The manifest also declares, per Provider: `calls.context_only` (split-only
   keeper execution with proxy-enforced schemas, today Antigravity),
   `calls.structured_output: "enforced"` (required for non-context-only
   targets of schema-bearing purposes), `delegation_profiles.executor_v1`,
   `runtime.execution_ledger_v1` (durable worker execution ledger),
   `authentication.custody: "native_only" | "portable"` and
   `authentication.named_only`.
2. **Use is owner policy.** Which targets are enabled, which join Auto, the
   defaults, per-purpose reviewer rows and approval gates are owner policy
   (Tools policy plus the routing table of `chg-tn61bc`), editable in the Web
   UI and through Matrix MCP. Shipped defaults are data
   (`models/routing.json` and a shipped default Tools policy), not code:
   Codex and Claude Code enabled, Antigravity opt-in, every other Provider
   opt-in.
3. **Identity comes from model facts.** Every signed preset resolves to a
   `models/models.json` entry (`chg-tn61bc` validation). Same-model and
   same-family exclusion compare `vendor`, `family` and `id` of those entries,
   never Provider-id prefixes, so `matrix-pi-openai` `openai/gpt-6.2-sol` and
   Codex `gpt-6.2-sol` are the same model.
4. **Gates are policy rows keyed by model identity.** The Astra Max approval
   gate and the Fable explicit-request gate become shipped policy entries
   matching model facts (`gpt-6.2-astra` with effort `max`; family `fable`),
   enforced by the same server-verified channels as today, wherever the model
   is offered.

### Behaviour

5. **Admission.** `calls.start`, `review.start`, `sessions.delegate`, Auto
   selection and capability discovery derive the candidate set from installed
   manifests with the capabilities in 1, filtered by owner policy, and refuse
   with the existing typed codes. A target whose manifest loses a capability
   is refused at execution, never silently replaced.
6. **Persisted policy.** Saved Tools preferences are validated structurally
   (shape, known purposes). Unknown or unavailable targets are kept as saved
   and refused at execution; validation never resets the policy to defaults.
7. **Executor profile.** Profile selection and creation-time validation use
   `delegation_profiles.executor_v1` from the exact pinned package for every
   Provider.
8. **Execution ledger.** The worker opens the durable execution ledger for
   every Provider declaring `runtime.execution_ledger_v1` (Antigravity's
   manifest declares it; behaviour unchanged).
9. **Credentials.** Native-only custody, named-only accounts and portable
   delivery follow the manifest declarations in 1. Portable credentials are
   delivered only to Machines that have a Provider of the credential's scope
   installed; wipes still reach every enrolled Machine. Claude Code declares
   native-only custody and keeps its OVH-only runtime filter; nothing here
   weakens `claude-code=ovh`.
10. **No Provider ids in core decisions.** A repository check fails when a
    Provider-id string literal appears in the call, review, delegation,
    selection, ledger or credential-delivery modules listed in the check's
    configuration. Fixtures, migrations of persisted data and the shipped
    default policy files are the only allowed exceptions.

### API-key usage card (Columbus `chg-ty9hns` G.25)

11. **Prices are model facts.** `models/models.json` gains a versioned
    `pricing` block under `offered_by.<provider>` for `billing: "api"`
    (input, cached read, cache write, output per million tokens, long-context
    tiers, `source`, `verified_at`), refreshed by the upgrade flow.
12. **Spend read model.** The Controller aggregates `turn_cache_facts` per
    provider account across Providers and Machines for the current billing
    period and prices them with the facts in 11. Turns with an unknown model or
    no usage are counted as unpriced. The read model never claims to be
    remaining organization credit.
13. **Owner-configured allowance.** An API-key account carries optional
    metadata `monthly_allowance_usd` and `allowance_reset_day`; the account
    card shows Matrix-observed spend, the allowance, the reset date and the
    coverage note. The adapter-reported usage of failed turns
    (matrix-pi ACP error `data.usage`) is counted.

### matrix-pi enablement

14. `matrix-pi-*` manifests declare `read_only_v1` (launch argument
    `--matrix-pi-profile=read-only-v1`), `calls.structured_output:
    "enforced"` and `execution_ledger_v1` once this change ships, and
    `executor_v1` when Columbus `chg-ty9hns` D.17 is met. `matrix-pi-openai`
    becomes a named-only `openai-api-key-v1` scope.

## Migration / Compatibility

1. **Release N (tolerance):** manifests gain the new declarations;
   Controller and worker read them but keep today's branches. Shipped default
   policy files added. No behaviour change.
2. **Release N+1 (shadow):** every decision is computed both ways; mismatches
   are logged as typed signals. Exit criterion: zero mismatches for existing
   Providers over 3 days of normal use on Hawk.
3. **Release N+2 (switch):** the data-driven path decides; the hardcoded lists
   and Provider-id branches are deleted and the repository check is enabled.
   Includes a Hawk Controller, Web and Machine worker deployment.
4. **Persisted Tools preferences** keep their stored targets unchanged; no
   storage migration. The usage-card metadata (13) is additive.

## Delta

### ADDED req-pncap1: Call targets come from declared capabilities and owner policy
- A Provider is admitted as a call, review or delegation target only when its
  signed manifest declares the required capability and owner policy enables
  it; Matrix core holds no Provider, preset or model-family list for these
  decisions, and shipped defaults are data.
- Verified-by: manual:shadow-release mismatch log shows zero differences for existing Providers, and a `matrix-pi-openai` read-only review is admitted without code naming it

### ADDED req-pnmdn2: Same-model and gate rules use model identity
- Same-model and same-family exclusion, and model approval gates, compare
  model facts identities, so one model offered through two Providers is
  treated as one model.
- Verified-by: manual:a Codex caller is refused a `matrix-pi-openai` review on the same GPT-6.2 model, and the Astra Max gate applies to Astra offered by any Provider

### ADDED req-pnpq73: Persisted call policy is never reset by validation
- Saved Tools preferences are validated structurally; unknown or
  unavailable targets are kept and refused at execution.
- Verified-by: manual:a saved policy naming an uninstalled Provider survives Controller restart unchanged and its calls are refused with a typed code

### ADDED req-pnspd4: API-key accounts show priced, coverage-labelled spend
- API-key account cards show Matrix-observed spend for the billing period,
  priced from versioned model facts, against an owner-configured allowance,
  with unpriced coverage disclosed.
- Verified-by: manual:the OpenAI API card on Hawk shows month-to-date spend, the configured USD 200 allowance, the reset date and its coverage note

## Verification

- Verified-by: manual:Matrix gate `just check` and the provider-id literal check pass on release N+2
- Verified-by: manual:Hawk acceptance: Claude Code delegates a read-only review to `matrix-pi-openai` that returns a schema-valid result and cannot write; existing Codex, Claude Code and Antigravity call behaviour is unchanged
