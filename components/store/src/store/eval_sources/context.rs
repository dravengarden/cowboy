use std::collections::BTreeMap;

use anyhow::Result;
use serde_json::{Value, json};

use crate::store::turn_cache_facts::extract_session_model;

use super::super::super::{EvalDigestKind, EvalEnvelope};
use super::super::hmac_key;
use super::{Store, millis, sql};

#[derive(sqlx::FromRow)]
struct SessionContext {
    id: String,
    created_ms: i64,
    owner_user_id: Option<String>,
    machine_id: String,
    workspace_id: Option<String>,
    session_origin: String,
    inventory: Value,
    config_options: Option<Value>,
    last_usage: Option<Value>,
}

#[derive(sqlx::FromRow)]
struct AgentContext {
    agent_no: i32,
    provider: String,
    provider_account_id: String,
    provider_version: String,
    provider_generation_digest: String,
    config_preferences: Value,
    execution_binding: Option<Value>,
    active: bool,
}

impl Store {
    /// With no agent hint this returns just the active agent. Transcript
    /// projection loads every segment's agent in one query instead.
    pub async fn eval_session_envelope(
        &self,
        session_id: &str,
        agent_no: Option<i32>,
    ) -> Result<EvalEnvelope> {
        let key = self.eval_user_text_hmac_key().await?;
        let mut contexts = self
            .eval_agent_envelopes(session_id, agent_no, false, &key)
            .await?;
        Ok(contexts.pop_first().map_or_else(
            || EvalEnvelope {
                session_id: Some(session_id.to_owned()),
                ..Default::default()
            },
            |(_, envelope)| envelope,
        ))
    }

    pub(super) async fn eval_agent_envelopes(
        &self,
        session_id: &str,
        agent_no: Option<i32>,
        all: bool,
        key: &[u8; 32],
    ) -> Result<BTreeMap<i32, EvalEnvelope>> {
        let Some(session) = self.eval_session_context(session_id).await? else {
            return Ok(BTreeMap::new());
        };
        let agents: Vec<AgentContext> = read_source!(self, |pool, _postgres| {
            sql::query_as(
                "SELECT a.agent_no, a.provider, a.provider_account_id, a.provider_version,
                        a.provider_generation_digest, a.config_preferences, a.execution_binding,
                        a.state = 'active' AS active
                 FROM session_agents a WHERE a.session_id = $1
                   AND (CAST($2 AS BOOLEAN) OR (CAST($3 AS INTEGER) IS NULL AND a.state = 'active') OR a.agent_no = $3)",
            )
            .bind(session_id)
            .bind(all)
            .bind(agent_no)
            .fetch_all(pool)
            .await
        })?;
        let mut envelopes = BTreeMap::new();
        for agent in agents {
            let envelope = session.agent_envelope(self, &agent, key).await?;
            envelopes.insert(agent.agent_no, envelope);
        }
        Ok(envelopes)
    }

    async fn eval_session_context(&self, session_id: &str) -> Result<Option<SessionContext>> {
        Ok(read_source!(self, |pool, postgres| {
            let created = millis("s.created_at", postgres);
            let query = format!(
                "SELECT s.id, {created} AS created_ms, s.owner_user_id, s.machine_id, s.workspace_id,
                        s.config_options, s.last_usage, m.inventory,
                        CASE WHEN s.system THEN 'system'
                             WHEN EXISTS (SELECT 1 FROM automation_runs r WHERE r.session_id = s.id)
                               THEN 'automation'
                             WHEN EXISTS (SELECT 1 FROM managed_agent_calls c WHERE c.child_session_id = s.id)
                               OR EXISTS (SELECT 1 FROM subagent_sessions c WHERE c.child_session_id = s.id)
                               OR EXISTS (SELECT 1 FROM swarm_members c WHERE c.session_id = s.id)
                               OR EXISTS (SELECT 1 FROM workflow_agents c WHERE c.session_id = s.id)
                               OR EXISTS (SELECT 1 FROM settings x WHERE x.key = 'session_created_by:' || s.id)
                               THEN 'managed_child'
                             ELSE 'interactive'
                        END AS session_origin
                 FROM sessions s JOIN machines m ON m.id = s.machine_id WHERE s.id = $1",
            );
            sql::query_as(&query)
                .bind(session_id)
                .fetch_optional(pool)
                .await
        })?)
    }
}

