use std::sync::Arc;

use crate::server::state::AppState;

pub(super) async fn run(state: Arc<AppState>) {
    let mut shutdown = state.shutdown.clone();
    let _ = shutdown.wait_for(|stopping| *stopping).await;
}
