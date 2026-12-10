//! The R1 store-side advance state machine is compiled only into tests.
//! Protocol-73 dispatch and recovery are supplied by R2.
use super::super::{StorageBackend, Store, observed_sql as sql};
use crate::session_agent_key::SessionAgentKey;
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(in crate::store) struct AgentRef {
    pub agent_no: u32,
    pub provider: String,
    pub provider_account_id: String,
}

/// Full target projection (retired agents can be reactivated).
#[derive(Debug, Clone)]
pub(in crate::store) struct Target {
    pub identity: AgentRef,
    pub version: String,
    pub digest: String,
    pub auth_generation: Option<i64>,
    pub behavior: Option<Value>,
    pub preferences: Value,
    pub binding: Option<Value>,
    pub native: Option<String>,
}

// R2 will validate the Machine receipt before admitting this store operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(in crate::store) struct ExitProof {
    pub tree_exited: bool,
    pub stops_settled: bool,
    pub admission_released: bool,
}
impl ExitProof {
    fn complete(&self) -> bool {
        self.tree_exited && self.stops_settled && self.admission_released
    }
}

macro_rules! journal {
    ($plan:ident, $phase:ident, $commit:ident, $db:ty, $event_stamp:literal, $event_time:literal) => {
        async fn $plan(tx: &mut sqlx::Transaction<'_, $db>, key: &SessionAgentKey, op: &str, from: &AgentRef, to: &AgentRef) -> Result<()> {
            ensure!(key.agent_no()==from.agent_no && from.agent_no!=to.agent_no && to.agent_no>0, "advance identity mismatch");
            let current: (i32,String,String) = sql::query_as("SELECT agent_no,provider,provider_account_id FROM session_agents WHERE session_id=$1 AND state='active'").bind(key.session_id()).fetch_one(&mut **tx).await?;
            ensure!(current==(i32::try_from(from.agent_no)?,from.provider.clone(),from.provider_account_id.clone()), "advance source changed");
            let stamp=chrono::Utc::now().timestamp_millis();
            sql::query("INSERT INTO session_agent_advances(session_id,operation_id,from_agent,to_agent,phase,created_at_ms,updated_at_ms) VALUES ($1,$2,$3,$4,'planned',$5,$5) ON CONFLICT(session_id,operation_id) DO NOTHING")
                .bind(key.session_id()).bind(op).bind(serde_json::to_value(from)?).bind(serde_json::to_value(to)?).bind(stamp).execute(&mut **tx).await?;
            let (old_from,old_to): (Value,Value) = sql::query_as("SELECT from_agent,to_agent FROM session_agent_advances WHERE session_id=$1 AND operation_id=$2").bind(key.session_id()).bind(op).fetch_one(&mut **tx).await?;
            ensure!(old_from==serde_json::to_value(from)? && old_to==serde_json::to_value(to)?, "operation reused");
            Ok(())
        }
        async fn $phase(tx: &mut sqlx::Transaction<'_, $db>, key: &SessionAgentKey, op:&str, from:&str, to:&str, receipt:Option<&ExitProof>) -> Result<()> {
            let allowed = matches!((from,to), ("planned","stop_requested"|"aborted")|("stop_requested","machine_advanced"|"abort_requested")|("abort_requested","machine_advanced"|"aborted"));
            ensure!(allowed, "invalid advance transition");
            ensure!(to!="machine_advanced" || receipt.is_some_and(ExitProof::complete), "incomplete exit proof");
            let result=sql::query("UPDATE session_agent_advances SET phase=$4,receipt=$5,updated_at_ms=$6 WHERE session_id=$1 AND operation_id=$2 AND phase=$3")
                .bind(key.session_id()).bind(op).bind(from).bind(to).bind(receipt.map(serde_json::to_value).transpose()?).bind(chrono::Utc::now().timestamp_millis()).execute(&mut **tx).await?;
            ensure!(result.rows_affected()==1, "advance phase changed");
            Ok(())
        }
        async fn $commit(tx: &mut sqlx::Transaction<'_, $db>, key: &SessionAgentKey, op:&str, target:&Target) -> Result<()> {
            let (from,to,phase,receipt): (Value,Value,String,Option<Value>)=sql::query_as("SELECT from_agent,to_agent,phase,receipt FROM session_agent_advances WHERE session_id=$1 AND operation_id=$2").bind(key.session_id()).bind(op).fetch_one(&mut **tx).await?;
            let from: AgentRef=serde_json::from_value(from)?;
            let to: AgentRef=serde_json::from_value(to)?;
            ensure!(from.agent_no==key.agent_no() && to==target.identity, "advance identity mismatch");
            if phase=="committed" { return Ok(()); }
            ensure!(phase=="machine_advanced", "advance not confirmed");
            let receipt=receipt.ok_or_else(|| anyhow::anyhow!("exit proof missing"))?;
            ensure!(serde_json::from_value::<ExitProof>(receipt.clone())?.complete(), "incomplete exit proof");
            let stamp=chrono::Utc::now().timestamp_millis();
            let seq: i64=sql::query_scalar("UPDATE sessions SET next_seq=CASE WHEN next_seq=0 THEN 2 ELSE next_seq+1 END WHERE id=$1 RETURNING next_seq-1").bind(key.session_id()).fetch_one(&mut **tx).await?;
            let number=i32::try_from(to.agent_no)?;
            // Retired rows are authoritative, including NULL written by Full
            // Clear. The caller may attest the retained value, not replace it.
            let retained: Option<(Option<String>,)> = sql::query_as("SELECT agent_session_id FROM session_agents WHERE session_id=$1 AND agent_no=$2")
                .bind(key.session_id()).bind(number).fetch_optional(&mut **tx).await?;
            let native=match retained {
                Some((native,)) => { ensure!(native==target.native,"advance target native identity changed"); native }
                None => target.native.clone(),
            };
            if let Some(native)=&native {
                let foreign:bool=sql::query_scalar("SELECT EXISTS(SELECT 1 FROM session_agents WHERE session_id=$1 AND agent_no<>$2 AND agent_session_id=$3 UNION ALL SELECT 1 FROM session_native_conversations WHERE session_id=$1 AND agent_no<>$2 AND native_conversation_id=$3)")
                    .bind(key.session_id()).bind(number).bind(native).fetch_one(&mut **tx).await?;
                ensure!(!foreign,"native conversation belongs to another agent");
                let fence:Option<Value>=sql::query_scalar("SELECT value FROM settings WHERE key=$1")
                    .bind(format!("session_cleared_native:{}",key.session_id())).fetch_optional(&mut **tx).await?;
                if let Some(fence)=fence {
                    let ids:Vec<String>=serde_json::from_value(fence)?;
                    ensure!(!ids.contains(native),"native conversation was cleared");
                }
            }
            let retired=sql::query("UPDATE session_agents SET state='retired',retired_at_ms=$3,exit_evidence=$4 WHERE session_id=$1 AND agent_no=$2 AND state='active' AND provider=$5 AND provider_account_id=$6")
                .bind(key.session_id()).bind(i32::try_from(key.agent_no())?).bind(stamp).bind(&receipt).bind(&from.provider).bind(&from.provider_account_id).execute(&mut **tx).await?;
            ensure!(retired.rows_affected()==1, "advance source changed");
            let inserted=sql::query("INSERT INTO session_agents(session_id,agent_no,state,provider,provider_account_id,provider_version,provider_generation_digest,provider_auth_generation,provider_behavior,config_preferences,execution_binding,agent_session_id,created_at_ms) VALUES ($1,$2,'active',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(session_id,agent_no) DO UPDATE SET state='active',retired_at_ms=NULL,exit_evidence=NULL,provider_version=excluded.provider_version,provider_generation_digest=excluded.provider_generation_digest,provider_auth_generation=excluded.provider_auth_generation,provider_behavior=excluded.provider_behavior,config_preferences=excluded.config_preferences,execution_binding=excluded.execution_binding,agent_session_id=excluded.agent_session_id WHERE session_agents.state='retired' AND session_agents.uninstalled_at_ms IS NULL AND session_agents.provider=excluded.provider AND session_agents.provider_account_id=excluded.provider_account_id")
                .bind(key.session_id()).bind(i32::try_from(to.agent_no)?).bind(&to.provider).bind(&to.provider_account_id).bind(&target.version).bind(&target.digest).bind(target.auth_generation).bind(&target.behavior).bind(&target.preferences).bind(&target.binding).bind(&native).bind(stamp).execute(&mut **tx).await?;
            ensure!(inserted.rows_affected()==1,"advance target changed");
            sql::query("UPDATE sessions SET provider=$2,provider_account_id=$3,provider_version=$4,provider_generation_digest=$5,provider_auth_generation=$6,provider_behavior=$7,config_preferences=$8,execution_binding=$9,agent_session_id=$10 WHERE id=$1")
                .bind(key.session_id()).bind(&to.provider).bind(&to.provider_account_id).bind(&target.version).bind(&target.digest).bind(target.auth_generation).bind(&target.behavior).bind(&target.preferences).bind(&target.binding).bind(&native).execute(&mut **tx).await?;
            sql::query("INSERT INTO session_agent_segments(session_id,start_seq,agent_no) VALUES ($1,$2,$3)").bind(key.session_id()).bind(seq).bind(i32::try_from(to.agent_no)?).execute(&mut **tx).await?;
            let payload=serde_json::json!({"kind":"update","update":{"sessionUpdate":crate::context_rollover::AGENT_SWITCH_UPDATE,"at":stamp,"before":seq,"fromAgent":from.agent_no,"toAgent":to.agent_no,"provider":to.provider,"providerAccountId":to.provider_account_id,"resumesNative":native.is_some()}});
            sql::query(concat!("INSERT INTO events(session_id,seq,", $event_stamp, ",payload) VALUES ($1,$2,", $event_time,", $4)")).bind(key.session_id()).bind(seq).bind(stamp).bind(payload).execute(&mut **tx).await?;
            sql::query("UPDATE session_agent_advances SET phase='committed',updated_at_ms=$3 WHERE session_id=$1 AND operation_id=$2").bind(key.session_id()).bind(op).bind(stamp).execute(&mut **tx).await?;
            Ok(())
        }
    }
}
journal!(
    plan_pg,
    phase_pg,
    commit_pg,
    sqlx::Postgres,
    "ts",
    "to_timestamp($3::double precision/1000)"
);
journal!(
    plan_sqlite,
    phase_sqlite,
    commit_sqlite,
    sqlx::Sqlite,
    "ts_ms",
    "$3"
);

macro_rules! write {
    ($name:ident, $pg:ident, $sqlite:ident, $($arg:ident: $ty:ty),*) => {
        impl Store {
            pub(in crate::store) async fn $name(&self, $($arg:$ty),*) -> Result<()> {
                match &self.backend {
                    StorageBackend::Postgres(db) => {
                        let mut tx=sql::begin(&db.pool).await?;
                        $pg(&mut tx,$($arg),*).await?;
                        sql::commit(tx).await?;
                    }
                    StorageBackend::Sqlite(db) => {
                        let mut tx=sql::immediate(&db.pool,"session_agents::advance").await?;
                        $sqlite(&mut tx,$($arg),*).await?;
                        sql::commit(tx).await?;
                    }
                }
                Ok(())
            }
        }
    }
}
write!(plan_agent_advance,plan_pg,plan_sqlite,key:&SessionAgentKey,op:&str,from:&AgentRef,to:&AgentRef);
write!(phase_agent_advance,phase_pg,phase_sqlite,key:&SessionAgentKey,op:&str,from:&str,to:&str,receipt:Option<&ExitProof>);
write!(commit_agent_advance,commit_pg,commit_sqlite,key:&SessionAgentKey,op:&str,target:&Target);
