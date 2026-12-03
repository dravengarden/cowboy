//! Swarm message board (`swarm.post`, `swarm.read`, Owner post) and task queue
//! (`swarm.claim`, `swarm.complete_task`).

use std::collections::BTreeSet;
use std::sync::Arc;

use serde::Deserialize;

use crate::store::swarms::{
    BOARD_BODY_MAX_BYTES, COORDINATOR_PARTICIPANT_ID, ClaimSwarmTaskOutcome,
    CompleteSwarmTaskOutcome, PostSwarmMessage, PostSwarmMessageOutcome, ReadSwarmMessagesOutcome,
    SwarmMemberRecord, SwarmMessageRecord, SwarmSenderKind, SwarmTaskRecord,
};

use super::super::AppState;
use super::{
    SwarmActor, SwarmError, now_ms, resolve_actor, try_wake_coordinator, try_wake_targets,
};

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

fn validate_channel(raw: &str) -> Result<&str, SwarmError> {
    let ch = raw.trim();
    if ch.is_empty()
        || ch.len() > 32
        || !ch
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return Err(SwarmError::new(
            "invalid_channel",
            "channel must be 1..32 lowercase ASCII chars [a-z0-9-_]",
        ));
    }
    Ok(ch)
}

/// Strip Markdown fenced code blocks (`` ```...``` ``) and inline code spans
/// (`` `...` ``) before scanning for `@mention` tokens so code snippets never
/// trigger spurious wakes.
fn strip_markdown_code(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if i + 2 < bytes.len() && &bytes[i..i + 3] == b"```" {
            i += 3;
            while i + 2 < bytes.len() && &bytes[i..i + 3] != b"```" {
                i += 1;
            }
            if i + 2 < bytes.len() {
                i += 3;
            } else {
                break;
            }
            out.push(' ');
        } else if bytes[i] == b'`' {
            i += 1;
            while i < bytes.len() && bytes[i] != b'`' {
                i += 1;
            }
            if i < bytes.len() {
                i += 1;
            }
            out.push(' ');
        } else {
            let ch = body[i..].chars().next().expect("valid utf-8 boundary");
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// Extract `@name` tokens (`@([a-z0-9][a-z0-9_-]{0,23})`) from message body
/// (ignoring Markdown code blocks and inline code) and merge with explicit `mentions`.
pub(crate) fn extract_mentions(body: &str, explicit: &[String]) -> Vec<String> {
    let mut set = BTreeSet::new();
    for m in explicit {
        let trimmed = m.trim().trim_start_matches('@').to_ascii_lowercase();
        if !trimmed.is_empty() && trimmed.len() <= 24 {
            set.insert(trimmed);
        }
    }
    let clean = strip_markdown_code(body);
    let bytes = clean.as_bytes();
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
                set.insert(clean[start..end].to_owned());
                i = end;
                continue;
            }
        }
        i += 1;
    }
    set.into_iter().collect()
}

/// Resolve mentions into `(all_target_ids, explicit_individual_member_ids, has_all)`.
/// - `@all` is ALWAYS channel-scoped to members currently subscribed to `channel`.
/// - Explicit `@name`: when `allow_invite` is true (Coordinator/Owner), resolves
///   any live member by name so Coordinator/Owner can invite workers into new
///   channels; when false (Worker), restricts to members already in `channel`.
fn resolve_target_participant_ids(
    mentions: &[String],
    members: &[SwarmMemberRecord],
    channel: &str,
    sender_participant_id: &str,
    allow_invite: bool,
) -> (Vec<String>, Vec<String>, bool) {
    let mut targets = BTreeSet::new();
    let mut explicit_members = BTreeSet::new();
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
            !m.state.is_terminal()
                && m.name == *mention
                && (allow_invite || m.channels.iter().any(|c| c == channel))
        }) && m.member_id != sender_participant_id
        {
            targets.insert(m.member_id.clone());
            explicit_members.insert(m.member_id.clone());
        }
    }
    (
        targets.into_iter().collect(),
        explicit_members.into_iter().collect(),
        has_all,
    )
}

