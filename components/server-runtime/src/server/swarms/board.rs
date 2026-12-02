//! Swarm message board (`swarm.post`, `swarm.read`, Owner post) and task queue
//! (`swarm.claim`, `swarm.complete_task`).

use std::collections::BTreeSet;
use std::sync::Arc;

use serde::Deserialize;

use crate::store::swarms::{
    COORDINATOR_PARTICIPANT_ID, PostSwarmMessage, PostSwarmMessageOutcome,
    ReadSwarmMessagesOutcome, SwarmMemberRecord, SwarmMessageRecord, SwarmSenderKind,
    SwarmTaskRecord,
};

use super::super::AppState;
use super::{
    SwarmActor, SwarmError, now_ms, resolve_actor, try_wake_coordinator, try_wake_targets,
};

const MAX_POST_BODY_BYTES: usize = 32_768;

#[derive(Debug, Clone, Deserialize)]
pub struct PostMessageRequest {
    #[serde(default = "default_main_channel")]
    pub channel: String,
    pub body: String,
    #[serde(default)]
    pub mentions: Vec<String>,
    #[serde(default)]
    pub screenshot: Option<serde_json::Value>,
}

fn default_main_channel() -> String {
    "main".to_owned()
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReadBoardRequest {
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub since: Option<i64>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub peek: bool,
}

/// Extract `@name` tokens (`@([a-z0-9][a-z0-9_-]{0,23})`) from message body
/// and merge with explicit `mentions`.
pub(crate) fn extract_mentions(body: &str, explicit: &[String]) -> Vec<String> {
    let mut set = BTreeSet::new();
    for m in explicit {
        let trimmed = m.trim().trim_start_matches('@').to_ascii_lowercase();
        if !trimmed.is_empty() && trimmed.len() <= 24 {
            set.insert(trimmed);
        }
    }
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'@'
            && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
        {
            let start = i + 1;
            if start < bytes.len()
                && (bytes[start].is_ascii_lowercase() || bytes[start].is_ascii_digit())
            {
                let mut end = start + 1;
                while end < bytes.len()
                    && end - start < 24
                    && (bytes[end].is_ascii_lowercase()
                        || bytes[end].is_ascii_digit()
                        || matches!(bytes[end], b'-' | b'_'))
                {
                    end += 1;
                }
                set.insert(body[start..end].to_owned());
                i = end;
                continue;
            }
        }
        i += 1;
    }
    set.into_iter().collect()
}

fn resolve_target_participant_ids(
    mentions: &[String],
    members: &[SwarmMemberRecord],
    channel: &str,
    sender_participant_id: &str,
) -> (Vec<String>, bool) {
    let mut targets = BTreeSet::new();
    let mut has_all = false;
    for mention in mentions {
        if mention == "all" {
            has_all = true;
            if sender_participant_id != COORDINATOR_PARTICIPANT_ID {
                targets.insert(COORDINATOR_PARTICIPANT_ID.to_owned());
            }
            for m in members {
                if !m.state.is_terminal()
                    && m.member_id != sender_participant_id
                    && m.channels.iter().any(|c| c == channel)
                {
                    targets.insert(m.member_id.clone());
                }
            }
        } else if mention == COORDINATOR_PARTICIPANT_ID {
            if sender_participant_id != COORDINATOR_PARTICIPANT_ID {
                targets.insert(COORDINATOR_PARTICIPANT_ID.to_owned());
            }
        } else if let Some(m) = members.iter().find(|m| {
            !m.state.is_terminal() && m.name == *mention && m.channels.iter().any(|c| c == channel)
        }) && m.member_id != sender_participant_id
        {
            targets.insert(m.member_id.clone());
        }
    }
    (targets.into_iter().collect(), has_all)
}

