//! Agent-scoped revocation evidence. The legacy receipt remains available
//! for protocol-72 agent 1; recorded retired proof never dispatches a stop.
use super::{SessionTarget, stops::Evidence};
use crate::session_agent_key::SessionAgentKey;
use crate::store::{StorageBackend, Store, observed_sql as sql, provider_accounts::Receipt};
use anyhow::Result;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentStop {
    Retired { exit: serde_json::Value },
    Current { evidence: Evidence },
}

impl AgentStop {
    pub fn retired(&self) -> bool {
        matches!(self, Self::Retired { exit } if exit["tree_exited"]==true && exit["stops_settled"]==true && exit["admission_released"]==true)
    }
}

/// Agent 1's predecessor may strengthen its legacy stop while R1 is rolled
/// back. Prefer that tree proof only for the exact matching current evidence.
#[must_use]
pub fn current_evidence<'a>(current: &'a Evidence, legacy: Option<&'a Evidence>) -> &'a Evidence {
    legacy
        .filter(|old| {
            current.tree_exit.is_none()
                && old.tree_exit.is_some()
                && old.account_id == current.account_id
                && old.session_id == current.session_id
                && old.machine_id == current.machine_id
                && old.recipient_fingerprint == current.recipient_fingerprint
        })
        .unwrap_or(current)
}

macro_rules! capture {
    ($name:ident, $db:ty) => {
        pub(in crate::store::provider_accounts) async fn $name(tx:&mut sqlx::Transaction<'_, $db>, owner:&str, operation:&str, receipt:&Receipt) -> Result<()> {
            let Some(plan)=&receipt.revocation else {return Ok(())};
            let rows: Vec<(String,i32,Option<serde_json::Value>)>=sql::query_as("SELECT a.session_id,a.agent_no,a.exit_evidence FROM session_agents a JOIN sessions s ON s.id=a.session_id WHERE s.owner_user_id=$1 AND a.provider_account_id=$2 AND a.state='retired'")
                .bind(owner).bind(receipt.account_id.as_str()).fetch_all(&mut **tx).await?;
            for (session,number,exit) in rows {
                if let Some(exit)=exit {
                    let value=AgentStop::Retired {exit};
                    if value.retired() {
                        sql::query("INSERT INTO provider_account_agent_stops(owner_user_id,operation_id,session_id,agent_no,value) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING")
                            .bind(owner).bind(operation).bind(session).bind(number).bind(serde_json::to_string(&value)?).execute(&mut **tx).await?;
                    }
                }
            }
            // Retired-only targets are complete as soon as the captured proof
            // is durable. No synthetic Machine observation is fabricated.
            for target in &plan.sessions {
                let count: i64=sql::query_scalar("SELECT COUNT(*) FROM provider_account_agent_stops WHERE owner_user_id=$1 AND operation_id=$2 AND session_id=$3")
                    .bind(owner).bind(operation).bind(&target.session_id).fetch_one(&mut **tx).await?;
                if usize::try_from(count)?==target.agent_nos.len() && let Some(machine)=&target.machine_id {
                    let aggregate=Evidence {account_id:receipt.account_id.clone(),session_id:target.session_id.clone(),machine_id:machine.clone(),recipient_fingerprint:String::new(),tree_exit:None};
                    sql::query("INSERT INTO provider_account_stops(owner_user_id,operation_id,session_id,value) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING")
                        .bind(owner).bind(operation).bind(&target.session_id).bind(serde_json::to_string(&aggregate)?).execute(&mut **tx).await?;
                }
            }
            Ok(())
        }
    }
}
capture!(capture_retired_pg, sqlx::Postgres);
capture!(capture_retired_sqlite, sqlx::Sqlite);

impl Store {
    pub async fn provider_account_agent_stop(
        &self,
        owner: &str,
        operation: &str,
        key: &SessionAgentKey,
    ) -> Result<Option<AgentStop>> {
        let query = "SELECT value FROM provider_account_agent_stops WHERE owner_user_id=$1 AND operation_id=$2 AND session_id=$3 AND agent_no=$4";
        let number = i32::try_from(key.agent_no())?;
        let value: Option<String> = match &self.backend {
            StorageBackend::Postgres(db) => {
                sql::query_scalar(query)
                    .bind(owner)
                    .bind(operation)
                    .bind(key.session_id())
                    .bind(number)
                    .fetch_optional(&db.pool)
                    .await?
            }
            StorageBackend::Sqlite(db) => {
                sql::query_scalar(query)
                    .bind(owner)
                    .bind(operation)
                    .bind(key.session_id())
                    .bind(number)
                    .fetch_optional(&db.pool)
                    .await?
            }
        };
        Ok(value
            .map(|value| serde_json::from_str(&value))
            .transpose()?)
    }
    pub async fn revocation_target_retired(
        &self,
        owner: &str,
        operation: &str,
        target: &SessionTarget,
    ) -> Result<bool> {
        anyhow::ensure!(
            !target.agent_nos.is_empty() && target.agent_nos.iter().all(|n| *n > 0),
            "invalid revocation agent scope"
        );
        for number in &target.agent_nos {
            if !self
                .provider_account_agent_stop(
                    owner,
                    operation,
                    &SessionAgentKey::new(&target.session_id, *number),
                )
                .await?
                .is_some_and(|e| e.retired())
            {
                return Ok(false);
            }
        }
        Ok(!target.agent_nos.is_empty())
    }
}

macro_rules! check_agents {
    ($name:ident,$db:ty) => {
        pub(super) async fn $name(tx:&mut sqlx::Transaction<'_, $db>,owner:&str,operation:&str,receipt:&Receipt,plan:&super::Plan)->Result<bool> {
            for target in &plan.sessions {
                anyhow::ensure!(!target.agent_nos.is_empty() && target.agent_nos.iter().all(|n|*n>0), "invalid revocation agent scope");
                let value: Option<String> = sql::query_scalar("SELECT value FROM provider_account_stops WHERE owner_user_id=$1 AND operation_id=$2 AND session_id=$3")
                    .bind(owner).bind(operation).bind(&target.session_id).fetch_optional(&mut **tx).await?;
                let stopped: Option<Evidence> = value.map(|value| serde_json::from_str(&value)).transpose()?;
                for agent in &target.agent_nos {
                    let value:Option<String>=sql::query_scalar("SELECT value FROM provider_account_agent_stops WHERE owner_user_id=$1 AND operation_id=$2 AND session_id=$3 AND agent_no=$4").bind(owner).bind(operation).bind(&target.session_id).bind(i32::try_from(*agent)?).fetch_optional(&mut **tx).await?;
                    let evidence:Option<AgentStop>=value.map(|value|serde_json::from_str(&value)).transpose()?;
                    let missing=match evidence {
                        Some(e) if e.retired()=>vec![],
                        Some(AgentStop::Current {evidence})=>super::readiness::session_missing(receipt,target,Some(current_evidence(&evidence,stopped.as_ref()))),
                        _=>super::readiness::session_missing(receipt,target,if *agent==1 {stopped.as_ref()} else {None}),
                    };
                    if !missing.is_empty() {return Ok(false);}
                }
            }
            Ok(true)
        }
    }
}
check_agents!(all_satisfied_pg, sqlx::Postgres);
check_agents!(all_satisfied_sqlite, sqlx::Sqlite);
