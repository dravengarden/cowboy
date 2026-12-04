use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Apply {
    name: String,
    input: Value,
}

pub(in crate::server::agent_api) async fn apply(
    state: &Arc<AppState>,
    parent: &SessionMeta,
    args: Value,
    operation: &str,
    peer_wait_ms: u64,
) -> Result<Value, &'static str> {
    if !control_supported(state, parent) {
        return Err("unsupported_capability");
    }
    let mut input: Apply = serde_json::from_value(args.clone()).map_err(|_| "invalid_argument")?;
    if !catalog::find(&input.name).ok_or("unknown_operation")?.write {
        return Err("read_only");
    }
    let auth = identity(state, parent, true).await?;
    let delegation = if input.name == "sessions.delegate" {
        let colocated = execution_machine(parent)
            .is_some_and(|machine| state.colocated_machines.contains(&machine));
        let (create, delegation) = delegate::Delegate::prepare(parent, input.input, colocated)?;
        input.name = "sessions.create".into();
        input.input = create;
        Some(delegation)
    } else {
        None
    };
    scoped_targets(&state.hub, parent, &input.name, &input.input)?;
    write_gate(state, parent, &input.name, &input.input)?;
    if input.name == "sessions.create" {
        spawn::Spawn::check(&input.input)?;
    }
    let store = state.store.as_ref().ok_or("unavailable")?.clone();
    let slot = Arc::clone(&EFFECTS)
        .try_acquire_owned()
        .map_err(|_| "capacity")?;
    let owner = auth.principal.user_id.clone();
    let domain_operation = format!(
        "agent-{}",
        crate::admin::hex_sha256(
            &serde_json::to_vec(&(&state.service_id, &owner, &parent.id, operation))
                .expect("strings serialize")
        )
    );
    let hash = operation_digest(args);
    match store
        .admit_agent_operation(&owner, &parent.id, operation, &hash)
        .await
        .map_err(|_| "unavailable")?
    {
        Admission::Existing(result) => {
            current_identity(state, parent, &auth).await?;
            let receipt =
                web::peer_notices::replayed(Some(&store), &parent.id, result, &domain_operation)
                    .await?;
            return Ok(receipt_view(receipt));
        }
        Admission::Conflict => return Err("operation_conflict"),
        Admission::New => {}
    }
    let limit = if peer_wait_ms > 0 {
        crate::managed_calls::protocol::peer_wait_provider_limit(&parent.provider)
    } else {
        0
    };
    let mut wait =
        web::peer_notices::Wait::new(&input.name, &input.input, (peer_wait_ms, limit), operation);
    let inline = wait.active();
    wait.observe_parent(&state.hub);
    let _caller = wait.observe_caller();
    let state = Arc::clone(state);
    let parent = parent.clone();
    let operation = operation.to_owned();
    let pending =
        json!({"status":"pending","outcome":"unknown","domain_operation":domain_operation});
    // A caller disconnect must not cancel an admitted effect or its receipt.
    let task = tokio::spawn(async move {
        let _slot = slot;
        let refusal = if delegation.is_some() {
            delegate::validate(&state, &auth, &input.input).await
        } else {
            None
        };
        let grant = spawn::turn_grant(&state, &parent.id, &input.name, &input.input).await;
        let mut result = if let Some(refusal) = refusal {
            refusal
        } else {
            match dispatch(
                &state,
                &parent,
                &input.name,
                input.input,
                (Some(&domain_operation), &mut wait, delegation),
                &auth,
            )
            .await
            {
                Ok(value) => value,
                Err(code) => json!({"status":"unknown","error":code}),
            }
        };
        spawn::commit_turn_grant(&state, grant, &result).await;
        wait.finish(&mut result).await;
        result["domain_operation"] = json!(domain_operation);
        store
            .finish_agent_operation(&owner, &parent.id, &operation, &result)
            .await
            .map_err(|_| "outcome_unknown")?;
        current_identity(&state, &parent, &auth).await?;
        Ok(receipt_view(result))
    });
    let reply_budget = if inline {
        // Reserve the rest of the negotiated 15 s transport margin for
        // admission, forwarding and the final reply.
        Duration::from_millis(peer_wait_ms + 5_000)
    } else {
        Duration::from_millis(500)
    };
    submission_reply(task, pending, reply_budget).await
}

pub(super) fn operation_digest(mut args: Value) -> String {
    // This reply preference changes no dispatched effect. The digest must
    // also match a legacy Controller that received the same operation with
    // the optional wait removed by the MCP shim.
    if crate::managed_calls::protocol::peer_wait_requested("control.apply", &args).is_some()
        && let Some(input) = args["input"].as_object_mut()
    {
        input.remove("wait_ms_before_async");
    }
    crate::managed_calls::canonical_digest(&args)
}

pub(super) async fn submission_reply(
    task: tokio::task::JoinHandle<Result<Value, &'static str>>,
    pending: Value,
    wait: Duration,
) -> Result<Value, &'static str> {
    // Return before the gateway's transport deadline. Dropping a JoinHandle
    // detaches it; the admitted writer and durable result keep their owner.
    match tokio::time::timeout(wait, task).await {
        Ok(result) => result.map_err(|_| "outcome_unknown")?,
        Err(_) => Ok(pending),
    }
}
