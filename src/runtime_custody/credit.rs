//! Inactive broker-side grant accounting. Credits are transport capacity,
//! never a receipt or authority to erase the durable replay suffix.
use crate::runtime_wire::{
    Frame,
    custody::{CreditGrant, CustodyMessage, OrderedFrame},
};
use anyhow::{Result, ensure};
use std::collections::VecDeque;

pub struct CreditWindow {
    grant: CreditGrant,
    next: u64,
    items: u32,
    bytes: u64,
    in_flight: VecDeque<(u64, u64)>,
}
impl CreditWindow {
    /// Construct only from an authenticated, already reserved lease grant.
    pub fn new(grant: CreditGrant) -> Result<Self> {
        ensure!(
            grant.scope.valid()
                && grant.lease > 0
                && grant.generation > 0
                && grant.version > 0
                && grant.items > 0
                && grant.bytes > 0,
            "invalid custody grant"
        );
        let next = grant
            .after_position
            .checked_add(1)
            .ok_or_else(|| anyhow::anyhow!("custody position exhausted"))?;
        Ok(Self {
            next,
            items: grant.items,
            bytes: grant.bytes,
            grant,
            in_flight: VecDeque::new(),
        })
    }
    /// Reject a stale grant. A replacement must start at a verified durable
    /// cursor and cannot silently re-label an in-flight connection.
    pub fn replace(
        &mut self,
        grant: CreditGrant,
        durable_position: u64,
        durable_consumed: u64,
    ) -> Result<()> {
        ensure!(
            grant.scope == self.grant.scope
                && grant.lease == self.grant.lease
                && grant.generation == self.grant.generation
                && grant.version > self.grant.version,
            "stale custody grant"
        );
        ensure!(
            grant.after_position == durable_position
                && grant.after_consumed == durable_consumed
                && durable_position >= self.grant.after_position
                && durable_position <= self.next.saturating_sub(1)
                && durable_consumed >= self.grant.after_consumed,
            "custody grant overtakes unresolved frame"
        );
        // Validate before altering the previous grant or outstanding charges.
        Self::new(grant.clone())?;
        while self
            .in_flight
            .front()
            .is_some_and(|(position, _)| *position <= durable_position)
        {
            self.in_flight.pop_front();
        }
        let retained_bytes: u64 = self.in_flight.iter().map(|(_, bytes)| *bytes).sum();
        let retained_items = u32::try_from(self.in_flight.len()).expect("bounded by granted items");
        self.bytes = grant.bytes.saturating_sub(retained_bytes);
        self.items = grant.items.saturating_sub(retained_items);
        self.grant = grant;
        Ok(())
    }
    /// Charge exact encoded bytes before send. Refusal leaves every cursor
    /// unchanged, so the broker retains the record and serves other streams.
    pub fn charge(&mut self, frame: &OrderedFrame) -> Result<Option<Vec<u8>>> {
        ensure!(
            frame.valid() && frame.scope == self.grant.scope && frame.position == self.next,
            "custody grant scope or order mismatch"
        );
        if self.items == 0 {
            return Ok(None);
        }
        let encoded = serde_json::to_vec(&Frame::Custody {
            message: Box::new(CustodyMessage::Ordered(frame.clone())),
        })?;
        let encoded_bytes = u64::try_from(encoded.len())?;
        ensure!(
            encoded_bytes > 0 && encoded_bytes <= crate::runtime_wire::MAX_FRAME_BYTES as u64,
            "invalid custody frame size"
        );
        if self.items == 0 || encoded_bytes > self.bytes {
            return Ok(None);
        }
        let next = self
            .next
            .checked_add(1)
            .ok_or_else(|| anyhow::anyhow!("custody position exhausted"))?;
        self.items -= 1;
        self.bytes -= encoded_bytes;
        self.in_flight.push_back((frame.position, encoded_bytes));
        self.next = next;
        Ok(Some(encoded))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime_wire::{Frame, custody::StreamScope};
    fn grant(id: &str) -> CreditGrant {
        CreditGrant {
            scope: StreamScope {
                agent_no: 1,
                service: "s".into(),
                machine: "m".into(),
                session: id.into(),
                worker_epoch: "e".into(),
                launch: "l".into(),
            },
            lease: 1,
            generation: 1,
            version: 1,
            after_position: 0,
            after_consumed: 0,
            items: 1,
            bytes: 1024,
        }
    }
    fn frame(g: &CreditGrant, position: u64) -> OrderedFrame {
        OrderedFrame {
            scope: g.scope.clone(),
            position,
            observation: None,
            frame: Box::new(Frame::CommandAck {
                session_id: g.scope.session.clone(),
                command_id: "cmd".into(),
                accepted: true,
                reason: None,
                busy: None,
            }),
        }
    }
    #[test]
    fn custody_credit_refusal_does_not_spend_other_lane_or_advance_position() {
        let a = grant("a");
        let b = grant("b");
        let mut aw = CreditWindow::new(a.clone()).unwrap();
        let mut bw = CreditWindow::new(b.clone()).unwrap();
        assert!(aw.charge(&frame(&a, 1)).unwrap().is_some());
        assert!(!aw.charge(&frame(&a, 2)).unwrap().is_some());
        assert!(bw.charge(&frame(&b, 1)).unwrap().is_some());
        assert!(aw.replace(a.clone(), 1, 0).is_err());
        let next = CreditGrant {
            version: 2,
            after_position: 1,
            ..a.clone()
        };
        assert!(aw.replace(next.clone(), 0, 0).is_err());
        aw.replace(next, 1, 0).unwrap();
        assert!(aw.charge(&frame(&a, 2)).unwrap().is_some());
    }
    #[test]
    fn custody_credit_partial_replenishment_keeps_outstanding_charges_and_next() {
        let g = CreditGrant {
            items: 3,
            bytes: 4096,
            ..grant("a")
        };
        let mut window = CreditWindow::new(g.clone()).unwrap();
        let mut sizes = Vec::new();
        for position in 1..=3 {
            sizes.push(window.charge(&frame(&g, position)).unwrap().unwrap().len() as u64);
        }
        let next = CreditGrant {
            version: 2,
            after_position: 1,
            after_consumed: 1,
            bytes: sizes[1] + sizes[2],
            ..g.clone()
        };
        window.replace(next.clone(), 1, 1).unwrap();
        assert_eq!(window.next, 4);
        assert_eq!(window.items, 1);
        assert_eq!(window.bytes, 0);
        assert!(window.charge(&frame(&g, 4)).unwrap().is_none());
        assert!(
            window
                .replace(
                    CreditGrant {
                        version: 3,
                        after_position: 0,
                        ..next.clone()
                    },
                    0,
                    1
                )
                .is_err()
        );
        assert!(
            window
                .replace(
                    CreditGrant {
                        version: 3,
                        after_position: 4,
                        ..next.clone()
                    },
                    4,
                    1
                )
                .is_err()
        );
        assert_eq!(window.in_flight.len(), 2);
        let next = CreditGrant {
            version: 3,
            after_position: 2,
            after_consumed: 2,
            bytes: 4096,
            ..g.clone()
        };
        window.replace(next, 2, 2).unwrap();
        assert_eq!(window.next, 4);
        assert_eq!(window.bytes, 4096 - sizes[2]);
        assert_eq!(window.items, 2);
        assert!(window.charge(&frame(&g, 4)).unwrap().is_some());
    }
}
