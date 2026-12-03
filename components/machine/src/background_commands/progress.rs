use std::sync::Arc;
use std::time::Duration;

use tokio::{sync::mpsc, time::Instant};

use super::{MachineEvent, Manager, Response, refused};

impl Manager {
    pub(super) fn watch_progress(
        self: &Arc<Self>,
        command_id: String,
        session_id: String,
        events: mpsc::UnboundedSender<MachineEvent>,
    ) -> Response {
        let mut live = self.live.lock();
        let Some(job) = live
            .jobs
            .get_mut(&command_id)
            .filter(|job| job.session_id == session_id)
        else {
            return refused(
                "not_found",
                "running background command not found in session",
            );
        };
        let registered = job
            .progress_until
            .replace(Instant::now() + Duration::from_secs(20));
        if registered.is_none() {
            let manager = Arc::clone(self);
            tokio::spawn(async move {
                manager.progress_loop(command_id, session_id, events).await;
            });
        }
        Response::WatchingProgress
    }

    async fn progress_loop(
        &self,
        command_id: String,
        session_id: String,
        events: mpsc::UnboundedSender<MachineEvent>,
    ) {
        let Ok(path) = self.store.output_path(&command_id) else {
            return;
        };
        let mut previous = None;
        loop {
            {
                let mut live = self.live.lock();
                let Some(job) = live.jobs.get_mut(&command_id) else {
                    return;
                };
                if events.is_closed()
                    || job
                        .progress_until
                        .is_none_or(|deadline| deadline <= Instant::now())
                {
                    job.progress_until = None;
                    return;
                }
            }
            let length = tokio::fs::metadata(&path).await.ok().map(|meta| meta.len());
            if length != previous {
                let _ = events.send(MachineEvent::BackgroundCommandProgress {
                    command_id: command_id.clone(),
                    session_id: session_id.clone(),
                    total_bytes: length.unwrap_or_default(),
                    output_evicted: length.is_none() || length < previous,
                });
                previous = length;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
}
