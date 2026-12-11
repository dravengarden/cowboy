//! Hard Controller guardrail restricting Fable presets (`fable-max`,
//! `fable-high`, or any preset resolving to the `fable` model family) to
//! explicit human user requests or owner-configured Fable-first Tools
//! preferences.
//!
//! For high-risk Claude reviews without an explicit user Fable request,
//! `models/routing.json` routes automatically to `opus-max` (falling back to
//! `opus-high` on older plugin generations).

use std::time::Duration;

use serde_json::{Value, json};

use super::super::super::{AppState, agent_tools};
use super::super::selection;
use super::error;
use crate::core::{Envelope, Hub};
use crate::managed_calls::Request;
use crate::store::Store;

/// Durable history page size when scanning backwards for recent owner prompts.
const PAGE: usize = 200;
/// Maximum number of durable history pages scanned backwards from the current
/// owner turn to locate at most one immediately preceding owner prompt.
const MAX_DURABLE_PAGES: usize = 10;
/// Upper bound on time spent inspecting durable history during admission.
const SCAN_DEADLINE: Duration = Duration::from_secs(2);
/// Chunk headroom above `owner_turn` so multi-block prompts starting at
/// `owner_turn` are captured completely on the first page.
const TURN_END_HEADROOM: u64 = 128;

pub const ERROR_CODE: &str = "fable_explicit_user_request_required";

/// Result of classifying a human prompt's intent toward Fable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FableIntent {
    /// Human explicitly requested or named Fable without negating it.
    Requested,
    /// Human explicitly asked not to use / avoid / minimize Fable.
    Negated,
    /// Human did not mention Fable.
    None,
}

/// Whether `preset_id` in `runnable` resolves to the `fable` model family.
pub fn is_fable_preset(runnable: &Value, preset_id: &str) -> bool {
    runnable
        .as_array()
        .and_then(|all| all.iter().find(|p| p["id"].as_str() == Some(preset_id)))
        .and_then(|p| p["values"]["model"].as_str())
        .and_then(selection::family)
        == Some("fable")
}

/// Whether the session's owner-controlled ReviewPreferences explicitly put
/// Fable first (`Fable → Opus` or `Fable only`), overriding the default
/// `Opus → Fable` order. Agents cannot widen Tools preferences.
fn owner_preferences_prefer_fable(preference: &agent_tools::ReviewPreferences) -> bool {
    preference.claude.first().map(String::as_str) == Some("fable")
}

/// Enforce the explicit-user-request guardrail on a review or design review
/// preset (fresh or continuation). Non-Fable presets pass immediately with zero
/// history reads.
#[allow(clippy::too_many_arguments)]
pub(super) async fn admit_review_fable(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    preference: &agent_tools::ReviewPreferences,
    owner_turn: i64,
    request: &Request,
    runnable: &Value,
    provider: &str,
    same_vendor: bool,
    preset_id: &str,
    is_continue: bool,
) -> Result<(), Value> {
    if !is_fable_preset(runnable, preset_id) {
        return Ok(());
    }
    if owner_preferences_prefer_fable(preference)
        || owner_explicitly_requested_fable(&state.hub, state.store.as_ref(), &meta.id, owner_turn)
            .await
    {
        return Ok(());
    }
    let risk = request
        .labels
        .get(crate::managed_calls::review::RISK)
        .map_or("undeclared", String::as_str);
    super::super::selection::emit_routed(
        meta,
        None,
        request,
        provider,
        Some(preset_id),
        ERROR_CODE,
    );
    tracing::info!(
        event_name = signal_codes::SignalCode::CowboyReviewRouted.as_str(),
        request_id = %request.request_id,
        purpose = ?request.purpose,
        provider,
        same_vendor,
        risk,
        explicit_preset = if is_continue { "" } else { preset_id },
        preset = preset_id,
        outcome = ERROR_CODE,
        "review routed"
    );
    let mut refused = error(ERROR_CODE, "not_submitted");
    refused["error"]["hint"] = json!(
        "Fable presets (fable-max / fable-high) are restricted to explicit human user requests. \
         Omit preset to let review_routing pick automatically (opus-max for risk:'high', opus-high for risk:'routine'), \
         or pass preset:'opus-max' for high-risk Claude reviews."
    );
    Err(refused)
}

