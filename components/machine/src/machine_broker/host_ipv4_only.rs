//! Fail-closed verification that the host's root-managed `user-<uid>.slice`
//! cgroup v2 eBPF firewall denies all public IPv6 egress (`IPAddressDeny=::/0`
//! with only loopback/ULA IPv6 exceptions).
//!
//! When verified on an explicitly opted-in Linux workstation, validated
//! colocated `direct-native` workers can satisfy `ipv4_only_v1`'s public-egress
//! contract without adding unprivileged seccomp `RestrictAddressFamilies=`,
//! keeping `NoNewPrivs=0` so setuid `sudo` works identically to Codex.

use std::path::PathBuf;

use anyhow::Result;
#[cfg(any(target_os = "linux", test))]
use anyhow::{Context as _, bail, ensure};

#[cfg(any(target_os = "linux", test))]
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
#[cfg(any(target_os = "linux", test))]
use std::path::Path;
#[cfg(any(target_os = "linux", test))]
use std::time::Duration;

#[cfg(target_os = "linux")]
use std::net::{SocketAddr, UdpSocket};

#[cfg(any(target_os = "linux", test))]
use tokio::io::AsyncReadExt as _;
#[cfg(any(target_os = "linux", test))]
use tokio::process::Command;

/// Default NixOS system `systemctl` path used when no explicit override is set.
pub const DEFAULT_HOST_IPV4_ONLY_SYSTEMCTL: &str = "/run/current-system/sw/bin/systemctl";

#[cfg(any(target_os = "linux", test))]
const SYSTEMCTL_TIMEOUT: Duration = Duration::from_secs(2);
#[cfg(any(target_os = "linux", test))]
const MAX_SYSTEMCTL_STDOUT_BYTES: usize = 64 * 1024;
#[cfg(any(target_os = "linux", test))]
const MAX_SYSTEMCTL_STDERR_BYTES: usize = 16 * 1024;

/// Demonstrably routable IPv6 target outside `2000::/3` (RFC 6052 NAT64 +
/// RFC 5737 TEST-NET-1). Because `force-ipv4-egress` only fences `2000::/3`,
/// `connect()` succeeds against the host's IPv6 default route, and `send(&[])`
/// returns `EPERM` **if and only if** PID 1's cgroup v2 eBPF `IPAddressDeny=::/0`
/// is actively attached and enforcing in the kernel.
#[cfg(target_os = "linux")]
const BPF_ENFORCEMENT_PROBE: &str = "[64:ff9b::192.0.2.1]:9";