/// Post a message to the Swarm board from Coordinator or Worker.
pub async fn swarm_post(
    state: &Arc<AppState>,
    caller_session_id: &str,
    operation_id: Option<&str>,
    req: PostMessageRequest,
) -> Result<PostSwarmMessageOutcome, SwarmError> {
    let body = req.body.trim();
    if body.is_empty() || body.len() > BOARD_BODY_MAX_BYTES {
        return Err(SwarmError::new(
            "invalid_argument",
            format!("body must be 1..{BOARD_BODY_MAX_BYTES} bytes"),
        ));
    }
    let channel = validate_channel(&req.channel)?;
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
    let allow_invite = sender_kind == SwarmSenderKind::Coordinator;
    let (target_ids, _, has_all) =
        resolve_target_participant_ids(&mentions, &members, channel, &sender_id, allow_invite);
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
            clear_held_target_ids: Vec::new(),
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
/// Explicitly `@name`-addressed held workers are unheld and woken (`@all` never
/// unholds stopped workers).
pub async fn owner_post_message(
    state: &Arc<AppState>,
    coordinator_session_id: &str,
    req: PostMessageRequest,
) -> Result<PostSwarmMessageOutcome, SwarmError> {
    let body = req.body.trim();
    if body.is_empty() || body.len() > BOARD_BODY_MAX_BYTES {
        return Err(SwarmError::new(
            "invalid_argument",
            format!("body must be 1..{BOARD_BODY_MAX_BYTES} bytes"),
        ));
    }
    let channel = validate_channel(&req.channel)?;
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
    let (mut target_ids, explicit_member_ids, _) =
        resolve_target_participant_ids(&mentions, &members, channel, "owner", true);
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
            clear_held_target_ids: explicit_member_ids,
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
    let limit = req.limit.unwrap_or(50).clamp(1, 100);
    let ch_filter = req
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match resolve_actor(state, caller_session_id).await? {
        SwarmActor::Coordinator { session_id, .. } => {
            let swarm = store
                .latest_swarm_for_coordinator(&session_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                .ok_or_else(|| SwarmError::new("swarm_not_found", "no swarm for session"))?;
            // Empty visible_channels signals Coordinator (all channels in swarm).
            // Multi-channel coordinator notice withdrawal runs atomically inside
            // read_swarm_messages only when EVERY covered channel cursor is caught up.
            store
                .read_swarm_messages(
                    &swarm.swarm_id,
                    COORDINATOR_PARTICIPANT_ID,
                    &[],
                    ch_filter,
                    req.since,
                    limit,
                    !req.peek,
                    now_ms(),
                )
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))
        }
        SwarmActor::Worker { member, swarm, .. } => {
            if let Some(ch) = ch_filter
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
                    ch_filter,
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

/// Read the latest `limit` board messages in chronological order for the Owner
/// Tasks Pane UI (`tail: true`, never advances Coordinator cursors).
pub async fn owner_read_messages_tail(
    state: &AppState,
    coordinator_session_id: &str,
    channel: Option<&str>,
    limit: Option<i64>,
) -> Result<ReadSwarmMessagesOutcome, SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let swarm = store
        .latest_swarm_for_coordinator(coordinator_session_id)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        .ok_or_else(|| SwarmError::new("swarm_not_found", "no swarm for session"))?;
    let ch_filter = channel.map(str::trim).filter(|s| !s.is_empty());
    let bounded = limit.unwrap_or(100).clamp(1, 100);
    store
        .read_swarm_messages_tail(&swarm.swarm_id, ch_filter, bounded)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))
}

/// Claim the next pending task from the Swarm task queue (Coordinator or Worker)
/// atomically with `swarm_operations` idempotency.
/// Workers may only claim tasks in their subscribed channels.
pub async fn swarm_claim(
    state: &Arc<AppState>,
    caller_session_id: &str,
    channel: Option<&str>,
    op: Option<(&str, &str)>,
) -> Result<(Option<SwarmTaskRecord>, bool), SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let ch_filter = channel.map(str::trim).filter(|s| !s.is_empty());
    let (swarm_id, coord_id, actor_id, actor_name, visible_channels) =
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
                    Vec::new(),
                )
            }
            SwarmActor::Worker { member, swarm, .. } => {
                if let Some(ch) = ch_filter
                    && !member.channels.iter().any(|c| c == ch)
                {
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
                    member.channels,
                )
            }
        };
    let store_op = op.map(|(op_id, args_hash)| (caller_session_id, op_id, args_hash));
    match store
        .claim_next_swarm_task(
            &swarm_id,
            &actor_id,
            &actor_name,
            &visible_channels,
            ch_filter,
            store_op,
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
    {
        ClaimSwarmTaskOutcome::Claimed(task) => {
            state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
            Ok((Some(task), false))
        }
        ClaimSwarmTaskOutcome::Replayed(task) => Ok((task, true)),
        ClaimSwarmTaskOutcome::NoTask => Ok((None, false)),
        ClaimSwarmTaskOutcome::Conflict => Err(SwarmError::new(
            "operation_conflict",
            "operation id used with different action or arguments",
        )),
    }
}

/// Mark a claimed task completed atomically with `swarm_operations` idempotency
/// and post a system completion note waking coordinator.
pub async fn swarm_complete_task(
    state: &Arc<AppState>,
    caller_session_id: &str,
    task_id: &str,
    summary: &str,
    op: Option<(&str, &str)>,
) -> Result<(SwarmTaskRecord, SwarmMessageRecord, bool), SwarmError> {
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
    let store_op = op.map(|(op_id, args_hash)| (caller_session_id, op_id, args_hash));
    match store
        .complete_swarm_task(
            &swarm_id,
            task_id.trim(),
            &actor_id,
            &actor_name,
            summary,
            store_op,
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
    {
        CompleteSwarmTaskOutcome::Completed { task, message } => {
            state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
            if actor_id != COORDINATOR_PARTICIPANT_ID {
                let st = Arc::clone(state);
                let sw_id = swarm_id;
                tokio::spawn(async move {
                    try_wake_coordinator(&st, &sw_id).await;
                });
            }
            Ok((task, message, false))
        }
        CompleteSwarmTaskOutcome::Replayed { task, message } => Ok((task, message, true)),
        CompleteSwarmTaskOutcome::Conflict => Err(SwarmError::new(
            "operation_conflict",
            "operation id used with different action or arguments",
        )),
        CompleteSwarmTaskOutcome::NotCompletable => Err(SwarmError::new(
            "task_not_completable",
            "task not found, not in_progress, or not claimed by caller",
        )),
    }
}