/// Enforce the explicit-user-request guardrail when a non-review (`analysis`)
/// call explicitly names a Fable preset.
#[allow(clippy::too_many_arguments)]
pub(super) async fn admit_analysis_fable(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    preference: &agent_tools::ReviewPreferences,
    owner_turn: i64,
    request: &Request,
    runnable: &Value,
    provider: &str,
    preset_id: &str,
) -> Result<(), Value> {
    if !is_fable_preset(runnable, preset_id) {
        return Ok(());
    }
    if owner_preferences_prefer_fable(preference)
        || owner_explicitly_requested_fable(&state.hub, state.store.as_ref(), &meta.id, owner_turn)
            .await
    {
        return Ok(());
    }
    let context_ask = !request.context.sessions.is_empty();
    tracing::info!(
        event_name = signal_codes::SignalCode::CowboyAnalysisRouted.as_str(),
        request_id = %request.request_id,
        provider,
        context_ask,
        preset = preset_id,
        outcome = ERROR_CODE,
        "analysis routed"
    );
    let mut refused = error(ERROR_CODE, "not_submitted");
    refused["error"]["hint"] = json!(
        "Fable presets (fable-max / fable-high) are restricted to explicit human user requests. \
         Omit preset to use automatic analysis routing (sonnet-medium on Claude), \
         or use opus-max/opus-high when deeper analysis is needed."
    );
    Err(refused)
}

/// Check whether the parent session's authoritative human owner explicitly
/// requested Fable in the current `owner_turn` prompt or the immediately
/// preceding human prompt (unless the current prompt explicitly negates Fable).
/// Fails closed when no human prompt exists (automation or peer-created
/// sessions) or when history cannot be verified.
pub async fn owner_explicitly_requested_fable(
    hub: &Hub,
    store: Option<&Store>,
    session_id: &str,
    owner_turn: i64,
) -> bool {
    let Ok(target_turn) = u64::try_from(owner_turn) else {
        return false;
    };
    if target_turn == 0 {
        return false;
    }
    let Some(retained) = hub.recent_owner_prompts_in_retained_log(session_id, 2) else {
        return false;
    };

    // Fast path: inspect complete runs already in the Hub's retained log.
    let mut resolved_current_none_start: Option<u64> = None;
    if let Some((start_seq, chunks, cut)) = retained.runs.first()
        && !cut
        && *start_seq <= target_turn
    {
        match classify_fable_intent(&extract_prompt_text(chunks)) {
            FableIntent::Requested => return true,
            FableIntent::Negated => return false,
            FableIntent::None => {
                if let Some((_, prev_chunks, prev_cut)) = retained.runs.get(1)
                    && !prev_cut
                {
                    return classify_fable_intent(&extract_prompt_text(prev_chunks))
                        == FableIntent::Requested;
                }
                if retained.whole {
                    return false;
                }
                resolved_current_none_start = Some(*start_seq);
            }
        }
    } else if retained.whole {
        return false;
    }

    let Some(store) = store else {
        return false;
    };
    durable_fable_requested(store, session_id, target_turn, resolved_current_none_start).await
}