/// Post a message to the Swarm board from Coordinator or Worker.
pub async fn swarm_post(
    state: &Arc<AppState>,
    caller_session_id: &str,
    operation_id: Option<&str>,
    req: PostMessageRequest,
) -> Result<PostSwarmMessageOutcome, SwarmError> {
    let body = req.body.trim();
    if body.is_empty() || body.len() > MAX_POST_BODY_BYTES {
        return Err(SwarmError::new(
            "invalid_argument",
            "body must be 1..32768 bytes",
        ));
    }
    let channel = req.channel.trim();
    if channel.is_empty() || channel.len() > 32 {
        return Err(SwarmError::new("invalid_channel", "invalid channel name"));
    }
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;

    let (swarm_id, coord_id, sender_id, sender_name, sender_kind) =
        match resolve_actor(state, caller_session_id).await? {
            SwarmActor::Coordinator { session_id, .. } => {
                let swarm = store
                    .active_swarm_for_coordinator(&session_id)
                    .await
                    .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                    .ok_or_else(|| {
                        SwarmError::new("swarm_not_found", "no active swarm for session")
                    })?;
                (
                    swarm.swarm_id,
                    session_id,
                    COORDINATOR_PARTICIPANT_ID.to_owned(),
                    COORDINATOR_PARTICIPANT_ID.to_owned(),
                    SwarmSenderKind::Coordinator,
                )
            }
            SwarmActor::Worker { member, swarm, .. } => {
                if !member.channels.iter().any(|c| c == channel) {
                    return Err(SwarmError::new(
                        "permission_denied",
                        "worker is not subscribed to this channel",
                    ));
                }
                (
                    swarm.swarm_id,
                    swarm.coordinator_session_id,
                    member.member_id,
                    member.name,
                    SwarmSenderKind::Worker,
                )
            }
        };

    let members = store
        .list_swarm_members(&swarm_id)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    let mentions = extract_mentions(body, &req.mentions);
    let (target_ids, has_all) =
        resolve_target_participant_ids(&mentions, &members, channel, &sender_id);
    let screenshot_json = req
        .screenshot
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| SwarmError::new("invalid_argument", e.to_string()))?;

    let outcome = store
        .post_swarm_message(PostSwarmMessage {
            swarm_id: swarm_id.clone(),
            channel: channel.to_owned(),
            sender_participant_id: sender_id,
            sender_name,
            sender_kind,
            body: body.to_owned(),
            mentions,
            target_participant_ids: target_ids.clone(),
            screenshot_json,
            operation_id: operation_id.map(str::to_owned),
            is_non_coordinator_all_mention: has_all && sender_kind != SwarmSenderKind::Coordinator,
            clear_held_on_targets: false,
            now_ms: now_ms(),
        })
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;

    state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
    if !outcome.replayed && !outcome.all_mention_throttled && !target_ids.is_empty() {
        let st = Arc::clone(state);
        let sw_id = swarm_id.clone();
        tokio::spawn(async move {
            try_wake_targets(&st, &sw_id, &target_ids).await;
        });
    }
    Ok(outcome)
}

/// Post a message directly from the human Owner (Web/Desktop Tasks Pane UI).
/// Directly @mentioning a held worker clears `held = false` and wakes it!
pub async fn owner_post_message(
    state: &Arc<AppState>,
    coordinator_session_id: &str,
    req: PostMessageRequest,
) -> Result<PostSwarmMessageOutcome, SwarmError> {
    let body = req.body.trim();
    if body.is_empty() || body.len() > MAX_POST_BODY_BYTES {
        return Err(SwarmError::new(
            "invalid_argument",
            "body must be 1..32768 bytes",
        ));
    }
    let channel = req.channel.trim();
    if channel.is_empty() || channel.len() > 32 {
        return Err(SwarmError::new("invalid_channel", "invalid channel name"));
    }
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let swarm = store
        .active_swarm_for_coordinator(coordinator_session_id)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        .ok_or_else(|| SwarmError::new("swarm_not_found", "no active swarm for session"))?;
    let members = store
        .list_swarm_members(&swarm.swarm_id)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    let mentions = extract_mentions(body, &req.mentions);
    let (mut target_ids, _) = resolve_target_participant_ids(&mentions, &members, channel, "owner");
    if target_ids.is_empty() {
        // Owner message without explicit @mention defaults to waking coordinator.
        target_ids.push(COORDINATOR_PARTICIPANT_ID.to_owned());
    }
    let outcome = store
        .post_swarm_message(PostSwarmMessage {
            swarm_id: swarm.swarm_id.clone(),
            channel: channel.to_owned(),
            sender_participant_id: "owner".to_owned(),
            sender_name: "owner".to_owned(),
            sender_kind: SwarmSenderKind::Owner,
            body: body.to_owned(),
            mentions,
            target_participant_ids: target_ids.clone(),
            screenshot_json: None,
            operation_id: None,
            is_non_coordinator_all_mention: false,
            clear_held_on_targets: true,
            now_ms: now_ms(),
        })
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;

    state
        .hub
        .broadcast_swarm_updated(coordinator_session_id, &swarm.swarm_id);
    let st = Arc::clone(state);
    let sw_id = swarm.swarm_id;
    tokio::spawn(async move {
        try_wake_targets(&st, &sw_id, &target_ids).await;
    });
    Ok(outcome)
}

