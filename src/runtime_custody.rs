//! Inactive phase-5a compatibility substrate. There is deliberately no
//! production spool opener or writer activation in this release. The coupled
//! event-consumption authority must provide authenticated launch receipts,
//! aggregate quota reservations and ordered control-frame journaling first.
pub mod credit;
pub mod journal;
pub mod producer;
pub mod spool;