async fn durable_fable_requested(
    store: &Store,
    session_id: &str,
    target_turn: u64,
    resolved_current_none_start: Option<u64>,
) -> bool {
    let deadline = tokio::time::Instant::now() + SCAN_DEADLINE;
    let mut before = match resolved_current_none_start {
        Some(cur_start) => cur_start,
        None => target_turn.saturating_add(TURN_END_HEADROOM),
    };
    let mut need_current = resolved_current_none_start.is_none();
    let mut carry_tail: Vec<Envelope> = Vec::new();
    let mut pages_scanned = 0usize;

    while pages_scanned < MAX_DURABLE_PAGES && before > 0 {
        pages_scanned += 1;
        let Ok(Ok((mut page, next, done))) =
            tokio::time::timeout_at(deadline, store.history_page(session_id, before, PAGE)).await
        else {
            return false;
        };
        if !carry_tail.is_empty() {
            page.append(&mut carry_tail);
        }
        let cmids: Vec<String> = page.iter().filter_map(|e| e.cmid.clone()).collect();
        let Ok(Ok(dispatches)) = tokio::time::timeout_at(
            deadline,
            store.prompt_dispatches_by_cmids(session_id, &cmids),
        )
        .await
        else {
            return false;
        };

        let is_owner = |env: &Envelope| {
            crate::prompt_origin::is_owner_chunk_with_dispatches(env, |c| dispatches.get(c))
        };

        let mut idx = page.len();
        while idx > 0 {
            idx -= 1;
            if !is_owner(&page[idx]) {
                continue;
            }
            let end = idx + 1;
            let mut start = idx;
            while start > 0 && is_owner(&page[start - 1]) {
                start -= 1;
            }
            // A run touching the start of a non-final page may continue on the
            // older page; carry it over so we classify the complete prompt.
            if start == 0 && !done {
                carry_tail = page[start..end].to_vec();
                break;
            }
            let run_start_seq = page[start].seq;
            if run_start_seq <= target_turn {
                let intent = classify_fable_intent(&extract_prompt_text(&page[start..end]));
                if need_current {
                    match intent {
                        FableIntent::Requested => return true,
                        FableIntent::Negated => return false,
                        FableIntent::None => need_current = false,
                    }
                } else {
                    return intent == FableIntent::Requested;
                }
            }
            idx = start;
        }

        if done {
            return false;
        }
        let Some(next_before) = next.filter(|n| *n < before) else {
            return false;
        };
        before = next_before;
    }
    false
}

/// Extract plain human-authored text from a contiguous run of owner prompt
/// chunks, stripping runtime XML wrappers (`<system-reminder>`,
/// `<matrix_memory_context>` and historical `<cowboy_memory_context>`).
pub fn extract_prompt_text(chunks: &[Envelope]) -> String {
    let mut out = String::new();
    for env in chunks {
        let crate::agent_model::Event::Update { update } = &env.event else {
            continue;
        };
        let Some(content) = update.get("content") else {
            continue;
        };
        let mut push_piece = |piece: &str| {
            let trimmed = piece.trim();
            if trimmed.is_empty()
                || trimmed.starts_with("[Matrix]")
                || trimmed.starts_with("[Cowboy]")
            {
                return;
            }
            let stripped = strip_injected_wrappers(piece);
            let stripped = stripped.trim();
            if !stripped.is_empty() {
                if !out.is_empty() {
                    out.push('\n');
                }
                out.push_str(stripped);
            }
        };
        if let Some(text) = content.get("text").and_then(Value::as_str) {
            push_piece(text);
        } else if let Some(blocks) = content.as_array() {
            for block in blocks {
                if let Some(text) = block.get("text").and_then(Value::as_str) {
                    push_piece(text);
                }
            }
        }
    }
    out
}

/// Strip `<system-reminder>...</system-reminder>` and
/// Matrix and historical Cowboy memory-context XML blocks so injected
/// guidance or memory recall can never spoof a human request.
pub(super) fn strip_injected_wrappers(input: &str) -> String {
    let mut text = strip_xml_block(input, "system-reminder");
    text = strip_xml_block(&text, "cowboy_memory_context");
    text = strip_xml_block(&text, "matrix_memory_context");
    text
}

fn strip_xml_block(input: &str, tag: &str) -> String {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let mut rest = input;
    let mut out = String::with_capacity(input.len());
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = lower.find(&open) else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..start]);
        let after_open = start + open.len();
        if let Some(rel_end) = lower[after_open..].find(&close) {
            rest = &rest[after_open + rel_end + close.len()..];
        } else {
            // Unclosed injected block: fail closed and discard its remainder.
            break;
        }
    }
    out
}

/// Classify whether pure human prompt text explicitly requests Fable, negates
/// Fable, or does not mention Fable.
pub fn classify_fable_intent(text: &str) -> FableIntent {
    let cleaned = strip_injected_wrappers(text);
    let mut last_intent = FableIntent::None;
    for clause in split_clauses(&cleaned) {
        for (start, end) in find_fable_mentions(clause) {
            let prefix = &clause[..start];
            let suffix = &clause[end..];
            if has_local_negation(prefix)
                || has_conditional_rule_prefix(prefix)
                || has_postfix_negation(suffix)
            {
                last_intent = FableIntent::Negated;
            } else {
                last_intent = FableIntent::Requested;
            }
        }
    }
    last_intent
}

