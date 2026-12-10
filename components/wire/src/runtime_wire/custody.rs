//! Inactive runtime-custody compatibility vocabulary. Parsing these values is
//! not capability advertisement or authorization. The coupled authority gate
//! must enable a new epoch before any of these frames can be emitted.
use super::Frame;
use serde::{Deserialize, Serialize};

pub const CUSTODY_RUNTIME_PROTOCOL_VERSION: u16 = 13;

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StreamScope {
    pub agent_no: u32,
    pub service: String,
    pub machine: String,
    pub session: String,
    pub worker_epoch: String,
    pub launch: String,
}

impl StreamScope {
    pub fn valid(&self) -> bool {
        self.agent_no > 0
            && [
                &self.service,
                &self.machine,
                &self.session,
                &self.worker_epoch,
                &self.launch,
            ]
            .iter()
            .all(|s| !s.is_empty() && s.len() <= 512 && !s.contains('\0'))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Frontiers {
    pub published: u64,
    pub custody: u64,
    pub consumed: u64,
}
impl Frontiers {
    pub fn valid(self) -> bool {
        self.consumed <= self.custody && self.custody <= self.published
    }
    pub fn can_retire(self, publishers: usize) -> bool {
        self.valid() && self.consumed == self.published && publishers == 0
    }
}

/// No implicit negotiation from a build string or protocol range. In this
/// compatibility release no caller advertises an enabled custody mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivationMode {
    Disabled,
    Prepared,
    Enabled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreditGrant {
    pub scope: StreamScope,
    pub lease: u64,
    pub generation: u64,
    pub version: u64,
    pub after_position: u64,
    pub after_consumed: u64,
    pub items: u32,
    pub bytes: u64,
}

/// Causal authority for a broker observation. F orders ingress, while B/S
/// order live field projection. The later reducer verifies field coverage
/// and authority lineage; this vocabulary cannot itself authorize projection.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ObservationStamp {
    pub authority: String,
    pub broker_generation: u64,
    pub worker_sequence: u64,
    pub covered_fields: u16,
    pub terminal: bool,
}

/// F is the broker's ordered Session position, not the reliable event seq.
/// This wrapper is only for state-affecting frames, never transport control.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OrderedFrame {
    pub scope: StreamScope,
    pub position: u64,
    pub observation: Option<ObservationStamp>,
    pub frame: Box<super::Frame>,
}

impl OrderedFrame {
    pub fn valid(&self) -> bool {
        if !self.scope.valid() || self.position == 0 {
            return false;
        }
        if self.observation.as_ref().is_some_and(|o| {
            o.authority.is_empty()
                || o.authority.len() > 512
                || o.authority.contains('\0')
                || o.broker_generation == 0
        }) {
            return false;
        }
        match self.frame.as_ref() {
            Frame::WorkerEvent {
                agent_no,
                session_id,
                worker_epoch,
                runtime_seq,
                ..
            } => {
                agent_no.unwrap_or(1) == self.scope.agent_no
                    && session_id == &self.scope.session
                    && worker_epoch == &self.scope.worker_epoch
                    && *runtime_seq != 0
            }
            Frame::Snapshot { worker } => {
                worker.agent_no.unwrap_or(1) == self.scope.agent_no
                    && worker.session_id == self.scope.session
                    && worker.worker_epoch == self.scope.worker_epoch
            }
            Frame::CommandAck { session_id, .. } => session_id == &self.scope.session,
            Frame::CrashedWorkerDrained {
                agent_no,
                session_id,
                worker_epoch,
            } => {
                agent_no.unwrap_or(1) == self.scope.agent_no
                    && session_id == &self.scope.session
                    && worker_epoch == &self.scope.worker_epoch
            }
            _ => false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum CustodyMessage {
    Capability {
        generation: u64,
        mode: ActivationMode,
    },
    Grant(CreditGrant),
    Ordered(OrderedFrame),
    CustodyAck {
        scope: StreamScope,
        through: u64,
    },
    /// Durable receipt confirmation, needed before digest evidence can be
    /// reclaimed. No confirmation may be inferred from a socket write.
    ReceiptConfirmed {
        scope: StreamScope,
        custody_through: u64,
        consumed_through: u64,
    },
    Consumed {
        scope: StreamScope,
        through: u64,
        position: u64,
    },
    Activation {
        generation: u64,
        mode: ActivationMode,
    },
    /// A lossy observation never occupies an ordered reliable position.
    Observation {
        scope: StreamScope,
        dropped: u64,
        update: serde_json::Value,
    },
    InventoryPage {
        generation: u64,
        entries: Vec<OrderedFrame>,
        complete: bool,
    },
}

impl CustodyMessage {
    pub fn valid(&self) -> bool {
        match self {
            Self::Capability { generation, .. } | Self::Activation { generation, .. } => {
                *generation > 0
            }
            Self::Grant(g) => {
                g.scope.valid()
                    && g.lease > 0
                    && g.generation > 0
                    && g.version > 0
                    && g.items > 0
                    && g.bytes > 0
            }
            Self::Ordered(f) => f.valid(),
            Self::CustodyAck { scope, through } => scope.valid() && *through > 0,
            Self::Consumed {
                scope, position, ..
            } => scope.valid() && *position > 0,
            Self::ReceiptConfirmed {
                scope,
                custody_through,
                consumed_through,
            } => scope.valid() && consumed_through <= custody_through,
            Self::Observation { scope, .. } => scope.valid(),
            Self::InventoryPage {
                generation,
                entries,
                ..
            } => *generation > 0 && entries.len() <= 128 && entries.iter().all(OrderedFrame::valid),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn custody_wire_round_trip_and_scope_refusal() {
        use super::super::{Frame, decode_runtime_frame};
        let scope = StreamScope {
            agent_no: 1,
            service: "s".into(),
            machine: "m".into(),
            session: "a".into(),
            worker_epoch: "e".into(),
            launch: "l".into(),
        };
        let valid = Frame::Custody {
            message: Box::new(CustodyMessage::Ordered(OrderedFrame {
                scope: scope.clone(),
                position: 1,
                observation: None,
                frame: Box::new(Frame::CommandAck {
                    session_id: "a".into(),
                    command_id: "cmd".into(),
                    accepted: true,
                    reason: None,
                    busy: None,
                }),
            })),
        };
        assert_eq!(
            decode_runtime_frame(&serde_json::to_vec(&valid).unwrap()).unwrap(),
            valid
        );
        let invalid = Frame::Custody {
            message: Box::new(CustodyMessage::Ordered(OrderedFrame {
                scope,
                position: 1,
                observation: None,
                frame: Box::new(Frame::Heartbeat),
            })),
        };
        assert!(decode_runtime_frame(&serde_json::to_vec(&invalid).unwrap()).is_err());
    }
    #[test]
    fn custody_payload_release_is_not_retirement() {
        let f = Frontiers {
            published: 9,
            custody: 9,
            consumed: 8,
        };
        assert!(f.valid());
        assert!(!f.can_retire(0));
        assert!(!Frontiers { consumed: 9, ..f }.can_retire(1));
        assert!(Frontiers { consumed: 9, ..f }.can_retire(0));
    }
    #[test]
    fn compatibility_binary_does_not_advertise_inactive_custody() {
        const {
            assert!(super::super::PROTOCOL_VERSION < CUSTODY_RUNTIME_PROTOCOL_VERSION);
        }
    }
}
