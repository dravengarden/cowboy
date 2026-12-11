use super::ObservabilityHealth;
use std::sync::atomic::Ordering;

#[derive(Clone, Copy)]
pub(super) enum SinkPhase {
    Write,
    Maintenance,
}

pub(super) fn record_write_failure(
    written: Result<anyhow::Result<()>, tokio::task::JoinError>,
    health: &ObservabilityHealth,
    local_performance: bool,
) {
    record_sink_failure(written, health, local_performance, SinkPhase::Write);
}

pub(super) fn record_sink_failure(
    outcome: Result<anyhow::Result<()>, tokio::task::JoinError>,
    health: &ObservabilityHealth,
    local_performance: bool,
    phase: SinkPhase,
) {
    let error_kind = match outcome {
        Ok(Ok(())) => return,
        Ok(Err(error)) => crate::logs::storage::write_error_kind(&error),
        Err(error) if error.is_panic() => "writer_panicked".into(),
        Err(_) => "writer_cancelled".into(),
    };
    let (code, phase, counter) = match (phase, local_performance) {
        (SinkPhase::Write, true) => (
            signal_codes::SignalCode::CowboyLogsWriteFailed,
            "write",
            &health.frontend_performance_errors,
        ),
        (SinkPhase::Write, false) => (
            signal_codes::SignalCode::CowboyLogsWriteFailed,
            "write",
            &health.controller_errors,
        ),
        (SinkPhase::Maintenance, true) => (
            signal_codes::SignalCode::CowboyLogsMaintenanceFailed,
            "maintenance",
            &health.frontend_performance_maintenance_failures,
        ),
        (SinkPhase::Maintenance, false) => (
            signal_codes::SignalCode::CowboyLogsMaintenanceFailed,
            "maintenance",
            &health.controller_maintenance_failures,
        ),
    };
    counter.fetch_add(1, Ordering::Relaxed);
    health.failed_file_batches.fetch_add(1, Ordering::Relaxed);
    let last = if local_performance {
        &health.frontend_performance_last_error
    } else {
        &health.controller_last_error
    };
    *last.lock() = Some((code.as_str(), error_kind.clone()));
    tracing::warn!(
        event_name = code.as_str(),
        reason = %error_kind,
        error_kind = %error_kind,
        frontend_performance = local_performance,
        phase,
        "local telemetry sink failed"
    );
}