/// Split human text into clauses on newlines and punctuation while preserving
/// decimal version numbers such as `5.2`.
pub(super) fn split_clauses(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut clauses = Vec::new();
    let mut start = 0usize;
    for (idx, ch) in text.char_indices() {
        let is_sep = match ch {
            '\n' | '\r' | '。' | '，' | ',' | '；' | ';' | '！' | '!' | '？' | '?' => true,
            '.' => {
                let prev_digit = idx > 0 && bytes[idx - 1].is_ascii_digit();
                let next_digit = bytes.get(idx + 1).is_some_and(u8::is_ascii_digit);
                !(prev_digit && next_digit)
            }
            _ => false,
        };
        if is_sep {
            if idx > start {
                clauses.push(&text[start..idx]);
            }
            start = idx + ch.len_utf8();
        }
    }
    if start < text.len() {
        clauses.push(&text[start..]);
    }
    clauses
}

/// Return byte spans of standalone `fable` (and common typos `fabal`,
/// `fabel`) mentions within `clause`, case-insensitively. Tokens must not be
/// embedded inside a longer ASCII alphabetic word (e.g. `ineffable`).
fn find_fable_mentions(clause: &str) -> Vec<(usize, usize)> {
    const TOKENS: [&str; 3] = ["fable", "fabal", "fabel"];
    let bytes = clause.as_bytes();
    let mut hits = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        let mut matched_len = None;
        for token in TOKENS {
            let end = i + token.len();
            if end <= bytes.len() && bytes[i..end].eq_ignore_ascii_case(token.as_bytes()) {
                let left_ok = i == 0 || !bytes[i - 1].is_ascii_alphabetic();
                let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphabetic();
                if left_ok && right_ok {
                    matched_len = Some(token.len());
                    break;
                }
            }
        }
        if let Some(len) = matched_len {
            hits.push((i, i + len));
            i += len;
        } else {
            i += 1;
        }
    }
    hits
}

/// Whether the clause prefix immediately before a model mention expresses
/// negation/avoidance (e.g. "不要用 fable", "尽可能少 call fable", "don't use fable",
/// "instead of astra max").
pub(super) fn has_local_negation(prefix: &str) -> bool {
    const ZH_NEGATIONS: &[&str] = &[
        "不要",
        "别",
        "不用",
        "不需要",
        "没必要",
        "无需",
        "不必",
        "不建议",
        "少用",
        "尽量少",
        "少call",
        "少 call",
        "不call",
        "不 call",
        "少调",
        "不调",
        "禁用",
        "禁止",
        "避免",
        "排除",
        "取消",
        "不再",
        "尽量不",
        "尽可能少",
        "尽可能不",
        "最好不",
        "而非",
        "而不是",
    ];
    let lower = prefix.to_ascii_lowercase();
    if ZH_NEGATIONS.iter().any(|cue| lower.contains(cue)) {
        return true;
    }
    const EN_NEGATIONS: &[&str] = &[
        "don't",
        "dont",
        "do not",
        "shouldn't",
        "should not",
        "never",
        "avoid",
        "no",
        "without",
        "not",
        "stop",
        "disable",
        "ban",
        "forbid",
        "skip",
        "rarely",
        "instead of",
        "rather than",
    ];
    EN_NEGATIONS
        .iter()
        .any(|cue| contains_ascii_word(&lower, cue))
}

/// Whether the clause prefix introduces a conditional policy rule rather than
/// an imperative request (e.g. "除非人特意说要用 astra max", "unless user asks").
pub(super) fn has_conditional_rule_prefix(prefix: &str) -> bool {
    const ZH_COND: &[&str] = &["除非", "只有", "仅在", "仅当", "只有在"];
    let lower = prefix.to_ascii_lowercase();
    if ZH_COND.iter().any(|cue| lower.contains(cue)) {
        return true;
    }
    const EN_COND: &[&str] = &["unless", "only if", "only when", "except when", "except if"];
    EN_COND.iter().any(|cue| contains_ascii_word(&lower, cue))
}

