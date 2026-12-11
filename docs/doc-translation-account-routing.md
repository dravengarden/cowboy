# Document translation on a named Codex account

Status: design, pending review. Amends [`req-9d4t6e`](../specs/domains/doc-translation.md#req-9d4t6e-translation-is-opt-in-and-refresh-free).

## Problem

The Codex translation route (`components/server-runtime/src/server/doc_translation/codex_transport.rs`)
spawns `codex app-server` inside the Controller process and reads
`$CODEX_HOME/auth.json` or `$HOME/.codex/auth.json` of the Controller's OS
user. That is the legacy Service `default` Codex home. Codex is a
`retired_default_providers` member: no Matrix component refreshes or
distributes that file any more. Named Codex accounts keep their credential in
the account's Service vault, replicated to every Machine at account scope
([`req-a8k2pb`](../specs/domains/accounts/provider-accounts-and-isolation.md)),
and any Machine's refresh is compare-and-swapped into the vault and delivered
everywhere (`portable/refresh.rs`).

Observed on Hawk (2026-12-11): the Controller user's `~/.codex/auth.json`
was last refreshed 2026-11-28 and its access token expired 2026-12-08, while
the default named Codex account (`OpenAI · Pika`) was `ready`, generation 3,
`distribution_state=current`, updated 2026-12-10. Every translation request
since 2026-12-08 failed closed (`auth_refresh_required`), the persistent
cache is empty, and the owner cannot select which account translation uses.

Secondary defects: a failed block shows only `Translation failed` with no
reason, and the owner reported not seeing the degraded notice.

## Goals

1. Codex translation uses a **named Codex account's vault credential**,
   exactly the credential its sessions use, so one sign-in (on OVH or any
   Machine) serves translation on every Machine.
2. The account is configurable; the default follows the owner's Codex
   default account (`registry.defaults.codex`) at request time.
3. The Controller never reads, copies or spawns with a Provider credential
   file. The legacy `~/.codex` path is removed, not kept as a fallback.
4. Translation remains refresh-free: it never redeems a refresh token. Token
   lifetime is owned by sessions, sign-in and the vault refresh CAS.
5. Every failure names its reason in the reader.

Non-goals: OpenAI-compatible API-key routes (`openai`, `deepseek`,
`gemini`, `openai-compatible`) keep their current behaviour; moving them onto
portable API-key accounts is a separate change. Idle renewal for Codex
(`idle_renewal` declaration) is out of scope; see Risks.

## Design

### D1. Execution on a Machine in the account's replica scope

Translation for the `codex` provider runs on a Machine through the existing
portable-collector path used by `CollectPortableUsage`:

- New wire command `MachineCommand::TranslatePortableBlocks { request_id,
  request: Box<PortableTranslationRequest> }`, Machine protocol **75**
  (`PORTABLE_TRANSLATION_PROTOCOL_VERSION`). Answered only by
  `MachineEvent::PluginHostResponse`.
- `PortableTranslationRequest` (`deny_unknown_fields`):
  `account_id`, `plugin_id`, `plugin_version`, `generation_digest`,
  `auth_generation`, `model`, `effort`, `target_lang`, `prompt_version`,
  `blocks: Vec<{id, en_markdown}>` (≤ 64 blocks, ≤ 256 KiB total, same bounds
  as the HTTP route), `expires_at_ms`.
- The Machine refuses unless the exact release is active, the account
  replica is exactly `auth_generation` before and after the run, and
  `expires_at_ms` has not passed. It reserves the account with
  `HolderKind::Usage` (same admission class and busy semantics as usage), then
  runs the signed collector with `"operation": "translate"` in the account's
  replica scope — the environment a session on that account receives —
  never a Machine/Service credential.
- Only a bounded payload `{"translations": {id: markdown}, "tokens_used": n}`
  (≤ 512 KiB) or a closed reason code leaves the Machine.

### D2. Codex collector `translate` operation (plugin release)

`plugins/codex/collector/index.js` gains `operation: "translate"`:

- Starts `codex app-server --stdio` with the same refresh-refused spawn
  options as refresh-free usage (`CODEX_REFRESH_TOKEN_URL_OVERRIDE` →
  unreachable), `features.memories=false`, `analytics.enabled=false`, no MCP
  servers, an empty temporary cwd, `sandbox: read-only`,
  `approvalPolicy: never`, an **ephemeral** thread with the translation
  system prompt, and `turn/start` with the JSON `outputSchema`. This is the
  protocol currently in `codex_transport.rs`, moved verbatim.
- An expired/unauthorized credential returns the existing closed
  authentication-required code; it never retries with refresh.
- `collector/portable-account.json` adds `"translation": "ephemeral_turn"`.
  The Controller routes translation only to releases whose signed
  declaration names it (parsed like `RefreshFree`), so an older release
  is never asked.

The prompt, schema and result parsing move with it; the Controller keeps the
deterministic validator (`validator.rs`) and verifies every returned block as
today — a Machine-produced translation is untrusted input.

### D3. Account and Machine selection

Preferences (`doc_translation` scope) gain two optional fields:

- `account_id: Option<ProviderAccountId>` — `None` means "follow the Codex
  default account". Resolved per request from the account registry. The
  account must be a `codex` account that is enabled, not revoking, with a
  portable credential `authentication_state = ready`. Otherwise the request
  degrades (`account_unavailable` / `sign_in_required`) without a fallback
  to another account.
- `machine_id: Option<String>` — `None` means automatic. Candidates are
  connected Machines with protocol ≥ 75, an exact active Codex release whose
  declaration offers translation, and account admission available. Automatic
  order: the Service config list `doc_translation.machine_order` (default
  `["ovh"]`), then remaining candidates by Machine ID. One Machine per batch;
  a `machine_unavailable`/`account_busy` reply tries the next candidate once,
  an authentication failure does not.
- Writes validate that a named `account_id` exists and is a Codex account;
  `machine_id` is validated against enrolled Machines. Unknown keys are still
  ignored on read (existing `from_value` behaviour).

### D4. Route identity, cache and budget

- Cache identity (`route_hash`) stays provider/endpoint/model/effort: the
  same model translating the same source is account-independent, so
  existing verified entries remain valid across account switches.
- The daily budget bucket becomes `codex:account:<account_id>` for the Codex
  route (was provider+endpoint), so two accounts do not share a counter.
- `provider_model_label` is unchanged; the stats endpoint additionally
  reports the resolved account label and the Machine of the last batch.

### D5. Errors and UI

Closed degraded codes returned by `POST /api/doc-translation/blocks`:
`sign_in_required` (account credential expired or signed out — message
names the account label), `account_unavailable`, `machine_update_required`
(no Machine/release offers translation), `machine_unavailable`,
`daily_budget_exceeded`, `missing_api_key` (non-Codex routes). The old
`auth_refresh_required` code and its "resume a Codex session" text are
removed.

Web:

- Each failed block shows its closed reason (`Translation failed · <short
  reason>`), with Retry (`R`) unchanged.
- The degraded notice is shown on every reader surface that renders
  translated rows (standalone Doc reader, in-session review tab, Mobile
  sheet); the in-session tab regression the owner reported is covered by a
  browser conformance case.
- Settings → Document translation adds **Account** (`Default (<label>)` or a
  named Codex account) and **Machine** (`Automatic` or a connected Machine)
  for the Codex provider.

### D6. Removal

Delete `codex_transport.rs`'s Controller-side spawn path, the
`CODEX_HOME`/`HOME` credential lookup, `inspect_codex_auth_expiry` and its
JWT parser. Translation never touches a credential file on the Controller.

## Spec change

Replace `req-9d4t6e` text with: translation is disabled by default; the
default Codex route is `codex/gpt-6-luna:low` on the owner's default named
Codex account, executed on a Machine in that account's vault replica scope at
the vault's current generation; the Controller reads no credential file;
translation never redeems a refresh token and an expired credential degrades
with `sign_in_required` naming the account. Add `req-9d4t6f` (account and
Machine selection) and `req-9d4t6g` (failure reasons visible per block and
degraded notice on every reader surface). Verified-by entries follow the
tests below.

## Tests

- Wire: `PortableTranslationRequest` round-trip and `deny_unknown_fields`;
  protocol gating below 75.
- Machine: refuses wrong release, wrong/advancing `auth_generation`, expired
  request, oversized payload; runs only with the account replica scope (no
  Service home in the environment).
- Collector (node test): `translate` spawns with the refresh-refused env,
  ephemeral thread, read-only sandbox, no MCP; maps 401 to the closed auth
  code without retry.
- Controller: default-account resolution follows `defaults.codex`; disabled
  /revoking/not-ready accounts degrade without fallback; candidate ordering
  and single failover; a returned translation still goes through the
  validator; budget bucket per account; no code path reads `auth.json`.
- Web: per-block reason text; degraded notice in the in-session review tab;
  settings fields round-trip.

## Rollout

1. Matrix Machine protocol 75 to all Machines (Hawk, Falcon, OVH, MacBook
   Air) through the normal Machine release.
2. Codex plugin release with the `translate` operation and declaration.
3. Controller + web. Until a Machine qualifies, translation degrades with
   `machine_update_required` (it already fails today).
4. Acceptance: translate one real spec in ZH on Hawk with the default
   account; verify the cache fills and no process on the Controller opens
   `~/.codex/auth.json` (strace-free check: the code path no longer exists).

## Risks

- **Idle expiry.** If no Codex session runs for ~10 days, the vault
  credential's access token expires and translation degrades with
  `sign_in_required` until a session or sign-in refreshes it. Codex's
  declaration offers no `idle_renewal`; adding it is a follow-up. The message
  tells the owner which account to use.
- **Machine load.** Each batch starts one short-lived `codex app-server` on
  the chosen Machine (as the Controller does today on Hawk). Concurrency stays
  bounded by `DOC_TRANSLATION_MAX_CONCURRENCY`.
- **Version skew.** Old Machines/releases are excluded by protocol and
  signed declaration; nothing falls back to the Controller.