/// Read Swarm board messages (default `since = MIN(last_read_seq)`, advancing
/// cursors strictly contiguously when `!peek`).
pub async fn swarm_read(
    state: &AppState,
    caller_session_id: &str,
    req: ReadBoardRequest,
) -> Result<ReadSwarmMessagesOutcome, SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let limit = req.limit.unwrap_or(50).clamp(1, 200);
    match resolve_actor(state, caller_session_id).await? {
        SwarmActor::Coordinator { session_id, .. } => {
            let swarm = store
                .latest_swarm_for_coordinator(&session_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                .ok_or_else(|| SwarmError::new("swarm_not_found", "no swarm for session"))?;
            let members = store
                .list_swarm_members(&swarm.swarm_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
            let mut chs = BTreeSet::from(["main".to_owned()]);
            for m in &members {
                for c in &m.channels {
                    chs.insert(c.clone());
                }
            }
            if let Some(ch) = req
                .channel
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                chs.insert(ch.to_owned());
            }
            let visible: Vec<String> = chs.into_iter().collect();
            store
                .read_swarm_messages(
                    &swarm.swarm_id,
                    COORDINATOR_PARTICIPANT_ID,
                    &visible,
                    req.channel
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                    req.since,
                    limit,
                    !req.peek,
                    now_ms(),
                )
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))
        }
        SwarmActor::Worker { member, swarm, .. } => {
            if let Some(ch) = req
                .channel
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                && !member.channels.iter().any(|c| c == ch)
            {
                return Err(SwarmError::new(
                    "permission_denied",
                    "worker is not subscribed to this channel",
                ));
            }
            store
                .read_swarm_messages(
                    &swarm.swarm_id,
                    &member.member_id,
                    &member.channels,
                    req.channel
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                    req.since,
                    limit,
                    !req.peek,
                    now_ms(),
                )
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))
        }
    }
}

/// Worker claims the next pending task from the Swarm task queue.
pub async fn swarm_claim(
    state: &Arc<AppState>,
    caller_session_id: &str,
    channel: Option<&str>,
) -> Result<Option<SwarmTaskRecord>, SwarmError> {
    let SwarmActor::Worker { member, swarm, .. } = resolve_actor(state, caller_session_id).await?
    else {
        return Err(SwarmError::new(
            "permission_denied",
            "only swarm workers can claim tasks",
        ));
    };
    if let Some(ch) = channel.map(str::trim).filter(|s| !s.is_empty())
        && !member.channels.iter().any(|c| c == ch)
    {
        return Err(SwarmError::new(
            "permission_denied",
            "worker is not subscribed to this channel",
        ));
    }
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let claimed = store
        .claim_next_swarm_task(
            &swarm.swarm_id,
            &member.member_id,
            &member.name,
            channel.map(str::trim).filter(|s| !s.is_empty()),
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    if claimed.is_some() {
        state
            .hub
            .broadcast_swarm_updated(&swarm.coordinator_session_id, &swarm.swarm_id);
    }
    Ok(claimed)
}

/// Mark a claimed task completed and post a system completion note waking coordinator.
pub async fn swarm_complete_task(
    state: &Arc<AppState>,
    caller_session_id: &str,
    task_id: &str,
    summary: &str,
) -> Result<(SwarmTaskRecord, SwarmMessageRecord), SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let (swarm_id, coord_id, actor_id, actor_name) = match resolve_actor(state, caller_session_id)
        .await?
    {
        SwarmActor::Coordinator { session_id, .. } => {
            let swarm = store
                .active_swarm_for_coordinator(&session_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                .ok_or_else(|| SwarmError::new("swarm_not_found", "no active swarm for session"))?;
            (
                swarm.swarm_id,
                session_id,
                COORDINATOR_PARTICIPANT_ID.to_owned(),
                COORDINATOR_PARTICIPANT_ID.to_owned(),
            )
        }
        SwarmActor::Worker { member, swarm, .. } => (
            swarm.swarm_id,
            swarm.coordinator_session_id,
            member.member_id,
            member.name,
        ),
    };
    let result = store
        .complete_swarm_task(
            &swarm_id,
            task_id.trim(),
            &actor_id,
            &actor_name,
            summary,
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        .ok_or_else(|| {
            SwarmError::new(
                "task_not_completable",
                "task not found, not in_progress, or not claimed by caller",
            )
        })?;
    state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
    if actor_id != COORDINATOR_PARTICIPANT_ID {
        let st = Arc::clone(state);
        let sw_id = swarm_id;
        tokio::spawn(async move {
            try_wake_coordinator(&st, &sw_id).await;
        });
    }
    Ok(result)
}
