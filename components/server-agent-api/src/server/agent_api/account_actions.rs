//! Account actions whose input needs its own shape.
use super::actions::account_owner;
use super::*;
use serde::Deserialize;

fn success(value: Value) -> Value {
    json!({"schema":1,"state":"ok","value":value})
}

/// Cancel any discovered owner login by its account and request.
pub(super) async fn cancel_request(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Reference {
        account_id: crate::provider_account::ProviderAccountId,
        request_id: String,
    }
    let input: Reference = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    let owner = account_owner(state, meta).await?;
    Ok(success(
        super::super::provider_accounts::login::continue_request(
            &state.accounts,
            &owner,
            &input.account_id,
            &input.request_id,
            true,
        )
        .await?,
    ))
}

async fn promotion_owner(state: &AppState, meta: &SessionMeta) -> Result<String, &'static str> {
    let owner = account_owner(state, meta).await?;
    let user = state
        .store
        .as_ref()
        .ok_or("unavailable")?
        .user_by_id(&owner)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("permission_denied")?;
    if super::super::product_principal(&state.hub, &user).role != crate::admin::AdminRole::Owner {
        return Err("permission_denied");
    }
    Ok(owner)
}

pub(super) async fn login(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    operation: &str,
    args: Value,
) -> Result<Value, &'static str> {
    let operation = super::actions::document_operation(&meta.id, operation);
    let value = if action == "accounts.promote_native_login" {
        let input = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
        let owner = promotion_owner(state, meta).await?;
        super::super::provider_accounts::portable::promotion::start(
            &state.accounts,
            &owner,
            &operation,
            input,
        )
        .await?
    } else {
        let input = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
        let owner = account_owner(state, meta).await?;
        super::super::provider_accounts::login::start_operation(
            &state.accounts,
            &owner,
            &operation,
            input,
        )
        .await?
    };
    Ok(success(value))
}

pub(super) async fn login_receipt(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    domain: &str,
    operation: &str,
) -> Result<Value, &'static str> {
    let operation = super::actions::document_operation(&meta.id, operation);
    let value = if domain == "promotions" {
        let owner = promotion_owner(state, meta).await?;
        super::super::provider_accounts::portable::promotion::receipt(
            &state.accounts,
            &owner,
            &operation,
        )
        .await?
    } else {
        let owner = account_owner(state, meta).await?;
        super::super::provider_accounts::login::operation_receipt(
            &state.accounts,
            &owner,
            &operation,
        )
        .await?
    };
    Ok(success(value))
}
