# Direct-Native Antigravity `sudo` Parity via Root-Managed Cgroup IPv6 Firewall

## 1. Problem & Root Cause

Direct-native Antigravity (`agy`) sessions on Columbus NixOS workstations (`hawk` and `falcon`) cannot invoke `sudo` (e.g. `sudo nixos-rebuild`, `sudo systemctl`, `sudo cowboy-release-activate`), whereas Codex sessions on the same machines can.

Live inspection of running `cowboy-worker-*.service` units on `hawk` confirms:

- **Codex worker** (`cowboy-worker-5e3ad1bacf3c-sess-1796549384811.service`):
  - `RestrictAddressFamilies=~`, `/proc/<pid>/status`: `NoNewPrivs: 0`, `/run/wrappers/bin` in `PATH` -> `sudo` works.
- **Antigravity direct-native workers** (`sess-1796529026651`, `sess-1796539055817`, `sess-1796539055818`, `sess-1796546074944`):
  - `RestrictAddressFamilies=AF_INET AF_NETLINK AF_UNIX`, `/proc/<pid>/status`: `NoNewPrivs: 1`, `/run/wrappers/bin` in `PATH` -> Linux ignores the setuid root bit on `/run/wrappers/bin/sudo`.
- `RestrictAddressFamilies=AF_INET AF_NETLINK AF_UNIX` is the **only** unit-confinement difference between Codex and Antigravity workers on `hawk`.

Why `RestrictAddressFamilies=` is added:
1. `plugins/antigravity/provider.json` declares `"runtime": { "network": "ipv4_only_v1" }` so Google does not see OVH's global IPv6 address (which triggers `/sorry` / `UNSUPPORTED_LOCATION`), and so `native_usage` (H12) and `browser/network.rs` keep their existing invariants.
2. `components/machine/src/machine_broker.rs` (`spawn_worker`) unconditionally passes `--property=RestrictAddressFamilies=AF_INET AF_UNIX AF_NETLINK` to `systemd-run --user`.
3. On Linux, an unprivileged `systemd --user` manager (`draven`, UID 1000) installing any seccomp filter (`RestrictAddressFamilies=`) must set `PR_SET_NO_NEW_PRIVS=1`, which is irreversibly inherited by every descendant process in the worker tree.

## 2. Architecture (Revised After Sol Max Round-1 Design Review)

Round-1 design review (`call-06be74067e46e5ea269f1286`) identified critical weaknesses in relying on routing-table `ip -6 rule` (`force-ipv4-egress`) alone:
- `force-ipv4-egress` only blocks `2000::/3`, leaving `64:ff9b::/96` (NAT64) and link-local uncovered.
- Routing-rule ordering proofs (`fwmark`/`fwmask`, `table local`, `table 20220`, `blackhole` `EINVAL`) are complex and brittle.
- `force-ipv4-egress` is a oneshot service that can be stopped/restarted independently of `user@1000.service` (boot race and surviving-worker drift).

Instead, both `hawk` (Linux 6.18.56, systemd 260.2 `+BPF_FRAMEWORK`, `CONFIG_CGROUP_BPF=y`) and `falcon` (Linux 6.18.55, systemd 260.5 `+BPF_FRAMEWORK`, `CONFIG_CGROUP_BPF=y`) support **PID-1-managed cgroup v2 eBPF `IPAddressDeny=`** directly on `user-1000.slice`:

```nix
systemd.slices."user-1000".sliceConfig = {
  MemoryLow = "1G";
  IPAddressDeny = [ "::/0" ];
  IPAddressAllow = [
    "::1/128"
    "fd7a:115c:a1e0::/48"
  ];
};
```

Empirically verified on `hawk` via a disposable `systemd-run --system` unit:
- `NoNewPrivs: 0` (cgroup v2 eBPF `BPF_PROG_TYPE_CGROUP_SKB`, zero seccomp!)
- `sudo -n id -u` -> `0` (`sudo` works natively!)
- IPv4 (`127.0.0.1`), IPv4-mapped IPv6 (`::ffff:127.0.0.1`), IPv6 loopback (`::1`), and Stormbird private overlay (`fd7a:115c:a1e0::4`) -> **ALLOWED**
- Global IPv6 (`2001:db8::1`), NAT64 (`64:ff9b::8.8.8.8`), link-local (`fe80::1`), and every other IPv6 prefix -> **BLOCKED (`ENETUNREACH` / `EPERM`)**, including inside `sudo` (UID 0)!
- Attached by PID 1 to `user-1000.slice` **before** `user@1000.service` or `cowboy-machine.service` can start (zero boot-ordering race), applies live to all surviving and future child units, and cannot be removed or bypassed by unprivileged `draven` (nor by `networkd` / `force-ipv4-egress` reloads, `SO_MARK`, or routing-table edits).

