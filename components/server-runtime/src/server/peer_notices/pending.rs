use super::*;

pub(super) async fn line(state: &AppState, target: &str) -> Option<String> {
    let store = state.store.as_ref()?;
    let (calls, commands, workflows, wakeups, subagents) = tokio::join!(
        store.managed_call_counts(target),
        store.active_or_unconfirmed_background_commands_for_session(target),
        store.list_workflows(target),
        store.load_wakeups(),
        super::super::background_tasks::subagent_state(&state.hub, Some(store), target, None),
    );
    let subagents = subagents
        .as_ref()
        .and_then(|view| view["items"].as_array())
        .map_or(0, Vec::len);
    format_line([
        ("call", calls.map_or(0, |(active, _)| active as usize)),
        (
            "command",
            commands.map_or(0, |rows| {
                rows.iter().filter(|row| !row.state.is_terminal()).count()
            }),
        ),
        ("subagent", subagents),
        (
            "workflow",
            workflows.map_or(0, |rows| {
                rows.iter().filter(|row| !row.state.is_terminal()).count()
            }),
        ),
        (
            "scheduled wakeup",
            wakeups.map_or(0, |rows| {
                rows.iter()
                    .filter(|(session, _, _)| session == target)
                    .count()
            }),
        ),
        (
            "scheduled draft",
            state.hub.pending_scheduled_drafts(target),
        ),
    ])
}

fn format_line(counts: impl IntoIterator<Item = (&'static str, usize)>) -> Option<String> {
    let items: Vec<_> = counts
        .into_iter()
        .filter(|(_, count)| *count > 0)
        .map(|(label, count)| format!("{count} {label}{}", if count == 1 { "" } else { "s" }))
        .collect();
    (!items.is_empty()).then(|| format!(
        "Executor still has {} pending; it may continue on its own. Send a notify:true follow-up if you need its final result.",
        items.join(" and "),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_watch_pending_work_line_omits_empty_and_names_each_kind() {
        assert_eq!(format_line([("call", 0)]), None);
        assert_eq!(
            format_line([("call", 1), ("command", 1)]).unwrap(),
            "Executor still has 1 call and 1 command pending; it may continue on its own. Send a notify:true follow-up if you need its final result."
        );
        assert!(
            format_line([("scheduled draft", 2)])
                .unwrap()
                .contains("2 scheduled drafts")
        );
    }
}