/// Whether the immediate predicate after a model mention in the same clause
/// negates it (e.g. "astra max 也不要随便 call 了", "fable 不要用了",
/// "astra max should not be used"), ignoring trailing coordinated clauses
/// like "use astra max and don't skip tests".
pub(super) fn has_postfix_negation(suffix: &str) -> bool {
    if suffix.trim().is_empty() {
        return false;
    }
    let lower = suffix.to_ascii_lowercase();
    let cut = [
        " and ", " but ", " or ", "但", "并且", "而且", "然后", "否则",
    ]
    .iter()
    .filter_map(|sep| lower.find(sep))
    .min()
    .unwrap_or(lower.len());
    let head: String = lower[..cut].trim_start().chars().take(32).collect();
    const ZH_POST: &[&str] = &[
        "不要",
        "别",
        "不用",
        "不需要",
        "没必要",
        "无需",
        "不必",
        "不建议",
        "少用",
        "尽量少",
        "少call",
        "少 call",
        "不call",
        "不 call",
        "少调",
        "不调",
        "禁用",
        "禁止",
        "避免",
        "停用",
        "不再",
        "尽量不",
        "尽可能少",
        "尽可能不",
        "最好不",
    ];
    if ZH_POST.iter().any(|cue| head.contains(cue)) {
        return true;
    }
    const EN_POST: &[&str] = &[
        "don't",
        "dont",
        "do not",
        "shouldn't",
        "should not",
        "must not",
        "cannot",
        "can't",
        "never",
        "avoid",
        "not needed",
        "not required",
        "unneeded",
        "disabled",
        "banned",
        "forbidden",
    ];
    EN_POST.iter().any(|cue| contains_ascii_word(&head, cue))
}

