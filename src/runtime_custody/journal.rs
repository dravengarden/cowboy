//! Inactive broker Session-order journal. F is independent of per-worker
//! reliable sequence: snapshots, command receipts and different agent/epoch
//! streams share one ordered history. This is only a storage primitive; the
//! coupled authority must bind original source receipts to F before ACKing.
use super::spool::{Budget, Role, Spool};
use crate::runtime_wire::{
    Frame,
    custody::{CustodyMessage, OrderedFrame, StreamScope},
    decode_runtime_frame,
};
use anyhow::{Result, ensure};
use serde::Serialize;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct JournalScope {
    pub service: String,
    pub machine: String,
    pub session: String,
}

impl JournalScope {
    fn valid(&self) -> bool {
        [&self.service, &self.machine, &self.session]
            .iter()
            .all(|s| !s.is_empty() && s.len() <= 512 && !s.contains('\0'))
    }

    fn contains(&self, scope: &StreamScope) -> bool {
        scope.valid()
            && self.service == scope.service
            && self.machine == scope.machine
            && self.session == scope.session
    }
}

pub struct OrderedJournal {
    scope: JournalScope,
    spool: Spool,
}

/// These are Session F coordinates, not worker P/C/D coordinates.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Positions {
    pub retained: u64,
    pub completed: u64,
}

impl OrderedJournal {
    pub fn open(
        directory: &Path,
        scope: JournalScope,
        budget: Budget,
        create: bool,
    ) -> Result<Self> {
        ensure!(scope.valid(), "invalid Session journal scope");
        let spool = Spool::open_scoped(
            directory,
            &serde_json::to_string(&scope)?,
            Role::Machine,
            budget,
            create,
        )?;
        Ok(Self { scope, spool })
    }

    pub fn positions(&self) -> Result<Positions> {
        let f = self.spool.frontiers()?;
        Ok(Positions {
            retained: f.published,
            completed: f.consumed,
        })
    }

    /// The caller must resolve the original authenticated launch and exact
    /// source-operation identity to the position, including after restart.
    /// Appending the same F is idempotent only for the identical payload.
    pub fn append(&mut self, frame: &OrderedFrame, admitted: &StreamScope) -> Result<Positions> {
        ensure!(
            &frame.scope == admitted && self.scope.contains(admitted) && frame.valid(),
            "unadmitted Session journal frame"
        );
        let bytes = serde_json::to_vec(&Frame::Custody {
            message: Box::new(CustodyMessage::Ordered(frame.clone())),
        })?;
        self.spool.append(frame.position, &bytes)?;
        self.positions()
    }

    /// Read exactly the next unresolved record, not an unbounded suffix.
    /// Recovery must authenticate its original scope again before sending.
    pub fn next(&self, after: u64) -> Result<Option<OrderedFrame>> {
        let p = self.positions()?;
        ensure!(
            after >= p.completed && after <= p.retained,
            "Session journal cursor outside retained suffix"
        );
        let Some((position, bytes)) = self.spool.next_payload(after)? else {
            ensure!(after == p.retained, "missing Session journal record");
            return Ok(None);
        };
        let Frame::Custody { message } = decode_runtime_frame(&bytes)? else {
            anyhow::bail!("invalid Session journal record");
        };
        let CustodyMessage::Ordered(frame) = *message else {
            anyhow::bail!("invalid Session journal record kind");
        };
        ensure!(
            after.checked_add(1) == Some(position)
                && frame.position == position
                && self.scope.contains(&frame.scope),
            "Session journal record scope or position mismatch"
        );
        Ok(Some(frame))
    }

    /// Called only with the exact durable Controller F receipt. Do not use
    /// receipt of a worker C acknowledgement or an ordinary legacy ACK here.
    /// No gap can be settled by a later position.
    pub fn complete(&mut self, position: u64) -> Result<Positions> {
        let p = self.positions()?;
        ensure!(
            position == p.completed || p.completed.checked_add(1) == Some(position),
            "Session journal completion gap"
        );
        self.spool.record_consumption(position)?;
        self.positions()
    }

    /// Reclaim digest evidence only after the original completion is itself
    /// durably confirmed by the owning peer.
    pub fn confirm(&mut self, through: u64) -> Result<()> {
        self.spool.confirm_consumption_receipt(through)
    }
}

#[cfg(test)]
mod tests;
