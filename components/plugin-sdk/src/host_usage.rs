//! Usage collector kinds and validation helpers for [`crate::host::PluginUsageSpec`].

use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::validate_plugin_id;

/// `session`, `command`, and `named-native` are the host primitives. Any other
/// value is retained as an opaque plugin identifier so a new collector can be
/// shipped without changing Cowboy's enum or matching a new Provider id in core.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum UsageCollectorKind {
    #[default]
    Session,
    Command,
    /// Per-account direct native usage collector running inside the named
    /// account's Machine-local `native/home` (with `ipv4_only_v1` and durable
    /// cgroup exit confirmation). Always excluded from Service/default routing.
    NamedNative,
    Named(String),
}

impl Serialize for UsageCollectorKind {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for UsageCollectorKind {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = String::deserialize(deserializer)?;
        Ok(match value.as_str() {
            "session" => Self::Session,
            "command" => Self::Command,
            "named-native" => Self::NamedNative,
            _ => Self::Named(value),
        })
    }
}

impl UsageCollectorKind {
    #[must_use]
    pub fn as_str(&self) -> &str {
        match self {
            Self::Session => "session",
            Self::Command => "command",
            Self::NamedNative => "named-native",
            Self::Named(value) => value,
        }
    }

    #[must_use]
    pub fn is_session(&self) -> bool {
        matches!(self, Self::Session)
    }

    #[must_use]
    pub fn is_command(&self) -> bool {
        matches!(self, Self::Command)
    }

    #[must_use]
    pub fn is_named_native(&self) -> bool {
        matches!(self, Self::NamedNative)
    }
}

pub(crate) fn validate_usage_collector(
    collector: &UsageCollectorKind,
    collector_argv_empty: bool,
    collector_sidecars_empty: bool,
    named_native_command: Option<&str>,
    named_native_args: &[String],
) -> Result<()> {
    ensure!(
        collector_sidecars_empty || (!collector_argv_empty && collector.is_command()),
        "plugin usage sidecars require a command collector"
    );
    if collector.is_named_native() {
        ensure!(
            collector_argv_empty && collector_sidecars_empty,
            "named-native usage collector cannot declare Service collector_argv or sidecars"
        );
        let command = named_native_command
            .context("named-native usage collector requires named_native_command")?;
        validate_plugin_id(command).context("invalid named_native_command identifier")?;
        ensure!(
            !named_native_args.is_empty() && named_native_args.len() <= 16,
            "named-native usage collector requires 1..=16 named_native_args"
        );
        for arg in named_native_args {
            ensure!(
                !arg.is_empty()
                    && arg.len() <= 128
                    && !arg
                        .bytes()
                        .any(|b| b.is_ascii_control() || b.is_ascii_whitespace()),
                "invalid named_native_args entry"
            );
        }
    } else {
        ensure!(
            named_native_command.is_none() && named_native_args.is_empty(),
            "named_native_command and named_native_args require collector = named-native"
        );
    }
    Ok(())
}
