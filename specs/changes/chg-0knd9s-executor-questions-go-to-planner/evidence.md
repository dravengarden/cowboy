# Implementation evidence — chg-0knd9s

## Question-tool restriction

- Codex native pin: 0.173.0, Git tag `rust-v0.173.0` (commit
  `1920a2494b8717bb64337a9b49a3fac4af586109`). The schema exposes
  `tools.experimental_request_user_input.enabled` (default true).
  `codex-rs/core/src/config/mod.rs` resolves that boolean and
  `codex-rs/core/src/tools/spec_plan.rs` gates both
  `RequestUserInputHandler` and `RequestUserInputAsyncHandler` on it.
  The executor profile sets it false. Ordinary and managed profiles retain
  their existing configuration. The ACP elicitation capability stays enabled.
- Antigravity's proxy consumes the signed delegation argument before spawning
  native agy with a closed argument/environment list. The proxy therefore
  propagates the executor marker to both hook implementations, preserving
  ordinary, direct-native and managed policy otherwise.
- Claude Code's executor profile adds AskUserQuestion to native disallowed
  tools. Claude DeepSeek's registry runtime uses the same native restriction.
- Claude's synthetic permission request now carries a structured source and
  reason in `tool_call._meta.claudeCode.permissionDecision` on both ACP
  versions. No change to ACP permission auto-approval.

## Historical permission replay

Read-only SQLite snapshot on Hawk, 2026-12-11, using the exact query in
`tools/claude_permission_replay.py` (all provider=claude-code tool permission
events, excluding elicitations). All 70 historical rows were selected:
69 Bash calls and one Read call; 20 original runtime/target contexts.
Bash titles matched the saved raw command input exactly. The Read row's
saved input is an unparseable SDK input record; its original file path
cannot be recovered from the stored request alone.

The replay ran the actual checked-in `decide()` implementation through
pinned Claude Code 2.1.333's native `$.tool.check`. The native archive
was verified against the lock's SHA-512. It used the recorded runtime
and target cwd for each Matrix decision, a disposable empty native
workspace and private home, bypassPermissions mode, no live project hooks
or credentials, and a scripted loopback API. No historical tool call was
submitted for execution. Only a harmless sentinel entered the native tool
pipeline; its Mod called the checker on the inputs and denied the sentinel.
The native filesystem, rule settings and hook state of historical sessions
are not reconstructable from these rows; this is a representative replay,
not proof of the historical rule for an individual row.

Command (inside the pinned shell):

```sh
python3 tools/claude_permission_replay.py   --claude /tmp/chg-0knd9s-native/package/claude   --store /var/lib/matrix/cowboy.sqlite3   --receipt /tmp/chg-0knd9s-replay.json
```

| Replay source | Decision | Count | Finding |
|---|---|---:|---|
| Native check | Ask | 65 | Both native checks asked; reasons present. |
| Native check | Allow | 5 | Both native checks allowed on replay; historical source not recoverable. |
| Runtime-path rule | Ask | 0 | None of the 69 Bash titles named its recorded runtime cwd. |
| Symlink / resolve rule | Ask | 0 | No reconstructable file-path call reached a Matrix path rule. |
| Hook | Ask | 0 observed | Historical hook state not stored; hooks deliberately not executed. |

No Matrix-caused false ask was established, so no permission decision was
relaxed. The five replay-allowed commands cannot be attributed to a Matrix
rule: native version, filesystem, configured rule or hook state may differ.
The Read row is a native ask for the saved unparsed input, not a reproduction
of its lost original arguments. All 64 reconstructable Bash asks and the saved unparsed Read input remain asks.
Four historical compound commands containing ssh or sudo (rows 6, 42, 43,
67) remain native asks. Independent synthetic native controls returned
allow, allow, ask for simple ssh, simple sudo, and an unresolved destructive
rm path respectively; Matrix's decisions exactly matched native, with no
auto-approval override.

