use super::*;

/// Resolve the stable registered workspace and check its Machine's capacity
/// before admitting a new preparation.
#[expect(
    clippy::result_large_err,
    reason = "HTTP rejection is returned directly by the creation handler"
)]
pub(super) async fn creation_workspace(
    state: &AppState,
    req: &NewSessionRequest,
    cwd: Option<&str>,
) -> Result<
    (
        crate::store::MachineRecord,
        crate::machine_protocol::MachineWorkspace,
    ),
    Response,
> {
    let Some(store) = state.store.as_ref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "machine registry unavailable",
        )
            .into_response());
    };
    let machine = store.list_machines().await.ok().and_then(|machines| {
        machines
            .into_iter()
            .find(|machine| machine.id == req.machine_id && !machine.revoked)
    });
    let Some(machine) = machine else {
        return Err((StatusCode::NOT_FOUND, "unknown or revoked machine").into_response());
    };
    let workspaces: Vec<crate::machine_protocol::MachineWorkspace> = machine
        .inventory
        .get("workspaces")
        .cloned()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let workspace = if req.folder_id.is_some() {
        folder_defaults::workspace(&workspaces, cwd)
    } else {
        resolve_machine_workspace(&workspaces, cwd)
    };
    let selected_workspace = match workspace {
        Ok(workspace) => workspace.clone(),
        Err(error) => return Err((StatusCode::BAD_REQUEST, error).into_response()),
    };
    let capacity: crate::machine_protocol::MachineCapacity = machine
        .inventory
        .get("capacity")
        .cloned()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    if capacity.draining {
        return Err((StatusCode::CONFLICT, "Machine is draining").into_response());
    }
    Ok((machine, selected_workspace))
}
