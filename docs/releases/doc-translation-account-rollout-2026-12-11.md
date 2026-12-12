# Rollout of document translation on a named Codex account — 2026-12-11

The owner approved a full rollout of
[document translation on a named Codex account](../doc-translation-account-routing.md)
([`req-9d4t6e`](../../specs/domains/doc-translation.md#req-9d4t6e-translation-is-opt-in-and-refresh-free)):
the Hawk worker pin, Codex 3.6.113, the Controller, the Web bundle and Machine
protocol 75 on every Machine. The source `R` was `f621b15c8`, the merge of the
branch with `main` at `cc153ed90`. Its complete gate passed before the rollout.

Hawk and OVH reached protocol 75. Falcon also reached protocol 75; its new
Machine first refused every worker until a host change at 22:01Z (see Falcon).
macbook-air was not upgraded.
No live translation was observed.

## Hawk worker pin

- `R` was pushed as `integrate/doc-translation-pin` so the `git+ssh` pin
  resolves. Pin commit `8ee883ba1` moves `cowboy-workers` from
  `7efaed126` to `f621b15c8` and clears
  `nix/retained-worker-interface-pending.json` to `null`. Every other root
  input locks the same content. `retained-worker-interface-check` reports
  `compatible`. Worker generation is `worker-4b006890e4e1dda2f9b6`.
- The complete `check-compact` gate passed on `8ee883ba1` (`GATE_EXIT 0`).
- Acceptance of `R` with fresh receipts:
  - execution session: 10 checks;
  - Codex execution worker: 35 checks;
  - Claude execution worker: 96 checks, full scope;
  - Claude managed read-only execution: 7 checks;
  - connected Code with the Zed 1.39.20 adapter and server 1.15.0: 38 checks;
  - logs: 18 checks;
  - Agent worker coexistence passed for Codex 3.6.113 against 3.6.101 and for
    Claude Code 3.20.151 against 3.20.139 (initialize, stop/drain and distinct
    generations all passed).
- Native production deletion conformance passed 45/45. Its writers were
  `8ee883ba1` and an unpushed empty descendant `9026ac8a1`, plus their
  reader-only host releases.
- `8ee883ba1` was pushed to `main` as a fast-forward.

## Codex 3.6.113

Built, bound and signed from `8ee883ba1`, component release 3.232.0, release
schema 4.

| Field            | Value             |
| ---------------- | ----------------- |
| Package          | `dd4b4d42a82a…`   |
| Artifact         | `5a8d33a4c73a…`   |
| Host bundle      | `763a97b33787…`   |
| Contract         | `1f93b4a430ad…`   |
| Platforms        | linux-x86_64, macos-aarch64 |

The runtime is byte-identical to 3.6.111 (codex 0.173.0, codex-acp 2.13.0,
Node 24.23.0), and the package equals the fixture that passed the Agent worker
check above. All 3 runtime probes passed. Catalog reader conformance passed
with the running Controller (`vq7n16hh…`) and its rollback predecessor
(`akd4vgc2…`) as readers. Publication was at 15:42:18Z, and each of the 7
public URLs served bytes with the locked SHA-256. After a Catalog refresh it is
advertised `ready`.

`provider-release-coverage` still fails, and not because of this change.
`main` already carried six unpublished Provider versions: antigravity 0.2.106,
claude-code 3.20.151, claude-deepseek 3.1.164, codex-deepseek 3.1.163,
deepseek-harness 1.0.120 and grok 3.2.105. Only Codex was published here.
The Controller went live with those six uncovered, as on 12-05.

## Controller and Web

- Controller `8ee883ba1` (`6p5cvz1l…`): the first dispatch was refused before
  any change, because the activator's GitHub fetch failed (SSH reset). The
  retry committed transaction `1797003813626036138-8ee883ba15f3` at 15:43:51Z
  with outcome `succeeded`. PID `3924955` → `3217386`. `/healthz` returned ok
  and `/` returned 200. All four Machines reconnected.
- Web `8ee883ba1` (`iy9brjf7…`): transaction
  `1797003927202995300-8ee883ba15f3` committed at 15:45:27Z with outcome
  `succeeded`. The SPA version moved `9e3c52cc…` → `bf1fb7ae…`. The index is
  `no-store` with a matching ETag. Installed PWAs need one hard reload.
- The Controller no longer contains the Codex translation transport
  (`codex_transport.rs`, deleted in `692eb91ac`). The running Controller holds
  no `auth.json` open and has no Codex child processes.

## Hawk Machine

- `.#cowboy-machine-writer-host-release` `gwlw4j1r…`, `--maintenance`:
  transaction `1797003971691635069-8ee883ba15f3` committed at 15:46:24Z with
  outcome `succeeded`.
- `protocol=75`. The installation journal, deletion journal (1400) and
  incarnation namespace (897) all report `writer_enabled=true`.
  deployment-health reports `worker-4b006890e4e1dda2f9b6`.
- Machine PID `3116050` → `3255127`. Controller PID `3217386` was unchanged.
  All 227 execution keepers kept identical PIDs.
- Before activation, 21 workers ran `worker-6e6712cf7edc198b93f2`. 19 idle
  workers cut over at once. The two busy sessions kept their workers. One of
  them, `sess-ffn712h3`, was still busy on the old generation at the end of
  the rollout.
- Codex 3.6.113 installed (`hawk-codex-3-6-113-converge`, HTTP 204, empty
  remainder, `completed`).

## OVH Machine

Host-only `tools/ovh-machine-host-release.sh` with `.#cowboy-machine-release`
`hm2nq8wy…`. Receipt
`/var/lib/columbus/ovh-machine-8ee883ba15f3-20261211T154856Z` has
`committed.json`, and the rollback timer is disarmed. Host PID `3200851` →
`2005812`, `protocol=75`. The 19 workers were retained, still on
`worker-6e6712cf7edc198b93f2`. Codex 3.6.113 installed
(`ovh-codex-3-6-113-converge`, HTTP 204).

## Falcon Machine: workers refused

- Falcon built the same `hm2nq8wy…` and activated it through its owner.
  Transaction `1797004614537049101-8ee883ba15f3` committed at 15:57:07Z with
  outcome `succeeded`, `protocol=75`, PID `1024479` → `3785580`.
- All four workers (`worker-cb58c3c8…`) then failed with `Machine broker
  rejected worker: opening Provider directory parent
  ~/.local/state/matrix-machine/session-agents`. The busy
  `sess-v74r1s23` lost its prompt.
- Cause: Falcon's `--state-dir` is `~/.local/state/matrix-machine`, a symlink
  to `cowboy-machine`. `prepare_private_directory` opens the parent with
  `O_NOFOLLOW`. Falcon's previous Machine (`fec017662`) predates the protocol-74
  session-agents store, so this release was the first to reach Falcon with it.
  The same refusal also logs `Direct custody unrecorded; era fence stays
  raised`. Hawk and OVH use real state directories and are unaffected.
- The owner refuses to activate an older revision, so there is no in-runbook
  rollback. Recovery needs a decision: a Falcon host change that passes the
  real state directory, or a Machine fix for a trusted symlinked state root.
  The `matrix-plugin-converge.timer` run at 16:01Z installed Codex 3.6.113
  on Falcon (`falcon-codex-3-6-113-converge`, `completed`).
- Recovery (owner-approved host change): Columbus `620aafc4` passes the
  physical `--state-dir ~/.local/state/cowboy-machine`, as Hawk already does.
  Falcon host activation `620aafc4` succeeded; the retained Machine kept its
  old arguments until the same accepted release `hm2nq8wy…` was re-activated
  (transaction `1797026501296579530-8ee883ba15f3`, `succeeded`, `committed`).
  The Machine (PID `119490`) runs with the physical state directory,
  authenticated at protocol 75 at 22:01:52Z, logged no worker refusal or
  custody error afterwards, and runs workers again (`sess-v74r1s23` busy).

## Not done

- macbook-air: not upgraded, because of the Falcon refusal. It still runs codex
  3.6.44 and predates Plugin SDK 1.22.0.
- Live translation: no authenticated non-browser path was available.
  `matrix api` returned 401, and Matrix MCP has no translation route.
  `doc_translation_cache` was empty after rollout. Acceptance waits for the
  owner opening a spec in ZH with `OpenAI · Pika` as the default account.