/// Representative global-unicast IPv6 targets inside `2000::/3`.
#[cfg(target_os = "linux")]
const GLOBAL_UNICAST_PROBES: &[&str] = &["[2001:db8::1]:9", "[2607:f8b0:4005:80b::200e]:443"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostIpv4OnlyEgressConfig {
    pub systemctl_path: PathBuf,
}

impl HostIpv4OnlyEgressConfig {
    pub fn new(systemctl_path: PathBuf) -> Self {
        Self { systemctl_path }
    }
}

/// Verify that the current process and its parent `systemd --user` manager run
/// inside a root-managed `user-<euid>.slice` whose live cgroup v2 eBPF firewall
/// denies all public IPv6 egress.
#[cfg(target_os = "linux")]
pub(super) async fn verify_host_cgroup_ipv4_only(
    config: &HostIpv4OnlyEgressConfig,
) -> Result<String> {
    let euid = rustix::process::geteuid().as_raw();
    let ppid = rustix::process::getppid()
        .map(|pid| pid.as_raw_nonzero().get() as u32)
        .context("parent process is init (PID 0); cannot verify systemd --user cgroup ancestry")?;

    let self_cgroup_raw =
        std::fs::read_to_string("/proc/self/cgroup").context("reading /proc/self/cgroup")?;
    let parent_cgroup_raw = std::fs::read_to_string(format!("/proc/{ppid}/cgroup"))
        .with_context(|| format!("reading /proc/{ppid}/cgroup"))?;
    let parent_comm = std::fs::read_to_string(format!("/proc/{ppid}/comm"))
        .with_context(|| format!("reading /proc/{ppid}/comm"))?;

    let slice_unit =
        verify_cgroup_ancestry(euid, &self_cgroup_raw, &parent_cgroup_raw, &parent_comm)?;

    let show_output = query_slice_properties(&config.systemctl_path, &slice_unit).await?;
    validate_slice_properties(&show_output)?;

    // Only run the live kernel probe after PID 1 confirms `IPAddressDeny=::/0`
    // and a strictly non-public allowlist on `user-<euid>.slice`.
    tokio::task::spawn_blocking(probe_kernel_ipv6_egress_blocked)
        .await
        .context("joining kernel IPv6 egress probe task")??;

    Ok(slice_unit)
}

#[cfg(not(target_os = "linux"))]
pub(super) async fn verify_host_cgroup_ipv4_only(
    _config: &HostIpv4OnlyEgressConfig,
) -> Result<String> {
    anyhow::bail!("host cgroup IPv4-only egress verification is only supported on Linux")
}

#[cfg(any(target_os = "linux", test))]
fn parse_unified_cgroup_path(raw: &str) -> Result<&str> {
    let mut unified = None;
    for line in raw.lines() {
        if let Some(path) = line.strip_prefix("0::") {
            ensure!(unified.is_none(), "multiple unified cgroup v2 entries");
            unified = Some(path.trim());
        }
    }
    let path = unified.context("missing unified cgroup v2 entry (0::)")?;
    ensure!(
        path.starts_with('/'),
        "unexpected relative cgroup path: {path}"
    );
    Ok(path)
}

#[cfg(any(target_os = "linux", test))]
fn verify_cgroup_ancestry(
    euid: u32,
    self_cgroup_raw: &str,
    parent_cgroup_raw: &str,
    parent_comm: &str,
) -> Result<String> {
    let slice_unit = format!("user-{euid}.slice");
    let required_manager_prefix = format!("/user.slice/{slice_unit}/user@{euid}.service/");

    ensure!(
        parent_comm.trim() == "systemd",
        "parent process is {:?}, expected systemd --user manager",
        parent_comm.trim()
    );

    let self_path = parse_unified_cgroup_path(self_cgroup_raw)?;
    ensure!(
        self_path.starts_with(&required_manager_prefix),
        "cowboy-machine cgroup {self_path:?} is not under {required_manager_prefix:?}"
    );

    let parent_path = parse_unified_cgroup_path(parent_cgroup_raw)?;
    ensure!(
        parent_path.starts_with(&required_manager_prefix),
        "systemd --user cgroup {parent_path:?} is not under {required_manager_prefix:?}"
    );

    Ok(slice_unit)
}

#[cfg(any(target_os = "linux", test))]
async fn read_bounded<R: tokio::io::AsyncRead + Unpin>(
    reader: R,
    limit: usize,
) -> Result<(Vec<u8>, bool)> {
    let mut buf = Vec::new();
    let max_read = (limit as u64).saturating_add(1);
    reader
        .take(max_read)
        .read_to_end(&mut buf)
        .await
        .context("reading bounded subprocess pipe")?;
    let overflowed = buf.len() > limit;
    if overflowed {
        buf.truncate(limit);
    }
    Ok((buf, overflowed))
}

#[cfg(any(target_os = "linux", test))]
async fn query_slice_properties(systemctl_path: &Path, slice_unit: &str) -> Result<String> {
    ensure!(
        systemctl_path.is_absolute(),
        "systemctl path must be absolute: {}",
        systemctl_path.display()
    );

    let mut command = Command::new(systemctl_path);
    command
        .env_clear()
        .args([
            "show",
            slice_unit,
            "--property=LoadState",
            "--property=ActiveState",
            "--property=IPAddressDeny",
            "--property=IPAddressAllow",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    let mut child = command
        .spawn()
        .with_context(|| format!("spawning {} show {slice_unit}", systemctl_path.display()))?;

    let stdout_pipe = child
        .stdout
        .take()
        .context("systemctl child missing stdout pipe")?;
    let stderr_pipe = child
        .stderr
        .take()
        .context("systemctl child missing stderr pipe")?;

    let result = tokio::time::timeout(SYSTEMCTL_TIMEOUT, async {
        let (stdout_res, stderr_res) = tokio::try_join!(
            read_bounded(stdout_pipe, MAX_SYSTEMCTL_STDOUT_BYTES),
            read_bounded(stderr_pipe, MAX_SYSTEMCTL_STDERR_BYTES),
        )?;
        let (stdout, stdout_overflow) = stdout_res;
        let (stderr, stderr_overflow) = stderr_res;
        if stdout_overflow || stderr_overflow {
            let _ = child.kill().await;
            let _ = child.wait().await;
            bail!(
                "systemctl show {slice_unit} exceeded bounded output limit (stdout_overflow={stdout_overflow}, stderr_overflow={stderr_overflow})"
            );
        }
        let status = child
            .wait()
            .await
            .with_context(|| format!("waiting for {} show {slice_unit}", systemctl_path.display()))?;
        Ok::<_, anyhow::Error>((status, stdout, stderr))
    })
    .await;

    let (status, stdout, stderr) = match result {
        Ok(inner) => inner?,
        Err(_) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            bail!("timed out querying {slice_unit} via systemctl");
        }
    };

    ensure!(
        status.success(),
        "systemctl show {slice_unit} failed with {status}: {}",
        String::from_utf8_lossy(&stderr).trim()
    );

    String::from_utf8(stdout).context("systemctl show output was not valid UTF-8")
}

#[cfg(any(target_os = "linux", test))]
fn validate_slice_properties(output: &str) -> Result<()> {
    let mut load_state: Option<&str> = None;
    let mut active_state: Option<&str> = None;
    let mut ip_deny: Option<&str> = None;
    let mut ip_allow: Option<&str> = None;

    for line in output.lines() {
        if line.is_empty() {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            bail!("malformed systemctl show line: {line:?}");
        };
        match key {
            "LoadState" => {
                ensure!(load_state.is_none(), "duplicate LoadState property");
                load_state = Some(value.trim());
            }
            "ActiveState" => {
                ensure!(active_state.is_none(), "duplicate ActiveState property");
                active_state = Some(value.trim());
            }
            "IPAddressDeny" => {
                ensure!(ip_deny.is_none(), "duplicate IPAddressDeny property");
                ip_deny = Some(value.trim());
            }
            "IPAddressAllow" => {
                ensure!(ip_allow.is_none(), "duplicate IPAddressAllow property");
                ip_allow = Some(value.trim());
            }
            other => bail!("unexpected systemctl show property: {other:?}"),
        }
    }

    ensure!(
        load_state == Some("loaded"),
        "slice LoadState is {load_state:?}, expected \"loaded\""
    );
    ensure!(
        active_state == Some("active"),
        "slice ActiveState is {active_state:?}, expected \"active\""
    );

    let deny_tokens: Vec<&str> = ip_deny
        .context("missing IPAddressDeny property")?
        .split_ascii_whitespace()
        .collect();
    ensure!(
        deny_tokens.iter().any(|token| is_all_ipv6_deny(token)),
        "slice IPAddressDeny ({deny_tokens:?}) does not deny ::/0"
    );

    let allow_tokens: Vec<&str> = ip_allow
        .context("missing IPAddressAllow property")?
        .split_ascii_whitespace()
        .collect();
    for token in allow_tokens {
        ensure!(
            is_allowed_non_public_ipv6_or_ipv4(token),
            "slice IPAddressAllow entry {token:?} permits non-local/non-ULA IPv6"
        );
    }

    Ok(())
}

#[cfg(any(target_os = "linux", test))]
fn is_all_ipv6_deny(token: &str) -> bool {
    if token == "any" {
        return true;
    }
    matches!(parse_cidr(token), Ok((IpAddr::V6(addr), 0)) if addr == Ipv6Addr::UNSPECIFIED)
}

/// Permit IPv4 entries, `localhost`, IPv6 loopback (`::1/128`), and strict
/// RFC 4193 ULA subnets (`fc00::/7`, e.g. Stormbird overlay `fd7a:115c:a1e0::/48`).
/// Reject any global unicast, NAT64, link-local, multicast, IPv4-mapped, or
/// broad IPv6 prefix.
#[cfg(any(target_os = "linux", test))]
fn is_allowed_non_public_ipv6_or_ipv4(token: &str) -> bool {
    if token == "localhost" {
        return true;
    }
    match parse_cidr(token) {
        Ok((IpAddr::V4(_), _)) => true,
        Ok((IpAddr::V6(addr), prefix_len)) => {
            if prefix_len == 128 && addr == Ipv6Addr::LOCALHOST {
                return true;
            }
            // RFC 4193 Unique Local Address space: fc00::/7 (first 7 bits == 0b1111110).
            prefix_len >= 7 && (addr.segments()[0] & 0xfe00) == 0xfc00
        }
        Err(_) => false,
    }
}

#[cfg(any(target_os = "linux", test))]
fn parse_cidr(token: &str) -> Result<(IpAddr, u8)> {
    let (addr_str, prefix_opt) = match token.split_once('/') {
        Some((addr, prefix)) => (addr, Some(prefix)),
        None => (token, None),
    };
    let addr: IpAddr = addr_str
        .parse()
        .with_context(|| format!("invalid IP address in CIDR {token:?}"))?;
    let max_prefix = match addr {
        IpAddr::V4(_) => 32,
        IpAddr::V6(_) => 128,
    };
    let prefix_len = match prefix_opt {
        Some(prefix) => {
            let parsed: u8 = prefix
                .parse()
                .with_context(|| format!("invalid prefix length in CIDR {token:?}"))?;
            ensure!(
                parsed <= max_prefix,
                "prefix length {parsed} exceeds {max_prefix} in {token:?}"
            );
            parsed
        }
        None => max_prefix,
    };
    let masked = match addr {
        IpAddr::V4(v4) => {
            let mask = if prefix_len == 0 {
                0u32
            } else {
                u32::MAX << (32 - prefix_len)
            };
            IpAddr::V4(Ipv4Addr::from(u32::from(v4) & mask))
        }
        IpAddr::V6(v6) => {
            let mask = if prefix_len == 0 {
                0u128
            } else {
                u128::MAX << (128 - prefix_len)
            };
            IpAddr::V6(Ipv6Addr::from(u128::from(v6) & mask))
        }
    };
    Ok((masked, prefix_len))
}

#[cfg(target_os = "linux")]
fn probe_kernel_ipv6_egress_blocked() -> Result<()> {
    // 1. Positive proof that PID 1's cgroup v2 eBPF `IPAddressDeny=::/0` is
    //    actually attached and enforcing in the kernel: a routable IPv6 target
    //    outside `2000::/3` MUST succeed at `connect()` (not merely fail routing)
    //    and MUST fail at `send(&[])` with `EPERM`.
    let bpf_socket =
        UdpSocket::bind("[::]:0").context("binding [::]:0 for live cgroup BPF egress probe")?;
    let bpf_target: SocketAddr = BPF_ENFORCEMENT_PROBE
        .parse()
        .context("invalid built-in BPF enforcement probe address")?;
    bpf_socket.connect(bpf_target).with_context(|| {
        format!(
            "connect({BPF_ENFORCEMENT_PROBE}) failed before cgroup BPF egress hook; cannot positively prove cgroup IPAddressDeny=::/0 enforcement"
        )
    })?;
    match bpf_socket.send(&[]) {
        Err(error) if error.raw_os_error() == Some(libc::EPERM) => {}
        Err(error) => {
            bail!(
                "send({BPF_ENFORCEMENT_PROBE}) failed with {error}, expected EPERM from cgroup BPF IPAddressDeny=::/0"
            );
        }
        Ok(sent) => {
            bail!(
                "live IPv6 probe to {BPF_ENFORCEMENT_PROBE} succeeded (sent {sent} bytes); cgroup IPAddressDeny=::/0 is not enforcing in kernel"
            );
        }
    }

    // 2. Also verify global-unicast IPv6 destinations inside `2000::/3` cannot
    //    egress (rejected either by host `2000::/3` RPDB `ENETUNREACH` or by
    //    cgroup BPF `EPERM`).
    for target in GLOBAL_UNICAST_PROBES {
        let socket = UdpSocket::bind("[::]:0")
            .with_context(|| format!("binding [::]:0 for global IPv6 probe {target}"))?;
        let addr: SocketAddr = target
            .parse()
            .with_context(|| format!("invalid built-in IPv6 probe address {target}"))?;
        match socket.connect(addr) {
            Err(error)
                if matches!(
                    error.raw_os_error(),
                    Some(libc::EPERM | libc::EACCES | libc::ENETUNREACH)
                ) =>
            {
                continue;
            }
            Err(error) => {
                bail!("unexpected errno probing global IPv6 connect({target}): {error}");
            }
            Ok(()) => match socket.send(&[]) {
                Err(error) if error.raw_os_error() == Some(libc::EPERM) => continue,
                Err(error) => {
                    bail!("unexpected errno probing global IPv6 send({target}): {error}");
                }
                Ok(sent) => {
                    bail!("live global IPv6 probe to {target} succeeded (sent {sent} bytes)");
                }
            },
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cgroup_ancestry_accepts_matching_user_slice_and_systemd_parent() {
        let slice = verify_cgroup_ancestry(
            1000,
            "0::/user.slice/user-1000.slice/user@1000.service/app.slice/cowboy-machine.service\n",
            "0::/user.slice/user-1000.slice/user@1000.service/init.scope\n",
            "systemd\n",
        )
        .unwrap();
        assert_eq!(slice, "user-1000.slice");
    }

    #[test]
    fn cgroup_ancestry_rejects_wrong_uid_parent_or_slice() {
        assert!(
            verify_cgroup_ancestry(
                1000,
                "0::/user.slice/user-1000.slice/user@1000.service/app.slice/cowboy-machine.service\n",
                "0::/user.slice/user-1000.slice/user@1000.service/init.scope\n",
                "bash\n",
            )
            .is_err()
        );
        assert!(
            verify_cgroup_ancestry(
                1000,
                "0::/system.slice/cowboy-machine.service\n",
                "0::/user.slice/user-1000.slice/user@1000.service/init.scope\n",
                "systemd\n",
            )
            .is_err()
        );
        assert!(
            verify_cgroup_ancestry(
                1000,
                "0::/user.slice/user-1001.slice/user@1001.service/app.slice/cowboy-machine.service\n",
                "0::/user.slice/user-1001.slice/user@1001.service/init.scope\n",
                "systemd\n",
            )
            .is_err()
        );
        assert!(
            verify_cgroup_ancestry(
                1000,
                "0::/user.slice/user-1000.slice/user@1000.service/app.slice/cowboy-machine.service\n",
                "0::/init.scope\n",
                "systemd\n",
            )
            .is_err()
        );
    }

    #[test]
    fn slice_properties_accept_hawk_and_falcon_allowlist() {
        let output = "\
LoadState=loaded
ActiveState=active
IPAddressAllow=fd7a:115c:a1e0::/48 ::1/128
IPAddressDeny=::/0
";
        validate_slice_properties(output).unwrap();

        let minimal = "\
LoadState=loaded
ActiveState=active
IPAddressAllow=0.0.0.0/0 localhost
IPAddressDeny=::/0
";
        validate_slice_properties(minimal).unwrap();
    }

    #[test]
    fn slice_properties_reject_missing_deny_or_public_ipv6_allow() {
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=::1/128\nIPAddressDeny=2000::/3\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=inactive\nIPAddressAllow=::1/128\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=2000::/3\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=64:ff9b::/96\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=fe80::/10\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=fc00::/6\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=any\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=link-local\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=::ffff:0:0/96\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
        assert!(
            validate_slice_properties(
                "LoadState=loaded\nActiveState=active\nIPAddressAllow=not-an-ip\nIPAddressDeny=::/0\n"
            )
            .is_err()
        );
    }

    #[test]
    fn parse_cidr_normalizes_host_bits_and_rejects_out_of_range_prefix() {
        assert_eq!(
            parse_cidr("fd7a:115c:a1e0::4/48").unwrap(),
            (IpAddr::V6("fd7a:115c:a1e0::".parse().unwrap()), 48)
        );
        assert!(parse_cidr("fd7a::/129").is_err());
        assert!(parse_cidr("127.0.0.1/33").is_err());
    }

    #[tokio::test]
    async fn query_slice_properties_enforces_absolute_path_bounds_and_exit_status() {
        use std::os::unix::fs::PermissionsExt as _;

        assert!(
            query_slice_properties(Path::new("systemctl"), "user-1000.slice")
                .await
                .is_err()
        );

        let dir = tempfile::tempdir().unwrap();
        let mock = dir.path().join("mock-systemctl");
        std::fs::write(
            &mock,
            "#!/bin/sh\nprintf 'LoadState=loaded\\nActiveState=active\\nIPAddressAllow=fd7a:115c:a1e0::/48 ::1/128\\nIPAddressDeny=::/0\\n'\n",
        )
        .unwrap();
        std::fs::set_permissions(&mock, std::fs::Permissions::from_mode(0o755)).unwrap();

        let out = query_slice_properties(&mock, "user-1000.slice")
            .await
            .unwrap();
        validate_slice_properties(&out).unwrap();

        let failing_mock = dir.path().join("failing-systemctl");
        std::fs::write(&failing_mock, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&failing_mock, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(
            query_slice_properties(&failing_mock, "user-1000.slice")
                .await
                .is_err()
        );

        let huge_mock = dir.path().join("huge-systemctl");
        std::fs::write(
            &huge_mock,
            "#!/bin/sh\nline='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'\ni=0\nwhile [ \"$i\" -lt 800 ]; do\n  printf '%s\\n' \"$line\"\n  i=$((i + 1))\ndone\n",
        )
        .unwrap();
        std::fs::set_permissions(&huge_mock, std::fs::Permissions::from_mode(0o755)).unwrap();
        let err = query_slice_properties(&huge_mock, "user-1000.slice")
            .await
            .unwrap_err();
        assert!(
            err.to_string().contains("bounded output limit"),
            "unexpected error: {err}"
        );
    }
}
