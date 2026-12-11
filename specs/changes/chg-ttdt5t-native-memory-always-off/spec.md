# Standard Claude and Codex always disable native automatic memory

## Symptom & Reproduction

`req-6d3m8f` only guaranteed that *enrolled* standard sessions disable native
automatic memory, and described the unconditional Claude launcher setting as a
"current implementation boundary" that might later change. `AGENTS.md` likewise
said unenrolled runtimes "retain their native behavior". Read literally, a
standard Claude or Codex session that runs with native automatic memory
enabled (for example, when Zion is not enrolled or fails to open) looked
acceptable.

## Root Cause

The owner decision is that Zion is the only long-term memory for standard
Claude and Codex sessions. Native automatic memory being enabled in such a
session is a defect, not a supported unenrolled mode. The requirement text
predated that decision and hedged instead of stating it.

The implementation already matches the decision: the Codex manifest passes
`memories.generate_memories=false` and `memories.use_memories=false` on every
launch, and the Claude launcher sets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` after
the inherited environment, independent of Zion enrollment.

## Fix & Regression Guard

- Restate `req-6d3m8f` as an unconditional rule for standard Claude and Codex
  adapters, independent of enrollment or Zion availability.
- Add a regression test that the Claude launcher sets the switch
  unconditionally inside its environment block, after the inherited
  environment. The launcher code is unchanged, so no Plugin release is needed.
- Remove the hedging sentences from `AGENTS.md` and update incoming links to
  the renamed requirement heading.

Provider variants (`claude-deepseek`, `codex-deepseek` and the other
worker-bridged Providers) are out of scope; `req-6d3m8g` still governs them.

## Delta

### MODIFIED req-6d3m8f @ sha256:7f92c3a3a0cd: Standard adapters always disable native long-term memory

Zion is the only long-term memory for standard Codex and Claude sessions.
Their adapters turn native automatic memory off on every launch, whether or
not the session is enrolled in Zion and whether or not Zion opens, and never
read or rewrite native memory databases. An inherited environment or user
configuration cannot turn it back on. A standard session running with native
automatic memory enabled is a defect.

- Codex is started with `memories.generate_memories=false` and
  `memories.use_memories=false`.
- Claude Code gets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, applied after the
  inherited environment.

Running sessions keep their recorded Plugin generation.

- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::codex manifest declares signed delegation_profiles.executor_v1 without disabling hooks or plugins`
- Verified-by: `test:tools/memory-provider.test.mjs::standard Claude launches always disable native automatic memory`

## Verification

- Verified-by: check:docs-index-check
