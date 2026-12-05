//! Trusted per-child launch policies delivered through Machine protocol and
//! worker CLI args -> 0600 execution descriptor.

use serde::{Deserialize, Serialize};

/// Trusted per-child launch policy for a Tier B durable subagent session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SubagentLaunchPolicy {
    pub parent_session_id: String,
    pub enable_write_tools: bool,
    pub enable_mcp_tools: bool,
}

impl SubagentLaunchPolicy {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !is_valid_policy_id(&self.parent_session_id) {
            return Err("invalid subagent launch policy parent_session_id");
        }
        Ok(())
    }
}

/// Trusted per-worker launch policy for a Stage 3 Cowboy-hosted Swarm worker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SwarmLaunchPolicy {
    pub swarm_id: String,
    pub coordinator_session_id: String,
    pub member_id: String,
    pub member_name: String,
    pub depth: u8,
    pub enable_write_tools: bool,
    pub enable_mcp_tools: bool,
}

impl SwarmLaunchPolicy {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !is_valid_policy_id(&self.swarm_id) {
            return Err("invalid swarm launch policy swarm_id");
        }
        if !is_valid_policy_id(&self.coordinator_session_id) {
            return Err("invalid swarm launch policy coordinator_session_id");
        }
        if !is_valid_policy_id(&self.member_id) {
            return Err("invalid swarm launch policy member_id");
        }
        if !is_valid_swarm_member_name(&self.member_name) {
            return Err("invalid swarm launch policy member_name");
        }
        if !matches!(self.depth, 1 | 2) {
            return Err("invalid swarm launch policy depth");
        }
        Ok(())
    }
}

/// Trusted per-child launch policy for a Stage 4 Target-hosted workflow agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkflowAgentLaunchPolicy {
    pub workflow_id: String,
    pub agent_id: String,
    pub parent_session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub type_name: String,
    pub enable_write_tools: bool,
    pub enable_mcp_tools: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system_prompt: Option<String>,
}

impl WorkflowAgentLaunchPolicy {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !is_valid_policy_id(&self.workflow_id) {
            return Err("invalid workflow agent launch policy workflow_id");
        }
        if !is_valid_policy_id(&self.agent_id) {
            return Err("invalid workflow agent launch policy agent_id");
        }
        if !is_valid_policy_id(&self.parent_session_id) {
            return Err("invalid workflow agent launch policy parent_session_id");
        }
        if self.type_name.is_empty()
            || self.type_name.len() > 48
            || !self
                .type_name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
        {
            return Err("invalid workflow agent launch policy type_name");
        }
        if !self.enable_write_tools && self.enable_mcp_tools {
            return Err("read-only workflow agent cannot enable arbitrary MCP tools");
        }
        if self.role.as_ref().is_some_and(|r| r.len() > 160) {
            return Err("invalid workflow agent launch policy role");
        }
        if self
            .system_prompt
            .as_ref()
            .is_some_and(|s| s.len() > 32 * 1024)
        {
            return Err("invalid workflow agent launch policy system_prompt");
        }
        Ok(())
    }
}

fn is_valid_policy_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[must_use]
pub fn is_valid_swarm_member_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 24 {
        return false;
    }
    if name == "all" || name == "coordinator" || name.starts_with("coordinator-") {
        return false;
    }
    let bytes = name.as_bytes();
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
}
