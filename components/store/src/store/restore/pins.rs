//! Compact durable work-set projection. These predicates share the same
//! terminal/recovery conditions as the domain recovery scans, without decoding
//! whole Call, workflow, member or watch records at Controller admission.
use super::{StorageBackend, Store, sql};
use anyhow::Result;
use std::collections::HashSet;
use std::fmt::Write as _;

const RECOVERY_PINS: &str = "
SELECT session_id FROM scheduled_wakeups
UNION SELECT session_id FROM automation_runs WHERE session_id IS NOT NULL AND state IN ('preflight_running', 'session_starting', 'running', 'awaiting_input', 'stopping', 'settling')
UNION SELECT parent_session_id FROM managed_agent_calls WHERE state NOT IN ('completed','failed','cancelled')
UNION SELECT child_session_id FROM managed_agent_calls WHERE state NOT IN ('completed','failed','cancelled')
UNION SELECT sender FROM peer_watches
UNION SELECT target FROM peer_watches
UNION SELECT session_id FROM background_commands WHERE state IN ('starting','running','stopping') OR cleanup_state <> 'confirmed'
UNION SELECT parent_session_id FROM workflows WHERE state IN ('starting','running','cancelling') OR cleanup_state <> 'confirmed'
UNION SELECT parent_session_id FROM workflow_agents WHERE cleanup_state <> 'confirmed' OR state NOT IN ('killed','failed')
UNION SELECT session_id FROM workflow_agents WHERE cleanup_state <> 'confirmed' OR state NOT IN ('killed','failed')
UNION SELECT coordinator_session_id FROM swarms WHERE state <> 'closed'
UNION SELECT session_id FROM swarm_members WHERE NOT (state IN ('killed','failed') AND cleanup_state = 'confirmed')
UNION SELECT parent_session_id FROM subagent_sessions WHERE state IN ('starting','running','idle','stopping') OR cleanup_state <> 'confirmed'
UNION SELECT child_session_id FROM subagent_sessions WHERE state IN ('starting','running','idle','stopping') OR cleanup_state <> 'confirmed'
";

const NOTICE_TABLES: [&str; 5] = [
    "managed_call_notices",
    "workflow_notices",
    "swarm_notices",
    "subagent_notices",
    "background_command_notices",
];

impl Store {
    /// Every durable operation that may need history before a new user touch.
    pub async fn load_restore_recovery_pins(&self) -> Result<HashSet<String>> {
        let mut query = RECOVERY_PINS.to_owned();
        for table in NOTICE_TABLES {
            write!(
                query,
                " UNION SELECT parent_session_id FROM {table} WHERE state IN ('enqueued','accepted','pending_sync') OR (state = 'unknown' AND ((reason IN ('worker_stopped','turn_unconfirmed') AND echo_seq IS NOT NULL) OR reason = 'dispatch_unconfirmed'))"
            )?;
        }
        let ids: Vec<String> = match &self.backend {
            StorageBackend::Postgres(db) => sql::query_scalar(&query).fetch_all(&db.pool).await?,
            StorageBackend::Sqlite(db) => sql::query_scalar(&query).fetch_all(&db.pool).await?,
        };
        Ok(ids.into_iter().collect())
    }
}