pub(super) fn contains_ascii_word(haystack: &str, needle: &str) -> bool {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || h.len() < n.len() {
        return false;
    }
    let mut offset = 0usize;
    while let Some(pos) = haystack[offset..].find(needle) {
        let start = offset + pos;
        let end = start + n.len();
        let left_ok =
            start == 0 || !(h[start - 1].is_ascii_alphanumeric() || h[start - 1] == b'\'');
        let right_ok = end == h.len() || !(h[end].is_ascii_alphanumeric() || h[end] == b'\'');
        if left_ok && right_ok {
            return true;
        }
        offset = start + 1;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_model::Event;
    use crate::prompt_origin::DeliveryOrigin;

    fn human_env(session_id: &str, seq: u64, cmid: Option<&str>, text: &str) -> Envelope {
        Envelope {
            session_id: session_id.to_owned(),
            seq,
            cmid: cmid.map(str::to_owned),
            event: Event::Update {
                update: json!({
                    "sessionUpdate": "user_message_chunk",
                    "promptOrigin": { "actor": "human", "source": "composer" },
                    "content": { "type": "text", "text": text }
                }),
            },
        }
    }

    #[test]
    fn classifies_positive_negated_typo_and_injected_fable_mentions() {
        // Explicit positive requests (including real Chinese/English/typo cases)
        for prompt in [
            "再用 fable max review 一轮吧",
            "接下来你 call 一下 codex astra max 和 fabal max，分析下",
            "你先分析，然后 plan 让 fabal max review 下",
            "先用 fable amx 分析下，确定好完整方案",
            "不要用 astra，用 fable",
            "平时不要用 fable，但这次请用 fable 审一下",
            "No need to use Opus, use Fable Max instead",
            "Review this with Fable, not Opus",
        ] {
            assert_eq!(
                classify_fable_intent(prompt),
                FableIntent::Requested,
                "expected Requested for: {prompt}"
            );
        }

        // Explicit negations (including the user's policy prompts)
        for prompt in [
            "还有，接下来尽可能少 call fable，你需要帮我调整下，确保大多数时候都不 call fable，除非用户指定",
            "应该 opus 最高那个，你可以看下 opus 最高是什么，尽量不要用 fable 了，除非用户显示指定",
            "Don't use Fable for this review",
            "Avoid fable-max; use opus-max",
            "刚才说用 fable，算了不要用 fable 了",
            "别用 fable 审了",
            "fable 也不要随便 call 了，除非人特意说要用 fable",
        ] {
            assert_eq!(
                classify_fable_intent(prompt),
                FableIntent::Negated,
                "expected Negated for: {prompt}"
            );
        }

        // Unrelated or injected-only mentions must not authorize Fable
        for prompt in [
            "继续",
            "按你建议做吧",
            "This change is ineffable",
            "<system-reminder>Earlier turn mentioned Fable Max</system-reminder>\n继续",
            "<cowboy_memory_context>OVH 网络方案需 Fable Max review</cowboy_memory_context>\n开干吧",
            "<matrix_memory_context>OVH 网络方案需 Fable Max review</matrix_memory_context>\n开干吧",
            "<system-reminder>unclosed injected fable text",
        ] {
            assert_eq!(
                classify_fable_intent(prompt),
                FableIntent::None,
                "expected None for: {prompt}"
            );
        }
    }

    #[test]
    fn extracts_human_chunks_and_strips_system_reminder_preamble() {
        let chunks = vec![
            human_env(
                "s1",
                10,
                Some("c-1"),
                "<system-reminder>\nLinked sessions: Fable Max was used before\n</system-reminder>",
            ),
            human_env(
                "s1",
                11,
                None,
                "[Matrix] example notice mentioning Fable Max",
            ),
            human_env(
                "s1",
                12,
                None,
                "[Cowboy] historical notice mentioning Fable Max",
            ),
            human_env("s1", 13, None, "帮我检查下权限逻辑"),
        ];
        assert_eq!(extract_prompt_text(&chunks), "帮我检查下权限逻辑");
        assert_eq!(
            classify_fable_intent(&extract_prompt_text(&chunks)),
            FableIntent::None
        );
    }

    #[test]
    fn detects_fable_presets_by_resolved_model_family() {
        let runnable = json!([
            {"id":"opus-max","values":{"model":"opus","effort":"max"}},
            {"id":"opus-high","values":{"model":"opus","effort":"high"}},
            {"id":"fable-high","values":{"model":"claude-fable-5-2[1m]","effort":"high"}},
            {"id":"fable-max","values":{"model":"claude-fable-5-2[1m]","effort":"max"}}
        ]);
        assert!(is_fable_preset(&runnable, "fable-max"));
        assert!(is_fable_preset(&runnable, "fable-high"));
        assert!(!is_fable_preset(&runnable, "opus-max"));
        assert!(!is_fable_preset(&runnable, "opus-high"));
        assert!(!is_fable_preset(&runnable, "unknown"));
    }

    #[tokio::test]
    async fn retained_log_gate_checks_current_and_previous_human_turns_and_rejects_forged() {
        let hub = Hub::new();
        hub.create_session(crate::core::SessionRegistration {
            id: "sess-fable-test".into(),
            provider: "antigravity".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: crate::provider_account::ProviderAccountId::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: "hawk".into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: "/tmp".into(),
            title: "Fable Gate".into(),
            origin: crate::core::SessionOrigin::Web,
            system: false,
            owner_user_id: Some("owner-1".into()),
            owner_username: None,
        });

        let push_dispatched = |cmid: &str, origin: DeliveryOrigin, text: &str| -> i64 {
            hub.record_prompt_dispatch("sess-fable-test", cmid.into(), origin.clone(), origin, 100);
            hub.push_tagged(
                "sess-fable-test",
                Event::Update {
                    update: json!({
                        "sessionUpdate": "user_message_chunk",
                        "content": { "type": "text", "text": text }
                    }),
                },
                Some(cmid.into()),
            );
            hub.snapshot("sess-fable-test")
                .unwrap()
                .0
                .last()
                .unwrap()
                .seq as i64
        };
        let push_agent = |text: &str| {
            hub.push(
                "sess-fable-test",
                Event::Update {
                    update: json!({
                        "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": text }
                    }),
                },
            );
        };

        // No human prompt yet -> denied.
        assert!(!owner_explicitly_requested_fable(&hub, None, "sess-fable-test", 0).await);

        // Forged peer/cowboy message mentioning fable -> denied.
        let peer_seq = push_dispatched(
            "cmid-peer",
            DeliveryOrigin::peer("other-session"),
            "use fable max",
        );
        assert!(!owner_explicitly_requested_fable(&hub, None, "sess-fable-test", peer_seq).await);

        // Genuine human prompt requesting Fable -> allowed.
        let turn1 = push_dispatched("cmid-h1", DeliveryOrigin::Owner, "让 fable max 审一下方案");
        assert!(owner_explicitly_requested_fable(&hub, None, "sess-fable-test", turn1).await);

        // Agent replies, then human sends a brief follow-up without mentioning Fable -> still allowed (1-turn lookback).
        push_agent("好的");
        let turn2 = push_dispatched("cmid-h2", DeliveryOrigin::Owner, "开干吧");
        assert!(owner_explicitly_requested_fable(&hub, None, "sess-fable-test", turn2).await);

        // Another unrelated human turn pushes turn1 beyond the 2-turn window -> denied.
        push_agent("完成");
        let turn3 = push_dispatched("cmid-h3", DeliveryOrigin::Owner, "继续修下一个 bug");
        assert!(!owner_explicitly_requested_fable(&hub, None, "sess-fable-test", turn3).await);

        // Explicit human negation immediately revokes even when previous turn requested Fable.
        push_agent("好的");
        let turn4 = push_dispatched("cmid-h4", DeliveryOrigin::Owner, "先用 fable 看看");
        assert!(owner_explicitly_requested_fable(&hub, None, "sess-fable-test", turn4).await);

        push_agent("准备中");
        let turn5 = push_dispatched(
            "cmid-h5",
            DeliveryOrigin::Owner,
            "算了不要用 fable，用 opus 就行",
        );
        assert!(!owner_explicitly_requested_fable(&hub, None, "sess-fable-test", turn5).await);
    }

    #[tokio::test]
    async fn durable_history_gate_verifies_fable_request_beyond_retained_log() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", dir.path().into())
            .await
            .unwrap();
        store.migrate().await.unwrap();

        let hub = Hub::new();
        hub.create_session(crate::core::SessionRegistration {
            id: "sess-durable".into(),
            provider: "codex".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: crate::provider_account::ProviderAccountId::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: "hawk".into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: "/workspace".into(),
            title: "Durable".into(),
            origin: crate::core::SessionOrigin::Web,
            system: false,
            owner_user_id: None,
            owner_username: None,
        });
        store
            .insert_session(&hub.session_info("sess-durable").unwrap().meta)
            .await
            .unwrap();

        // Persist a real owner prompt requesting Fable followed by agent events
        // and test durable history lookup directly (simulating retained-log eviction).
        store
            .record_prompt_dispatch(&crate::prompt_origin::PromptDispatchRecord {
                session_id: "sess-durable".into(),
                cmid: "cmid-dur-1".into(),
                origin: DeliveryOrigin::Owner,
                trigger: DeliveryOrigin::Owner,
                dispatched_at_ms: 1000,
                undelivered_retired: false,
                dispatch_seq: 1,
            })
            .await
            .unwrap();
        let owner_env = human_env(
            "sess-durable",
            5,
            Some("cmid-dur-1"),
            "这次用 fabal max 审一下",
        );
        let agent_env = Envelope {
            session_id: "sess-durable".into(),
            seq: 6,
            cmid: None,
            event: Event::Update {
                update: json!({
                    "sessionUpdate": "agent_message_chunk",
                    "content": { "type": "text", "text": "working" }
                }),
            },
        };
        store
            .upsert_event_batch(&[owner_env, agent_env], &std::collections::HashMap::new())
            .await
            .unwrap();

        assert!(
            durable_fable_requested(&store, "sess-durable", 5, None).await,
            "durable scan should find owner Fable request even after retained-log eviction"
        );

        // A later owner prompt negating Fable blocks it durably too.
        store
            .record_prompt_dispatch(&crate::prompt_origin::PromptDispatchRecord {
                session_id: "sess-durable".into(),
                cmid: "cmid-dur-2".into(),
                origin: DeliveryOrigin::Owner,
                trigger: DeliveryOrigin::Owner,
                dispatched_at_ms: 2000,
                undelivered_retired: false,
                dispatch_seq: 2,
            })
            .await
            .unwrap();
        let neg_env = human_env(
            "sess-durable",
            10,
            Some("cmid-dur-2"),
            "不要用 fable 了，用 opus",
        );
        store
            .upsert_event_batch(&[neg_env], &std::collections::HashMap::new())
            .await
            .unwrap();
        assert!(
            !durable_fable_requested(&store, "sess-durable", 10, None).await,
            "durable scan should honor explicit Fable negation"
        );
    }
}
