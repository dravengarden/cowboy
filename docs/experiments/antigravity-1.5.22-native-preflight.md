# Antigravity 1.5.22 native pre-code observations

The official Linux x86-64 CLI ran with a fresh fixture home and a loopback-only Gemini-compatible model fixture. The probes used synthetic inputs. The raw summaries `phase2-agy-precode-validated.jsonl` and `phase2-agy-lifecycle-checked.jsonl` refer to per-fixture wire logs under this worktree's `target` directory.

| Verified release archive | SHA-256 |
| --- | --- |
| [1.5.19](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.19), Linux x86-64 | `971a4aa707fb0886d4e1df5f1f50bad7b01aa492d0b1f13df4ea7402e96dae90` |
| [1.5.22](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.22), Linux x86-64 | `20bb40340b92eaa59adac40b4b7afa02da0d10eed87faeac46d89bea009c648b` |
| [1.5.22](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.22), Linux arm64 | `e30a9c3967d83cbd133db82270f2f594cecf2d69b015d233687c0b9554478df1` |
| [1.5.22](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.22), Darwin arm64 | `41c133a87705e7ac33c5cb79f180c57ab1749468874fc11d1517f4e2b5f7e3ef` |

## P1 hook failure handling

| Probe | Rust hook path | JavaScript hook path |
| --- | --- | --- |
| Nominal installed hook | Native read blocked | Native read blocked |
| Missing command | Native read blocked | Native read blocked |
| Unparseable hook configuration | Native read reached the model | Native read reached the model |
| Hook timeout | Native read blocked | Native read blocked |
| Nonzero exit | Native read blocked | Native read blocked |
| Disconnected socket in the fixture hook wrapper | Native read blocked | Native read blocked |

The nominal cases ran the existing Rust relay and JavaScript hook. The socket fault was injected by a wrapper before invoking the policy because both current hooks decide from stdin without a socket. The active launch must establish valid hook configuration before enabling a native tool.

## P2 permission and argument order

With `force_ask` and a top-level `overwrite`, `PreToolUse` preceded the ACP permission request for `write_file`, a two-hunk `edit_file`, and `run_command`. The permission request carried the original input. The write, both edit hunks, and the command used the overwritten input. `manage_task` ran the same hook, received no ACP permission request, and attempted the overwritten status action instead of the original list action in the fixture. Effective arguments need to be bound at the enforcement point.

## P3 execution and replay

- A normal turn emitted a fully idle Stop. A background command emitted a non-idle Stop and a later fully idle Stop after an automatic model invocation with no new ACP prompt. Both Stop callbacks reported execution number zero.
- A daemon was accepted as running in the background while the root reported fully idle.
- The same-process child carried its own conversation ID and the parent's root ID. The parent reported non-idle, the child finished, and the parent later reported fully idle.
- Cancelling after PreInvocation yielded the ACP cancellation receipt. Disconnecting after PreInvocation exited the CLI cleanly. Neither bounded trace emitted Stop.
- PreInvocation supplied invocation number and initial step count. Stop supplied execution number and fully idle state. The callbacks supplied conversation and root IDs without a unique identity shared by every foreground and autonomous start.
- `update_steps` preserved done, skipped, and failed in live tool updates and in the replay observed through `session/load`. The observed projection was on tool calls.

A separate run of each release reproduced automatic continuation after a finite background command. Both traces contained one ACP `session/prompt`, four fixture model requests, and the same hook sequence.

| Hook | Fields observed, in order |
| --- | --- |
| `PreInvocation` | `(invocationNum, initialNumSteps)` = `(0, 1)`, `(1, 3)` |
| `Stop` | `(executionNum, fullyIdle)` = `(0, false)` |
| `PreInvocation` | `(invocationNum, initialNumSteps)` = `(0, 4)`. A model request followed this hook without a new prompt. |
| `Stop` | `(executionNum, fullyIdle)` = `(0, true)` |

The paired traces are referenced by `phase2-agy-autonomous-p3-1.5.19.jsonl` and `phase2-agy-autonomous-p3-1.5.22.jsonl`. Repeated execution number zero makes these Stop callbacks ambiguous across starts. Apply the pin retention rule in [Section 3.6](../phase2-antigravity-direct-tasks-acpv2-plan.md#36-direct-native-background-command-pinning--start-correlated-idle-release-r1-7-r2-8-r3-9).

## P4 credential path and refresh

- With hooks disabled, a native read observed a dummy file in the same fixture home as the Agent Provider. This establishes same-home access to the dummy file.
- In a signed-out Linux fixture with an absent D-Bus socket, raw `agy 1.5.22 usage --json` attempted to open `$HOME/.gemini/antigravity-cli/antigravity-oauth-token` and reported that login was required. Changing `HOME` moved the lookup. Changing `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, and `XDG_RUNTIME_DIR` together left the lookup under `HOME`. The three file-access traces are referenced by `phase2-agy-credential-path-p4.jsonl`. This is the observed signed-out file lookup. Google also documents Linux Secret Service for keyring-backed credentials. [Google CLI troubleshooting](https://antigravity.google/docs/cli/troubleshooting/#authorize-keyring-permissions)
- The OVH Antigravity Provider `0.2.63` with `agy 1.5.20` returned a fresh authenticated usage observation at 12:42:30 UTC on 2026-12-04 via Cowboy's normal `usage.refresh` action. This establishes that the installed Provider's signed-in usage path works. Token rotation and the signed-in behavior of `agy 1.5.22` remain unverified.
- **Stage 1 remains open.** A signed-in `agy 1.5.22` canary, credential placement with a live login, and two sessions plus a usage probe through actual OAuth refresh still need evidence from a dedicated test account.