## 3. Implementation Contract

### 3.1 Explicit, Rollback-Safe Host Opt-In (`machine_cli.rs` & NixOS)
- Add to `components/machine/src/machine_cli.rs` (`Args`):
  - `--host-ipv4-only-egress` (`env = "COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS"`, standard clap bool `"true"`/`"false"`, `default_value_t = false`)
  - `--host-ipv4-only-egress-systemctl` (`env = "COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS_SYSTEMCTL"`, `default_value = "/run/current-system/sw/bin/systemctl"`)
- In NixOS (`machines/hawk/nixos/services/cowboy/default.nix` and `machines/falcon/nixos/configuration.nix`):
  - Set `COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS = "true"` and `COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS_SYSTEMCTL = "${config.systemd.package}/bin/systemctl"` in `systemd.user.services.cowboy-machine.environment`.
  - Rollback-safe: an older `cowboy-machine` binary safely ignores unknown env vars and falls back to `RestrictAddressFamilies=` rather than crash-looping.
  - Note on trust model: `cowboy-machine` runs as `draven`, so the env var is an operator opt-in, NOT a security boundary against `draven`. The kernel enforcement boundary is PID 1's root-owned `user-1000.slice` cgroup eBPF filter, which `draven` cannot detach.
- OVH never sets `COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS`.

### 3.2 Narrow Scope (`worker_launch.rs` & `machine_broker.rs`)
- ONLY in `machine_broker::spawn_worker`, and ONLY when:
  1. `network == Some(RuntimeNetworkPolicy::Ipv4OnlyV1)`
  2. `cfg!(target_os = "linux")`
  3. `self.args.host_ipv4_only_egress` is configured (`Some(...)`)
  4. `worker_launch::qualifies_for_colocated_direct_native(session)` is `true` — matching `src/worker/execution_launch.rs::select_colocated_profile` 1-to-1:
     - `colocated_launch(session).is_some()` (validated finalized `colocated_v1` binding)
     - `!session.system`
     - `session.native_fork.is_none()`
     - `session.subagent_policy.is_none()`
     - `session.swarm_policy.is_none()`
     - `session.workflow_agent_policy.is_none()`
  5. Live verification of the root-managed `user-<euid>.slice` cgroup IPv6 firewall succeeds immediately before spawning the worker unit.
- All other paths (`managed_child`, `automation_run`, unbound native sessions, split-execution/OVH workers, `machine_cli/network_policy.rs` login/logout, `native_usage/named_native.rs`, `account_sandbox`, `machine_browser`) remain strictly on unit-level `RestrictAddressFamilies=` / AppArmor confinement.

### 3.3 Live Fail-Closed Cgroup Firewall Verifier (`host_ipv4_only.rs`)
Pure safe Rust (`unsafe_code = "deny"` preserved):

1. **Cgroup ancestry verification (`/proc/self/cgroup` and `/proc/<ppid>/cgroup`)**:
   - Confirm `cowboy-machine` itself AND its parent (`systemd --user`, `comm == "systemd"`) BOTH reside under `/user.slice/user-<euid>.slice/user@<euid>.service/`.
   - Because cgroup v2 BPF filters on `user-<euid>.slice` are inherited by every child cgroup under `user@<euid>.service` (including `cowboy-agents.slice/cowboy-worker-*.service`), this binds the verification directly to the exact manager cgroup that spawns worker units.
