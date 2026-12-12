# Build & deploy

cowboy ships as three independent Nix artifacts: the HTTP/control-plane + worker
package, a narrowly sourced stable Machine package, and the React SPA. This keeps
frontend, broker, and session-runtime update frequency independent.

## The build graph

```mermaid
flowchart TB
    SRC["web/src + bun.lock"] --> DEPS["deps FOD<br/>(installed node_modules)"]
    DEPS --> WEB["cowboy-web<br/>buildBunViteApp → dist"]
    RS["Rust source<br/>(web excluded)"] --> BIN["cowboy + worker<br/>buildRustPackage"]
    MS["Machine source subset"] --> MH["cowboy-machine<br/>no-default-features"]
    WEB --> LINK["atomic /run/cowboy-web symlink"]

    style WEB fill:#eef2ff,stroke:#6366f1
    style BIN fill:#dcfce7,stroke:#16a34a
    style MH fill:#fef9c3,stroke:#ca8a04
```

- **`cowboy-web`** uses Matrix's local `nix/bun-vite-app.nix` builder — a
  deps-only FOD (installed `node_modules`, keyed by `depsHash`) plus a normal
  offline build. UI and state components are publishable source packages under
  `components/`; they and `web` are members of the root Bun workspace and are
  linked as `workspace:*` dependencies. Refresh `depsHash` only when `bun.lock`
  or a workspace `package.json` changes.
- **`cowboy`** is a `buildRustPackage` whose source filter excludes frontend
  files except the TypeScript protocol fixture used by Rust contract tests.
  It pins crates via **`cargoHash` / `fetchCargoVendor`** (not
  `cargoLock`): crates.io now 403s the download endpoint for requests with no
  User-Agent, and the plain-fetchurl `cargoLock` path sends none.
- **`cowboy-machine`** uses a source fileset containing only the Machine host,
  broker, runtime wire contract, installer, and entry point. It builds with
  `--no-default-features --features machine-host`; the control-plane package
  does not compile or install Machine-host entry points, so an
  ordinary Matrix code change does not alter the broker's store path.
- **`cowboy-web`** is switched by atomically replacing `/run/cowboy-web`; the
  backend reads assets at request time and computes ETags/version IDs from their
  bytes.

## Dev workflow

The `justfile` is the task surface (run inside `nix develop`):

| Task | Does |
|---|---|
| `just install` | Verify isolation, then install a checkout-local `web/node_modules` |
| `just dev` | `cargo run --locked -- serve` (foreground daemon) |
| `just dev-web` | Vite dev server with HMR, proxying `/ws` + `/healthz` to the daemon |
| `just build-web` | build the SPA bundle |
| `just build` | `build-web` then `cargo build --release --locked` |
| `just check` | `fmt` + `lint` (clippy `-D warnings` + oxlint) + `typecheck` |

Local Rust builds use Cargo incremental compilation. `just build-cached`
explicitly disables incremental compilation and enables sccache for measured
clean-rebuild experiments at a stable target path. On 2026-07-18, a full
`--all-targets --all-features` cold build took 28.20s with plain Cargo; rebuilding
the cleared same-path target took 16.41s with 282 Rust cache hits. The hermetic
`nix build` uses Nix's own Cargo dependency caching instead.

Bun's install cache is safe to share between same-user worktrees, but every
worktree owns its real `node_modules` directories and its workspace links back
into that worktree's `components/`. `just install` rejects a
checkout-level `node_modules` symlink during checks; the install path removes
only that borrowed link, leaves its target untouched, and creates a local
dependency view. It then verifies every local package link after installation.
The same preflight rejects and the install path removes the obsolete,
gitignored `web/src/_shell` link left by the retired cross-repository UI seam.
Bun is pinned in `nix/bun.nix`; `just toolchain-check` rejects any other
version.

### Rust build footprint on Hawk

These measurements used Matrix revision `9aed652cb` on 2026-12-12, with
Rust/Cargo 1.98.1 and sccache 0.15.0 from the pinned Nix shell. The build
directories were on fast0. Sizes are allocated file blocks counted once
per inode within each profile. The three profiles below held 31.38 GiB
after the gate compiled its Rust lanes.

| Profile | `deps` GiB | `build` GiB | `incremental` GiB | Total GiB | ELF DWARF GiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| `debug` (shared test graph) | 9.13 | 0.08 | 10.56 | 19.78 | 3.27 |
| `gate-clippy` | 0.92 | 0.08 | 3.89 | 4.90 | 0.004 |
| `gate-slices` | 2.95 | 0.08 | 3.66 | 6.70 | 0.39 |

DWARF is included in the profile totals. The section scan covers linked
ELFs and loose ELF objects, with archive members outside the scan.

Cold samples used fresh detached worktrees and empty output directories.
The Clippy samples ran the existing `clippy` recipe through
`just compact-run clippy`, retaining the shared sccache. The dev samples
ran `cargo build --locked --jobs 20`. Warm samples repeated the command
without edits, and edit samples added `#[inline(never)]` to
`Fanout::write` in `src/logs.rs`. Timings exclude build-admission wait
for these samples. The only experimental profile override was
`profile.gate-clippy.incremental = false`.

