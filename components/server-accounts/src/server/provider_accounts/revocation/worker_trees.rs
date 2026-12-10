//! Read-only Machine observations, admitted under the original stop scope.
use super::{Arc, Result, batch};
use anyhow::Context as _;
use serde_json::{Value, json};

pub async fn run(
    state: &Arc<crate::server::AppState>,
    owner: &str,
    operation: &str,
) -> Result<Value> {
    let store = state.store.as_ref().context("store unavailable")?;
    let receipt = store
        .provider_account_receipt(owner, operation)
        .await?
        .context("revocation missing")?;
    let plan = receipt.revocation.context("revocation plan missing")?;
    Ok(json!(batch::bounded_pass(&plan.sessions, |target| async {
        let result = if store.revocation_target_retired(owner,operation,target).await.unwrap_or(false) { Ok(json!({"retired": true})) } else { observe(state, owner, operation, target, &receipt.account_id).await.map(|tree|json!(tree)) };
        json!({"session": target.session_id, "state": if result.is_ok() { "tree_exit_recorded" } else { "unconfirmed" }, "evidence": result.ok()})
    }).await))
}

async fn observe(
    state: &Arc<crate::server::AppState>,
    owner: &str,
    operation: &str,
    target: &crate::store::provider_accounts::revocation::SessionTarget,
    account: &crate::provider_account::ProviderAccountId,
) -> Result<crate::provider_account::WorkerExitObservation> {
    let session = &target.session_id;
    let store = state.store.as_ref().context("store unavailable")?;
    let key = store.current_revocation_agent_key(target, account).await?;
    let legacy = store
        .provider_account_stop(owner, operation, session)
        .await?;
    let mut evidence = match store
        .provider_account_agent_stop(owner, operation, &key)
        .await?
    {
        Some(crate::store::provider_accounts::revocation::agent_stops::AgentStop::Current {
            evidence,
        }) => crate::store::provider_accounts::revocation::agent_stops::current_evidence(
            &evidence,
            if key.agent_no() == 1 {
                legacy.as_ref()
            } else {
                None
            },
        )
        .clone(),
        Some(crate::store::provider_accounts::revocation::agent_stops::AgentStop::Retired {
            ..
        }) => anyhow::bail!("retired agent has no Machine stop"),
        None if key.agent_no() == 1 => legacy.context("session stop unconfirmed")?,
        None => anyhow::bail!("session agent stop unconfirmed"),
    };
    if evidence.tree_exit.is_some() {
        // A predecessor may have upgraded only the legacy row. Reconcile
        // the two copies under the owner lock before returning durable proof.
        let confirmed = store
            .record_provider_account_agent_stop(owner, operation, &key, &evidence, || false)
            .await?;
        return confirmed.tree_exit.context("session tree exit unconfirmed");
    }
    let recipient_key = store
        .machine_encryption_public_key(&evidence.machine_id)
        .await?
        .context("machine unavailable")?;
    anyhow::ensure!(
        crate::admin::hex_sha256(recipient_key.as_bytes()) == evidence.recipient_fingerprint,
        "machine enrollment changed"
    );
    let (connection, _) = state
        .machine_control
        .connection_protocol(&evidence.machine_id)
        .context("machine offline")?;
    let tree = state
        .machine_control
        .query_worker_exit(
            &connection,
            &evidence.machine_id,
            &crate::provider_account::WorkerExitRequest {
                agent_no: (key.agent_no() != 1).then_some(key.agent_no()),
                stop_command_id: None,
                account_id: evidence.account_id.clone(),
                session_id: session.clone(),
            },
        )
        .await
        .map_err(anyhow::Error::msg)?;
    evidence.tree_exit = Some(tree.clone());
    store
        .record_provider_account_agent_stop(owner, operation, &key, &evidence, || {
            state.machine_control.is_current(&connection)
        })
        .await?;
    Ok(tree)
}