2. **PID-1 slice firewall inspection (`systemctl show`)**:
   - Require `systemctl_path.is_absolute()`.
   - Execute `systemctl_path` with `env_clear()`, `kill_on_drop(true)`, 2-second timeout, and streaming bounded reads (`AsyncReadExt::take(limit + 1)`, 64 KiB stdout / 16 KiB stderr, killing and reaping on overflow):
     `systemctl show user-<euid>.slice --property=LoadState --property=ActiveState --property=IPAddressDeny --property=IPAddressAllow`
   - Require `LoadState=loaded`, `ActiveState=active`.
   - Require `IPAddressDeny` contains exact `::/0` (or `"any"`).
   - Require EVERY token in `IPAddressAllow` (if non-empty) parses strictly as an IPv4 CIDR, `"localhost"`, `::1/128`, or an IPv6 ULA subnet strictly contained in `fc00::/7` (e.g. `fd7a:115c:a1e0::/48`). Reject `::/0`, `2000::/3`, `64:ff9b::/96`, `fe80::/10`, `ff00::/8`, `::ffff:0:0/96`, `"any"`, `"link-local"`, `"multicast"`, or any malformed/unknown token.
3. **Positive live kernel eBPF enforcement probe (`std::net::UdpSocket`, runs ONLY after Steps 1 & 2 succeed)**:
   - **Positive BPF proof**: Bind `[::]:0` and `connect()` to `[64:ff9b::192.0.2.1]:9` (RFC 6052 NAT64 + RFC 5737 TEST-NET-1, outside `2000::/3`). `connect()` MUST succeed (proving an IPv6 route exists and ruling out routing failures or `EAFNOSUPPORT`), and `send(&[])` MUST fail synchronously with **`EPERM`** (proving kernel `BPF_CGROUP_INET_EGRESS` dropped the packet before transmission). Any routing error, `EAFNOSUPPORT`, `Ok`, or other errno fails closed.
   - **Global-unicast check**: Probe `[2001:db8::1]:9` and `[2607:f8b0:4005:80b::200e]:443`; both must also fail egress (`connect()` -> `ENETUNREACH` / `EACCES` / `EPERM`, or `connect()` `Ok` + `send(&[])` -> `EPERM`).
4. **Fail-closed fallback & observability**:
   - Broker logs startup verification outcome once at `info` (verified) or `warn` (failed).
   - At each qualifying `spawn_worker`, if verification fails for any reason, log `tracing::warn!` with session ID and failure reason and **fall back to `--property=RestrictAddressFamilies=AF_INET AF_UNIX AF_NETLINK`**.

### 3.4 Columbus NixOS Build Assertions, Activation Safety & Ordered Rollout
In both `machines/hawk/nixos/services/critical-resources.nix` and `machines/falcon/nixos/critical-resources.nix`:
- **Build-time assertion**: `COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS == "true"` requires exact sorted CIDR set equality on `systemd.slices."user-1000".sliceConfig`: `IPAddressDeny == [ "::/0" ]` and `IPAddressAllow == [ "::1/128" "fd7a:115c:a1e0::/48" ]`.
- **Activation-time deployment check** (triggerless, runs on every NixOS switch and rolls back on failure):
  - Verifies live `systemctl show user-1000.slice` has exact sorted `IPAddressDeny == "::/0"` and `IPAddressAllow == "::1/128 fd7a:115c:a1e0::/48"`.
  - Runs a live `systemd-run --user` probe inside `user-1000.slice` requiring `connect(("64:ff9b::192.0.2.1", 9))` to succeed and `send(b"")` to fail specifically with `EPERM`, verifying `2001:db8::1` is blocked, and positively verifying permitted traffic (`127.0.0.1`, `::1`, and the host's Stormbird overlay address) succeeds.
- **Slice rollback safety (`machines/internal/activate/activate.go`)**: `reconcile_runtime_overrides` and `restore_runtime_overrides` never run `systemctl restart` on `*.slice` units (`daemon-reload` reloads slice properties in place without terminating `user@1000.service` or resident workers).
- **Ordered forward and reverse rollout**:
  - **Forward**: Activate Columbus NixOS first so `user-1000.slice` cgroup BPF is live and verified while the retained `cowboy-machine` has not yet restarted; only then activate the updated `cowboy-machine` binary.
  - **Reverse**: To ever remove `user-1000.slice`'s IPv6 firewall in the future, first remove `COWBOY_MACHINE_HOST_IPV4_ONLY_EGRESS`, maintenance-restart `cowboy-machine`, and drain/replace any running Antigravity workers without `RestrictAddressFamilies=`; only after no dependent workers remain may `user-1000.slice` `IPAddressDeny=::/0` be removed.
