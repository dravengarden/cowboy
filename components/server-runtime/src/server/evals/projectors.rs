//! Reserved for the Controller projectors.

use std::sync::Arc;

use tokio::sync::mpsc;

use crate::server::state::AppState;
use crate::store::eval_facts::EvalSessionKey;

pub(super) async fn run(state: Arc<AppState>, dirty: Option<mpsc::Receiver<EvalSessionKey>>) {
    let mut shutdown = state.shutdown.clone();
    let Some(mut dirty) = dirty else {
        return;
    };
    tokio::select! {
        _ = shutdown.wait_for(|stopping| *stopping) => {}
        () = async { while dirty.recv().await.is_some() {} } => {}
    }
}
