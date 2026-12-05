//! Passive observations of contiguous automatic notices at queue drain.
use super::QueuedMessage;

fn kind(cmid: Option<&str>) -> Option<&'static str> {
    let cmid = cmid?;
    [
        "call",
        "bg-command",
        "subagent",
        "swarm",
        "workflow",
        "session",
    ]
    .into_iter()
    .find(|kind| {
        cmid.strip_prefix(*kind)
            .is_some_and(|rest| rest.starts_with("-notice:"))
    })
}

fn contiguous<'a>(cmids: impl IntoIterator<Item = Option<&'a str>>) -> usize {
    cmids
        .into_iter()
        .take_while(|cmid| kind(*cmid).is_some())
        .count()
}

pub(super) fn record(session_id: &str, head: &QueuedMessage, behind: &[QueuedMessage]) {
    if let Some(kind) = kind(head.cmid.as_deref()) {
        let coalescable_behind = contiguous(behind.iter().map(|row| row.cmid.as_deref()));
        tracing::info!(target: "cowboy.notice.drain", session_id, kind, coalescable_behind);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_at_first_non_notice() {
        assert_eq!(
            contiguous([
                Some("call-notice:a"),
                Some("session-notice:b"),
                None,
                Some("swarm-notice:c")
            ]),
            2
        );
        assert_eq!(contiguous([Some("manual"), Some("call-notice:a")]), 0);
    }

    #[test]
    fn identifies_only_automatic_notice_prefixes() {
        for prefix in [
            "call",
            "bg-command",
            "subagent",
            "swarm",
            "workflow",
            "session",
        ] {
            assert_eq!(kind(Some(&format!("{prefix}-notice:id"))), Some(prefix));
        }
        assert_eq!(kind(None), None);
        assert_eq!(kind(Some("manual:call-notice:id")), None);
    }
}
