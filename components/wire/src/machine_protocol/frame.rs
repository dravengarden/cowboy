use serde::{Deserialize, Serialize};

use super::{DesiredComponent, MachineCommand, MachineEvent, MachineHello};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MachineFrame {
    Challenge {
        challenge_id: String,
        nonce: String,
        expires_at_ms: i64,
        #[serde(default = "default_machine_proof_version")]
        proof_version: u16,
    },
    Hello {
        hello: MachineHello,
    },
    Welcome {
        protocol: u16,
        controller_epoch: u64,
        heartbeat_interval_ms: u64,
        #[serde(default)]
        desired_components: Vec<DesiredComponent>,
    },
    Reject {
        reason: String,
    },
    Command {
        command: MachineCommand,
    },
    Event {
        event: MachineEvent,
    },
    Runtime {
        frame: crate::runtime_wire::Frame,
    },
    Heartbeat {
        sent_at_ms: i64,
    },
}

const fn default_machine_proof_version() -> u16 {
    1
}

#[must_use]
pub fn negotiate(local_min: u16, local_max: u16, peer_min: u16, peer_max: u16) -> Option<u16> {
    let low = local_min.max(peer_min);
    let high = local_max.min(peer_max);
    (low <= high).then_some(high)
}
