//! Bounded reads of the Controller's durable projector sources.

use crate::store::{Store, observed_sql as sql};

use super::super::{EvalLedger, read_ledger};

macro_rules! read_source {
    ($store:expr, |$pool:ident, $postgres:ident| $body:expr) => {
        match &$store.backend {
            $crate::store::StorageBackend::Postgres(backend) => {
                let $pool = &backend.pool;
                let $postgres = true;
                $body
            }
            $crate::store::StorageBackend::Sqlite(backend) => {
                let $pool = &backend.pool;
                let $postgres = false;
                $body
            }
        }
    };
}

mod context;
mod events;
mod operations;
pub(crate) mod pre_delete;
pub(super) mod prices;
mod requests;

pub use context::component_versions;
pub use events::{EventProgress, mark_session_dirty};
pub use operations::{EvalExperimentTransition, EvalIncident, EvalManagedCall};
pub use requests::{EvalCacheObservation, EvalGatewayRequest, EvalProducer, EvalTimeKey};

fn millis(column: &str, postgres: bool) -> String {
    if postgres {
        format!("round(extract(epoch FROM {column}) * 1000)::bigint")
    } else {
        format!("{column}_ms")
    }
}
