//! Build-time allocator policy and service-cgroup memory observability.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const CGROUP_ROOT: &str = "/sys/fs/cgroup";

pub const MEMORY_SCHEMA_ERROR: &str = "memory_schema must be 1 or 2";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MemorySchema {
    #[default]
    Legacy,
    Provider,
}

impl MemorySchema {
    pub fn resolve(value: Option<u8>) -> Result<Self, &'static str> {
        match value {
            None | Some(1) => Ok(Self::Legacy),
            Some(2) => Ok(Self::Provider),
            _ => Err(MEMORY_SCHEMA_ERROR),
        }
    }
}

#[derive(Default, Deserialize)]
pub struct MemorySchemaQuery {
    pub memory_schema: Option<u8>,
}

#[derive(Debug, Serialize)]
pub struct ProviderMemoryState {
    memory_schema: u8,
    memory_availability: &'static str,
    memory_provider: Option<String>,
    memory_observed_at_ms: Option<i64>,
    memory_age_ms: Option<u64>,
    cgroup_peak_source: &'static str,
}

impl ProviderMemoryState {
    // The local read release has no compatible optional producer.
    pub const NOT_INSTALLED: Self = Self {
        memory_schema: 2,
        memory_availability: "not_installed",
        memory_provider: None,
        memory_observed_at_ms: None,
        memory_age_ms: None,
        cgroup_peak_source: "unavailable",
    };
}

#[derive(Debug, Default, Serialize)]
pub struct RuntimeMemoryFields {
    pub daemon_rss_bytes: Option<u64>,
    pub daemon_rss_peak_bytes: Option<u64>,
    pub cgroup_memory_bytes: Option<u64>,
    pub cgroup_memory_peak_bytes: Option<u64>,
    #[serde(flatten)]
    pub provider: Option<ProviderMemoryState>,
}

impl RuntimeMemoryFields {
    #[must_use]
    pub fn not_installed() -> Self {
        Self {
            provider: Some(ProviderMemoryState::NOT_INSTALLED),
            ..Self::default()
        }
    }
}

pub(crate) fn overview_memory(schema: MemorySchema) -> RuntimeMemoryFields {
    if schema == MemorySchema::Provider {
        return RuntimeMemoryFields::not_installed();
    }
    let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let bytes = |label: &str| {
        status.lines().find_map(|line| {
            line.strip_prefix(label)?
                .split_whitespace()
                .next()?
                .parse::<u64>()
                .ok()
                .map(|kb| kb.saturating_mul(1024))
        })
    };
    let cgroup = own_cgroup_memory();
    RuntimeMemoryFields {
        daemon_rss_bytes: bytes("VmRSS:"),
        daemon_rss_peak_bytes: bytes("VmHWM:"),
        cgroup_memory_bytes: cgroup.map(|m| m.current_bytes),
        cgroup_memory_peak_bytes: cgroup.map(|m| m.peak_bytes),
        provider: None,
    }
}

/// The controller's Nix release supplies this while compiling jemalloc. Keeping
/// the exact value in the Cowboy binary lets startup logs prove which policy an
/// immutable release was built with without adding a `mallctl` wrapper (and its
/// additional supply-chain surface) to the long-lived daemon.
#[must_use]
pub const fn compiled_malloc_conf() -> Option<&'static str> {
    option_env!("JEMALLOC_SYS_WITH_MALLOC_CONF")
}

/// `MALLOC_CONF` is applied by jemalloc after its compiled-in policy and can
/// therefore intentionally override it at launch. Surface a non-empty override
/// beside the compiled configuration so operators never diagnose the wrong
/// effective policy.
#[must_use]
pub fn runtime_malloc_conf_override() -> Option<String> {
    std::env::var("MALLOC_CONF")
        .ok()
        .filter(|value| !value.trim().is_empty())
}

/// Memory charged to Cowboy's complete service cgroup, including short-lived
/// usage collectors and any delegated child cgroups. This complements the
/// daemon-only RSS metric when diagnosing service-level startup peaks.
#[derive(Debug, Clone, Copy, Default)]
pub struct CgroupMemory {
    pub current_bytes: u64,
    pub peak_bytes: u64,
}

/// Current and lifetime-high cgroup-v2 memory, when Cowboy's own cgroup can be
/// resolved. Older kernels without `memory.peak` fall back to the current value.
#[must_use]
pub fn own_cgroup_memory() -> Option<CgroupMemory> {
    let raw = std::fs::read_to_string("/proc/self/cgroup").ok()?;
    let relative = raw.lines().find_map(|line| line.strip_prefix("0::"))?;
    let directory = PathBuf::from(CGROUP_ROOT).join(relative.trim_start_matches('/'));
    if !directory.is_dir() {
        return None;
    }
    let current_bytes = read_memory_counter(&directory.join("memory.current"))?;
    let peak_bytes = read_memory_counter(&directory.join("memory.peak")).unwrap_or(current_bytes);
    Some(CgroupMemory {
        current_bytes,
        peak_bytes,
    })
}

fn read_memory_counter(path: &std::path::Path) -> Option<u64> {
    std::fs::read_to_string(path).ok()?.trim().parse().ok()
}
