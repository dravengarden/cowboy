//! Account actions whose input needs its own shape.
use super::actions::{account_owner, document_operation};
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
) -> Result<Value, ActionError> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Reference {
        account_id: crate::provider_account::ProviderAccountId,
        request_id: String,
    }
    let input: Reference = serde_json::from_value(args).map_err(ActionError::from)?;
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
) -> Result<Value, ActionError> {
    let operation = super::actions::document_operation(&meta.id, operation);
    let value = if action == "accounts.promote_native_login" {
        let input = serde_json::from_value(args).map_err(ActionError::from)?;
        let owner = promotion_owner(state, meta).await?;
        super::super::provider_accounts::portable::promotion::start(
            &state.accounts,
            &owner,
            &operation,
            input,
        )
        .await?
    } else {
        let input = serde_json::from_value(args).map_err(ActionError::from)?;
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

pub(super) async fn execute(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    match action {
        "accounts.transition_plan" => transition_plan(state, meta, args, operation).await,
        "accounts.transition_reconcile" => {
            only_keys(&args, &[]).map_err(ActionError::validation)?;
            let owner = account_owner(state, meta).await?;
            Ok(success(
                super::super::provider_accounts::transitions::reconcile(
                    &state.accounts,
                    &owner,
                    &document_operation(&meta.id, operation),
                )
                .await?,
            ))
        }
        "accounts.reconcile" => {
            #[derive(serde::Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Resume {
                account_id: Option<crate::provider_account::ProviderAccountId>,
            }
            let input: Resume = serde_json::from_value(args).map_err(ActionError::from)?;
            let owner = account_owner(state, meta).await?;
            if let Some(account) = input.account_id {
                return Ok(success(
                    super::super::provider_accounts::lifecycle::resume(
                        &state.accounts,
                        &owner,
                        &account,
                    )
                    .await?,
                ));
            }
            Ok(success(
                super::super::provider_accounts::reconcile(
                    &state.accounts,
                    &owner,
                    &document_operation(&meta.id, operation),
                )
                .await?,
            ))
        }
        "accounts.login_cancel_request" => cancel_request(state, meta, args).await,
        "accounts.login_cancel" => {
            only_keys(&args, &[]).map_err(ActionError::validation)?;
            let owner = account_owner(state, meta).await?;
            Ok(success(
                super::super::provider_accounts::login::cancel_operation(
                    &state.accounts,
                    &owner,
                    &document_operation(&meta.id, operation),
                )
                .await?,
            ))
        }
        "accounts.revoke" => {
            let input = serde_json::from_value(args).map_err(ActionError::from)?;
            let owner = account_owner(state, meta).await?;
            let value = super::super::provider_accounts::lifecycle::start(
                &state.accounts,
                &owner,
                &document_operation(&meta.id, operation),
                input,
            )
            .await?;
            if value.get("error").is_some() {
                Ok(json!({"state":"error","error":value["error"],"current":value["current"]}))
            } else {
                Ok(success(value))
            }
        }
        "accounts.login_start" | "accounts.promote_native_login" => {
            login(state, meta, action, operation, args).await
        }
        "accounts.update" => {
            let input: crate::store::provider_accounts::Mutation =
                serde_json::from_value(args).map_err(ActionError::from)?;
            let owner = account_owner(state, meta).await?;
            let value = super::super::provider_accounts::update_value(
                &state.accounts,
                &owner,
                &document_operation(&meta.id, operation),
                &input,
            )
            .await?;
            if value.get("error").is_some() {
                Ok(json!({"state":"error","error":value["error"],"current":value["current"]}))
            } else {
                Ok(success(value))
            }
        }
        _ => Err("unknown_operation".into()),
    }
}

async fn transition_plan(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    let mut input: crate::store::provider_accounts::transitions::Request =
        serde_json::from_value(args).map_err(ActionError::from)?;
    if !crate::managed_calls::valid_id(&input.target_login_operation) {
        return Err(ActionError::argument(
            "target_login_operation must be an id string",
        ));
    }
    input.target_login_operation = document_operation(&meta.id, &input.target_login_operation);
    let owner = account_owner(state, meta).await?;
    let operation = document_operation(&meta.id, operation);
    super::super::provider_accounts::transitions::plan(&state.accounts, &owner, &operation, input)
        .await?;
    Ok(success(
        super::super::provider_accounts::transitions::status(&state.accounts, &owner, &operation)
            .await?,
    ))
}
