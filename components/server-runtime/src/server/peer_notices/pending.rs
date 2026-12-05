use super::*;

pub(super) async fn line(state: &AppState, target: &str) -> Option<String> {
    let subagents = subagent_count(&state.hub, state.store.as_ref(), target);
    let drafts = state.hub.pending_scheduled_drafts(target);
    let Some(store) = state.store.as_ref() else {
        return format_line([("subagent", subagents.await), ("scheduled draft", drafts)]);
    };
    let (calls, commands, workflows, wakeups, subagents) = tokio::join!(
        store.managed_call_counts(target),
        store.active_or_unconfirmed_background_commands_for_session(target),
        store.list_workflows(target),
        store.load_wakeups(),
        subagents,
    );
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
        ("scheduled draft", drafts),
    ])
}

async fn subagent_count(hub: &Hub, store: Option<&Store>, target: &str) -> usize {
    let (observed, durable) = tokio::join!(
        super::super::background_tasks::subagent_state(hub, store, target, None),
        async {
            match store {
                Some(store) => store
                    .list_subagent_sessions(target)
                    .await
                    .unwrap_or_default(),
                None => Vec::new(),
            }
        },
    );
    let anchored = observed
        .as_ref()
        .and_then(|view| view["items"].as_array())
        .into_iter()
        .flatten()
        .map(|item| &item["update"])
        .filter(|update| !matches!(update["state"].as_str(), Some("failed" | "killed")))
        .filter_map(|update| update["sessionId"].as_str());
    count_children(
        anchored,
        durable
            .iter()
            .map(|row| (row.subagent_id.as_str(), row.state.is_active())),
    )
}

fn count_children<'a>(
    anchors: impl Iterator<Item = &'a str>,
    durable: impl Iterator<Item = (&'a str, bool)>,
) -> usize {
    let mut children: std::collections::HashMap<_, _> = anchors.map(|id| (id, true)).collect();
    children.extend(durable);
    children.values().filter(|active| **active).count()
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
    fn peer_watch_counts_unanchored_active_subagents_and_deduplicates_anchors() {
        assert_eq!(
            count_children(
                ["passive", "durable", "stale"].into_iter(),
                [("durable", true), ("new", true), ("stale", false)].into_iter()
            ),
            3
        );
    }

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