impl SessionContext {
    async fn agent_envelope(
        &self,
        store: &Store,
        agent: &AgentContext,
        key: &[u8; 32],
    ) -> Result<EvalEnvelope> {
        let binding = agent
            .execution_binding
            .as_ref()
            .map(|raw| crate::execution_environment::ExecutionBinding::from_record(raw.clone()));
        let (mode, target) = execution_location(binding.as_ref(), &self.machine_id);
        let inventory = if target == self.machine_id {
            self.inventory.clone()
        } else {
            read_source!(store, |pool, _postgres| {
                sql::query_scalar::<_, Value>("SELECT inventory FROM machines WHERE id = $1")
                    .bind(target)
                    .fetch_optional(pool)
                    .await
            })?
            .unwrap_or(Value::Null)
        };
        let release = json!({
            "controller": env!("CARGO_PKG_VERSION"),
            "machine_components": component_versions(&inventory),
            "provider_version": agent.provider_version,
            "provider_generation_digest": agent.provider_generation_digest,
        });
        let config = config_dimensions(&agent.config_preferences);
        let model = agent
            .active
            .then(|| {
                extract_session_model(
                    self.last_usage.as_ref(),
                    Some(&agent.config_preferences),
                    self.config_options.as_ref(),
                )
            })
            .flatten();
        let origin = if self.session_origin == "system" {
            "system"
        } else if binding
            .as_ref()
            .is_some_and(|binding| binding.automation_run().is_some())
        {
            "automation"
        } else if binding
            .as_ref()
            .is_some_and(|binding| binding.managed().is_some())
        {
            "managed_child"
        } else {
            &self.session_origin
        };
        Ok(EvalEnvelope {
            session_id: Some(self.id.clone()),
            session_created_at_ms: Some(self.created_ms).filter(|time| *time > 0),
            owner_user_id: self.owner_user_id.clone(),
            agent_no: Some(agent.agent_no),
            session_origin: Some(origin.to_owned()),
            provider: Some(agent.provider.clone()),
            provider_version: nonempty(&agent.provider_version),
            model,
            effort: ["reasoning_effort", "effort"]
                .into_iter()
                .find_map(|name| agent.config_preferences[name].as_str().and_then(nonempty)),
            account_id: nonempty(&agent.provider_account_id),
            machine_id: Some(self.machine_id.clone()),
            execution_mode: mode.map(str::to_owned),
            workspace_key: self
                .workspace_id
                .as_deref()
                .map(|id| hmac_key(key, id.as_bytes())),
            release_set_digest: Some(
                store
                    .intern_eval_digest(EvalDigestKind::ReleaseSet, &release)
                    .await?,
            ),
            config_digest: Some(
                store
                    .intern_eval_digest(EvalDigestKind::Config, &config)
                    .await?,
            ),
            ..Default::default()
        })
    }
}

fn nonempty(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_owned())
}

fn execution_location(
    binding: Option<&crate::execution_environment::ExecutionBinding>,
    machine: &str,
) -> (Option<&'static str>, String) {
    let Some(binding) = binding else {
        return (Some("native"), machine.to_owned());
    };
    if let Ok(remote) = binding.decode() {
        let mode = if remote.runtime.machine_id == remote.environment.machine_id {
            "remote"
        } else {
            "split"
        };
        (Some(mode), remote.environment.machine_id)
    } else if let Some(child) = binding.managed_child() {
        (Some("native"), child.machine_id)
    } else if let Some(run) = binding.automation_run() {
        let mode = if run.execution_machine_id == run.runtime_machine_id {
            "remote"
        } else {
            "split"
        };
        (Some(mode), run.execution_machine_id)
    } else {
        (None, machine.to_owned())
    }
}

fn config_dimensions(preferences: &Value) -> Value {
    Value::Object(
        [
            ("mcp_profile", "cowboy_mcp_profile"),
            ("mcp_surface", "mcp_surface"),
            ("skills_catalog_digest", "skills_catalog_digest"),
            ("capability_policy_digest", "capability_policy_digest"),
        ]
        .into_iter()
        .filter_map(|(name, key)| {
            preferences
                .get(key)
                .and_then(Value::as_str)
                .map(|value| (name.to_owned(), json!(value)))
        })
        .collect(),
    )
}

pub fn component_versions(inventory: &Value) -> BTreeMap<String, String> {
    inventory["components"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            Some((
                item["id"].as_str()?.to_owned(),
                item["version"].as_str()?.to_owned(),
            ))
        })
        .filter(|(_, value)| !value.is_empty())
        .collect()
}