| Workload | Cold median (s) | Warm median (s) | Edit median (s) | Post-edit profile GiB |
| --- | ---: | ---: | ---: | ---: |
| Plain dev build | 86.15 | 0.21 | 9.90 | 4.50 |
| Clippy, current profile | 113.04 | 0.40 | 17.10 | 7.77 |
| Clippy, incremental disabled | 103.12 | 0.40 | 58.37 | 1.01 |

Each table row has three samples. Clippy with incremental disabled saved
6.76 GiB after the edit and added 41.27 s to the median edit check.
Incremental allocation rose by 2.87 GiB after the edit, and 52 Clippy
units held two cache generations. Rust 1.98.1's
collector excludes the current session and retains the newest remaining
candidate. Any earlier reclamation must preserve rustc's locking and
concurrent readers. [Pinned rustc incremental GC](https://github.com/rust-lang/rust/blob/48a229ceaefd4985c50990b14116b6d856af0985/compiler/rustc_incremental/src/persist/fs.rs#L653-L780)

The first `just check-compact` reached the test failure in 490.34 s
including admission wait. That run reused about 0.59 GiB from an earlier
attempt that stopped at a Git fixture. With the Rust outputs warm, a
rerun reached the same failure in 115.38 s including admission wait.
Both runs reported 6,304,120 incident bytes in
`logs::sqlite_metrics::tests::sqlite_observe_daily_caps`, above the
6,291,456-byte limit. These times describe execution to failure.

On the integrated `a3e4ee6ea`, the shared test graph's targeted
`sqlite_observe_concurrent_caps_reserve_once` run passed in 1.20 s
warm and 37.37 s after the same one-line edit. The full gate reached the
same daily-cap assertion in 325.95 s including admission wait.
After integrating `058a2eb2f`, the full gate reached that assertion
again in 158.16 s. Its Rust build lanes and Clippy passed.

- **Share profile artifacts or check metadata.** Across the three profiles,
  584 groups of same-name, same-size dependency artifacts had identical
  SHA-256 hashes, representing 0.81 GiB of redundant blocks. The profiles
  have separate Cargo locks so Clippy and the feature slices can compile
  alongside the test graph. Merging profiles would serialize those lanes.
  The Clippy and test graphs also use distinct check and build outputs.
- **Cut incremental state.** The Clippy A/B above rules out a blanket
  disable. Earlier Hawk measurements recorded in the gate recipes found a
  25 s versus 114 s edit rebuild for the shared test graph. The slice
  change in `3f253904d` measured 16 s versus 38 s for the execution-host
  edit rebuild and 110 s versus 134 s for the gate. All three profiles have
  active consumers.
- **Reduce or compress debug information.** The dev profile already uses
  line tables for workspace crates and zero debug info for dependencies.
  A small `split-debuginfo = "unpacked"` probe added 28 KiB. Offline
  `objcopy --compress-debug-sections=zlib-gabi` on the three largest test
  ELFs saved 0.37 GiB in total, with median rewrites of 2.10–4.50 s per
  file. Compiler and gate timing for linker-side compression remain to be
  measured.
- **Skip empty binary harnesses.** Five executables built through
  `--all-targets` held no tests and occupied 36.11 MiB in total. Two other
  binaries marked `test = false` had three tests between them, so changing
  target selection would need to preserve that coverage.
- **Reuse sccache.** The first gate build had 626 cache hits from 3,539
  requests. These hits avoid compilation work while Cargo still
  materializes artifacts in each profile. The per-worktree build directory
  and sccache have separate storage costs.

The measurements support retaining the current build profiles. A
follow-up can measure reclaiming obsolete incremental generations while
keeping the latest generation and retaining the gate's independent locks.

## CLI / daemon flags

`cowboy serve` is the daemon. The flags that shape a deployment:

| Flag | Default | Purpose |
|---|---|---|
| `--bind` | `127.0.0.1:3333` | listen address |
| `--workspace-root` | `.` | root the session pickers scope to |
| `--database-url` | — | enable PostgreSQL or SQLite persistence ([Storage](05-storage.md)); in-memory if absent |
| `--web-root` | `web/dist` | separately deployed SPA directory |

The hidden legacy `--postgres-url` spelling remains accepted for existing
deployments.

Other subcommands: `serve-acp` (the ACP server face for Zed), `login` (complete
browser-approved client authorization ahead of first use), and `try-agent`
(one-shot provider smoke test).

`serve-acp` is a thin stdio bridge to the running daemon, not a second cowboy
instance. Register one Zed External Agent entry per provider:

```text
cowboy serve-acp --provider codex
cowboy serve-acp --provider claude-code
cowboy serve-acp --provider grok
```

No copied API token is required. The first authenticated connection opens the
server's normal Cardea/password login and explicit device-approval page, then
stores a sender-constrained rotating credential locally. Use
`cowboy login https://cowboy.example` to pre-authorize a computer. A remote
origin must use HTTPS; an explicitly auth-off local Service remains anonymous
local-owner by policy.

Each entry filters `session/list` and `session/load` to that provider, which
keeps imported threads under the correct agent identity. The bridge implements
the standard pending-`session/prompt` lifecycle plus the optional
`_cowboy/session/status` request and `_cowboy/session/status_changed`
notification for clients that need an out-of-band status snapshot.

Use independent custom IDs (`cowboy-codex`, `cowboy-claude`, and
`cowboy-grok`) when the native Registry agents must remain available. Zed
gives those settings its generic sparkle icon because custom agents have no
icon field. Reusing the official provider IDs preserves their icons but replaces
the native agents; distinct Matrix provider icons require published Registry
entries.

The stdio ACP process outlives daemon WebSocket disconnects. It publishes a
`reconnecting` status, retries with bounded exponential backoff, buffers commands,
then bootstraps again and reopens every attached session. A daemon restart
therefore does not become Zed's terminal `Failed to Launch` state.

TODO: expose Codex `subAgentActivity` and `thread/backgroundTerminals/list`
through the upstream Codex ACP adapter, then populate the bridge's currently
unknown `backgroundRunning` field. Until then `turnRunning` is authoritative,
but the bridge intentionally does not claim that detached background work is
idle.

## NixOS service shape

The aggregate machine flake carries only a pinned cold-start recovery release.
Ordinary application changes do not update its lock. From a clean committed
Matrix task worktree, build the narrowest affected project-owned release:

```bash
nix build .#cowboy-web-release --out-link result-web
nix build .#cowboy-controller-release --out-link result-controller
nix build .#cowboy-machine-release --out-link result-machine
```

The target's machine-owned activator moves a stable Nix profile, verifies the
running release, rolls back failure, pins the Matrix commit, and records a
receipt. Web activation changes only the atomic `/run/cowboy-web` link;
controller activation restarts only `cowboy.service`; Machine activation is an
explicit maintenance transaction. A commit may be activated before it is
pushed, but the deploying task still owns publication or a descendant revert.
Machine success additionally requires the controller's Machine inventory to
report the release's active worker generation; process liveness alone is not a
release boundary.
The additional `cowboy-machine-bootstrap-release` output is recovery-only: Nix
uses it to initialize an absent profile without silently authorizing a resident
Machine restart, and the component activator refuses it as an ordinary release.

The system `cowboy.service` runs **as the human SSH user** (so
the API and Zed-over-SSH share one identity). A lingered user manager owns
`cowboy-machine.service`, `cowboy-agents.slice`, and the
transient per-session workers. Agent-owned local state remains in the user's
normal tool-managed home.

Do not hot-deploy Matrix with `systemctl edit --runtime` or a store-path
`ExecStart` override. Such a drop-in outranks the newly activated NixOS unit and
can leave an older controller running behind a healthy endpoint. Temporary
integration releases use the same committed component transaction; push
remains optional until that transaction has passed. Change the aggregate
machine configuration only when the service contract, bootstrap recovery pin,
or host integration itself changes.

Rolling the Controller (or a Machine) back to an older binary also needs a
configuration that binary accepts: the configuration framework refuses unknown
keys, so a Service file setting a key a newer release added stops the
predecessor at startup. Before activating a rollback target, run that
target's own `bin/cowboy config check --scope service --file <the Service
file>` and restore a predecessor-compatible file from `config/history/` if it
fails ([configuration](../configuration.md#rolling-back-a-binary)).

See [Zero-interruption rolling updates](12-rolling-updates.md) for ownership,
drain, rollback, monitoring, and failure semantics.

## Safe activation from a cowboy session

A direct `nixos-rebuild switch` runs inside the invoking agent's service cgroup.
When activation stops cowboy, it can kill its own activation process after the
system profile moved but before `/run/current-system` and restarted units
converged. A dropped approval channel therefore proves neither success nor
failure.

After committing the Matrix change, build its immutable release and dispatch it
into an independent root systemd unit through the current machine interface.
Set `TASK_WORKTREE` to the clean task checkout and `COLUMBUS_ROOT` to the
Columbus checkout on the build host:

```bash
cd "$TASK_WORKTREE"
nix build .#cowboy-web-release --out-link result-web
nix develop "$COLUMBUS_ROOT/machines" -c \
  just --justfile "$COLUMBUS_ROOT/machines/justfile" \
  cowboy-web-activate "$(readlink -f result-web)"
```

Use `cowboy-controller-activate` for the controller output and
`cowboy-machine-activate` for an explicitly approved Machine maintenance
release. The detached unit is under `system.slice`, so a controller restart
cannot kill it. The target serializes activation, rejects divergent lane
history, rolls back failed health checks, and writes a component receipt. Verify
the receipt and unit journal; never blindly repeat an activation. Web releases
reload installed PWAs through the service worker VERSION, which the Nix web
build sets from the source commit time; never edit it in `web/public/sw.js`.
They restart neither Matrix nor the detached runtime.
