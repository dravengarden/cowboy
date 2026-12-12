use super::*;

pub(super) fn diagnostics_route(
    name: &str,
) -> Option<(&'static str, &'static str, MethodRouter<Arc<AppState>>)> {
    Some(match name {
        "diagnostics.metrics" => ("GET", "/api/metrics", get(web::api_metrics)),
        "diagnostics.logs" => ("GET", "/api/logs", get(web::api_diagnostic_logs)),
        "diagnostics.log" => ("GET", "/api/logs/{id}", get(web::api_diagnostic_log_detail)),
        "diagnostics.incidents" => (
            "GET",
            "/api/observability/incidents",
            get(web::api_observability_incidents),
        ),
        "diagnostics.upgrade_overview" => (
            "GET",
            "/api/upgrades/overview",
            get(web::api_upgrade_overview),
        ),
        "evals.exemplars" => (
            "GET",
            "/api/evals/exemplars",
            get(web::evals::exemplars::api_evals_exemplars),
        ),
        "evals.compare" => (
            "GET",
            "/api/evals/compare",
            get(web::evals::compare::api_evals_compare),
        ),
        "evals.drilldown" => (
            "GET",
            "/api/evals/drilldown",
            get(web::evals::drilldown::api_evals_drilldown),
        ),
        "evals.metric" => (
            "GET",
            "/api/evals/metric",
            get(web::evals::metric::api_evals_metric),
        ),
        "evals.overview" => (
            "GET",
            "/api/evals/overview",
            get(web::evals::overview::api_evals_overview),
        ),
        "evals.health" => (
            "GET",
            "/api/evals/health",
            get(web::evals::health::api_evals_health),
        ),
        "evals.registry" => (
            "GET",
            "/api/evals/registry",
            get(web::evals::registry_read::api_evals_registry),
        ),
        "diagnostics.perf" => (
            "GET",
            "/api/observability/perf",
            get(web::api_observability_perf),
        ),
        "diagnostics.observability_overview" => (
            "GET",
            "/api/observability/overview",
            get(web::api_observability_overview),
        ),
        "diagnostics.signal_digest" => (
            "GET",
            "/api/observability/signal-digest",
            get(web::api_signal_digest),
        ),
        "diagnostics.signal_triage" => (
            "POST",
            "/api/observability/signal-triage",
            post(web::api_signal_triage),
        ),
        "diagnostics.ui_anomalies" => (
            "GET",
            "/api/observability/ui-anomalies",
            get(web::api_observability_ui_anomalies),
        ),
        _ => return None,
    })
}