The table identifies each stored input by sequence and SHA-256 prefix of
the canonical JSON input (the full digest is produced by the replay tool).
Private command text is deliberately not committed.

| Row | Sequence | Input SHA-256 prefix | Tool | Native checks | Replay result / source |
|---:|---:|---|---|---|---|
| 1 | 6510 | `7565be4a8f64fbd7` | Bash | ask / ask | ask / native-check |
| 2 | 6673 | `df6bb6e2a05311b2` | Bash | ask / ask | ask / native-check |
| 3 | 6684 | `2de3993f7e4956cc` | Bash | ask / ask | ask / native-check |
| 4 | 997 | `8947dd2b0dd3ea34` | Bash | ask / ask | ask / native-check |
| 5 | 1014 | `b791e7a482e412ad` | Bash | ask / ask | ask / native-check |
| 6 | 3558 | `2deedfcd39c92ad3` | Bash | ask / ask | ask / native-check |
| 7 | 2398 | `2838df9305aef713` | Bash | ask / ask | ask / native-check |
| 8 | 5765 | `e332c65a608ef6dc` | Bash | ask / ask | ask / native-check |
| 9 | 26945 | `dce46a535b50cc4f` | Bash | ask / ask | ask / native-check |
| 10 | 27184 | `1ce3d74a0d32c3f1` | Bash | ask / ask | ask / native-check |
| 11 | 15271 | `9217e06d73eaeedd` | Bash | ask / ask | ask / native-check |
| 12 | 27987 | `07af3d8ef38b7560` | Bash | ask / ask | ask / native-check |
| 13 | 27995 | `22c19f0026f416ed` | Bash | ask / ask | ask / native-check |
| 14 | 16605 | `024141f4f5b9e385` | Bash | ask / ask | ask / native-check |
| 15 | 16621 | `60c5025b4611f7fd` | Bash | ask / ask | ask / native-check |
| 16 | 16696 | `9eeb704bacf5b886` | Bash | ask / ask | ask / native-check |
| 17 | 1179 | `a6bd6747c198f80c` | Bash | ask / ask | ask / native-check |
| 18 | 1427 | `c8889b21e53c8496` | Bash | ask / ask | ask / native-check |
| 19 | 1764 | `efb02ae6e2f0bb31` | Bash | ask / ask | ask / native-check |
| 20 | 12270 | `7c49385f1c9dbd5f` | Bash | allow / allow | allow / native allow; historical source unknown |
| 21 | 33549 | `148a5706fa8fbc6a` | Bash | ask / ask | ask / native-check |
| 22 | 33238 | `0562e26d9a82e83c` | Bash | allow / allow | allow / native allow; historical source unknown |
| 23 | 34352 | `b566c132ea1baeea` | Bash | allow / allow | allow / native allow; historical source unknown |
| 24 | 19533 | `a7f820adda36d96f` | Bash | ask / ask | ask / native-check |
| 25 | 4435 | `fd03f1bfb56cd5c3` | Bash | ask / ask | ask / native-check |
| 26 | 4498 | `fde7c370ab73f15b` | Bash | ask / ask | ask / native-check |
| 27 | 26900 | `52aa2ae0ee659d66` | Bash | ask / ask | ask / native-check |
| 28 | 10278 | `e16c6e2dce95d80b` | Read | ask / ask | ask / native-check; stored input unparsed |
| 29 | 33441 | `94cad16bc5596e08` | Bash | ask / ask | ask / native-check |
| 30 | 33448 | `6e8e5ef2709eda45` | Bash | ask / ask | ask / native-check |
| 31 | 34554 | `eafc199442c664f9` | Bash | ask / ask | ask / native-check |
| 32 | 35636 | `06c0983baacf5a4f` | Bash | ask / ask | ask / native-check |
| 33 | 36850 | `d4e8a595e0f050a7` | Bash | ask / ask | ask / native-check |
| 34 | 36879 | `f2a5056548247105` | Bash | ask / ask | ask / native-check |
| 35 | 5170 | `81714ee4e13ea45b` | Bash | ask / ask | ask / native-check |
| 36 | 5967 | `933de66e6af1b30e` | Bash | ask / ask | ask / native-check |
| 37 | 6277 | `8a9dfd3db3a617e0` | Bash | ask / ask | ask / native-check |
| 38 | 40352 | `0b57c1c176dd5349` | Bash | ask / ask | ask / native-check |
| 39 | 293 | `e26f4b8bb0a8be6c` | Bash | ask / ask | ask / native-check |
| 40 | 641 | `1bf529a0013d001e` | Bash | ask / ask | ask / native-check |
| 41 | 735 | `38a1c4c780df83c9` | Bash | ask / ask | ask / native-check |
| 42 | 748 | `c96f30c808fc2e1a` | Bash | ask / ask | ask / native-check |
| 43 | 756 | `3515eadc45f86e30` | Bash | ask / ask | ask / native-check |
| 44 | 764 | `68f1a68462091ce0` | Bash | ask / ask | ask / native-check |
| 45 | 43808 | `48f76222d16c0067` | Bash | allow / allow | allow / native allow; historical source unknown |
| 46 | 47622 | `8b75e46599e92b9c` | Bash | allow / allow | allow / native allow; historical source unknown |
| 47 | 36625 | `c049a0dd5dbf9888` | Bash | ask / ask | ask / native-check |
| 48 | 36634 | `b4e115cad3fe6dbf` | Bash | ask / ask | ask / native-check |
| 49 | 36640 | `35993c2dd4d5893c` | Bash | ask / ask | ask / native-check |
| 50 | 36649 | `7fc8c002f1b9cfec` | Bash | ask / ask | ask / native-check |
| 51 | 42700 | `136d17091f760bf1` | Bash | ask / ask | ask / native-check |
| 52 | 42708 | `366eab9de5c911bd` | Bash | ask / ask | ask / native-check |
| 53 | 42789 | `ce0bd1429c26ff9a` | Bash | ask / ask | ask / native-check |
| 54 | 42805 | `3a7d7a207919145f` | Bash | ask / ask | ask / native-check |
| 55 | 42863 | `a69d4977887943a9` | Bash | ask / ask | ask / native-check |
| 56 | 42875 | `19ad0259990a2986` | Bash | ask / ask | ask / native-check |
| 57 | 45454 | `392e0822b6291597` | Bash | ask / ask | ask / native-check |
| 58 | 45657 | `4de46c33e246a9ab` | Bash | ask / ask | ask / native-check |
| 59 | 6208 | `c65ca3f75fa992fb` | Bash | ask / ask | ask / native-check |
| 60 | 4854 | `b2489032bedf322d` | Bash | ask / ask | ask / native-check |
| 61 | 5364 | `4959644cefa44523` | Bash | ask / ask | ask / native-check |
| 62 | 5639 | `142128b8514e9d57` | Bash | ask / ask | ask / native-check |
| 63 | 6742 | `437edff745ea5aa9` | Bash | ask / ask | ask / native-check |
| 64 | 12291 | `0b74d97917bcea92` | Bash | ask / ask | ask / native-check |
| 65 | 1092 | `f4edc0a132fd1489` | Bash | ask / ask | ask / native-check |
| 66 | 19066 | `53dae1423f4e14dc` | Bash | ask / ask | ask / native-check |
| 67 | 6946 | `03823235cea1cfd5` | Bash | ask / ask | ask / native-check |
| 68 | 1579 | `91c5c7c4ed00d068` | Bash | ask / ask | ask / native-check |
| 69 | 2069 | `aab0a9bf1b934d85` | Bash | ask / ask | ask / native-check |
| 70 | 956 | `a71b6843ab574b2b` | Bash | ask / ask | ask / native-check |
