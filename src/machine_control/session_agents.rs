//! Internal correlated protocol-73 requests. Operation IDs are stable across
//! retries; the request ID names only one transport attempt.
use super::{ConnectionToken, MachineCommand, MachineControl, Reply, ReplyKind, RequestBinding};
use crate::machine_protocol::session_agents::{AgentRef, Outcome};

pub enum AgentRequest {
    Advance {
        session_id: String,
        operation_id: String,
        from: AgentRef,
        to: AgentRef,
    },
    Abort {
        session_id: String,
        operation_id: String,
    },
    Query {
        session_id: String,
    },
}

impl MachineControl {
    pub async fn session_agent_request(
        &self,
        machine: &str,
        request: AgentRequest,
    ) -> Result<Outcome, String> {
        let connection = self.operation_connection(machine)?;
        let request_id = self.request_id("session-agent")?;
        let command = match request {
            AgentRequest::Advance {
                session_id,
                operation_id,
                from,
                to,
            } => MachineCommand::AdvanceSessionAgent {
                request_id: request_id.clone(),
                session_id,
                operation_id,
                from,
                to,
            },
            AgentRequest::Abort {
                session_id,
                operation_id,
            } => MachineCommand::AbortSessionAgentAdvance {
                request_id: request_id.clone(),
                session_id,
                operation_id,
            },
            AgentRequest::Query { session_id } => MachineCommand::QuerySessionAgent {
                request_id: request_id.clone(),
                session_id,
            },
        };
        let value = self
            .session_agent_reply(machine, &connection, &request_id, command)
            .await?;
        serde_json::from_value(value).map_err(|error| error.to_string())
    }

    pub async fn attest_existing_colocated(
        &self,
        machine: &str,
        pending: crate::execution_environment::ColocatedPendingV1,
        expected_cwd: String,
        allow_in_place: bool,
    ) -> Result<crate::execution_environment::ColocatedBindingV1, String> {
        let connection = self.operation_connection(machine)?;
        let request_id = self.request_id("session-agent-attest")?;
        let command = MachineCommand::AttestExistingColocated {
            request_id: request_id.clone(),
            pending,
            expected_cwd,
            allow_in_place,
        };
        let value = self
            .session_agent_reply(machine, &connection, &request_id, command)
            .await?;
        serde_json::from_value(value).map_err(|error| error.to_string())
    }

    async fn session_agent_reply(
        &self,
        machine: &str,
        connection: &ConnectionToken,
        request_id: &str,
        command: MachineCommand,
    ) -> Result<serde_json::Value, String> {
        let (receiver, _pending) = self.begin_request(
            machine,
            request_id,
            command,
            ReplyKind::Adapter,
            Some(RequestBinding::Connection(connection)),
        )?;
        let reply = tokio::time::timeout(std::time::Duration::from_secs(30), receiver)
            .await
            .map_err(|_| "Machine session agent reply timed out".to_owned())?
            .map_err(|_| "Machine session agent reply disconnected".to_owned())?;
        if !self.is_current(connection) {
            return Err("Machine session agent connection changed".into());
        }
        match reply {
            Reply::Adapter(result) => result.map_err(String::from),
            _ => Err("Machine session agent reply kind mismatch".into()),
        }
    }
}
