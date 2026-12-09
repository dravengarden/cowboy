//! Unchanged default-account adapter and separate named-account retention.
use super::*;
use crate::generation_retention::{
    AuthRequest, NAMED_ACCOUNT_AUTH_ADAPTER, NamedAccountAuthRequest,
};

pub(super) async fn handle(
    adapter: &str,
    payload: serde_json::Value,
    providers: &MachinePluginStore,
    durable_state: &crate::machine_broker::DurableStateView,
) -> anyhow::Result<serde_json::Value> {
    if adapter == NAMED_ACCOUNT_AUTH_ADAPTER {
        let mut request: NamedAccountAuthRequest = serde_json::from_value(payload)
            .context("decoding named-account credential retention request")?;
        anyhow::ensure!(
            request.is_valid(),
            "invalid named-account credential retention request"
        );
        let resident = durable_state
            .resident_provider_auth_generations(&request.account_id)
            .context("credential retention needs the Machine broker's Session registry")?;
        if let Some(generations) = resident.get(&request.provider_id) {
            request.referenced.extend(generations);
        }
        let outcome = providers.retire_named_auth_generations(request).await?;
        if !outcome.retired.is_empty() || !outcome.native_retired.is_empty() {
            tracing::info!(
                provider = %outcome.provider_id,
                account = %outcome.account_id.as_str(),
                retired = outcome.retired.len(),
                native_retired = outcome.native_retired.len(),
                freed_bytes = outcome.freed_bytes,
                "retired unreferenced named-account credential generations"
            );
        }
        return serde_json::to_value(outcome)
            .context("encoding named-account credential retention");
    }
    let request: AuthRequest = serde_json::from_value(payload)
        .context("decoding credential generation retention request")?;
    anyhow::ensure!(
        request.is_valid(),
        "invalid credential generation retention request"
    );
    let mut referenced = request.referenced;
    let resident = durable_state
        .resident_provider_auth_generations(&crate::provider_account::ProviderAccountId::default())
        .context("credential retention needs the Machine broker's Session registry")?;
    if let Some(generations) = resident.get(&request.provider_id) {
        referenced.extend(generations);
    }
    let outcome = providers
        .retire_auth_generations(&request.provider_id, &referenced)
        .await?;
    if !outcome.retired.is_empty() {
        tracing::info!(
            provider = %outcome.provider_id,
            retired = outcome.retired.len(),
            retained = outcome.retained.len(),
            freed_bytes = outcome.freed_bytes,
            "retired unreferenced Provider credential generations"
        );
    }
    serde_json::to_value(outcome).context("encoding credential retention")
}
