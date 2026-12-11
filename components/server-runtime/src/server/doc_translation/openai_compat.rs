//! Pluggable OpenAI-compatible HTTP translation transport (OpenAI API key,
//! DeepSeek Flash non-thinking, Gemini OpenAI-compat, and custom endpoints).

use serde_json::{Value, json};
use std::time::Duration;

use super::prompt::{
    TRANSLATION_SYSTEM_PROMPT, estimate_tokens, format_batch_prompt, parse_translations_json,
};
use super::route::RouteIdentity;
use super::service::{BlockInput, TranslateError, UpstreamBatchResult};

const HTTP_TIMEOUT: Duration = Duration::from_secs(45);

fn resolve_api_key(provider_kind: &str) -> Option<String> {
    let candidates: &[&str] = match provider_kind {
        "openai" => &["COWBOY_DOC_TRANSLATION_API_KEY", "OPENAI_API_KEY"],
        "deepseek" => &["COWBOY_DOC_TRANSLATION_API_KEY", "DEEPSEEK_API_KEY"],
        "gemini" => &["COWBOY_DOC_TRANSLATION_API_KEY", "GEMINI_API_KEY"],
        _ => &["COWBOY_DOC_TRANSLATION_API_KEY", "OPENAI_API_KEY"],
    };
    candidates
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.trim().is_empty()))
}

pub async fn translate_via_openai_compat(
    route: &RouteIdentity,
    target_lang: &str,
    blocks: &[BlockInput],
) -> Result<UpstreamBatchResult, TranslateError> {
    let Some(api_key) = resolve_api_key(&route.provider_kind) else {
        return Err(TranslateError::MissingApiKey(route.provider_kind.clone()));
    };
    let endpoint = format!("{}/chat/completions", route.base_url.trim_end_matches('/'));
    translate_at(route, &endpoint, &api_key, target_lang, blocks).await
}

/// One chat-completions request to `endpoint` with `api_key`.
pub async fn translate_at(
    route: &RouteIdentity,
    endpoint: &str,
    api_key: &str,
    target_lang: &str,
    blocks: &[BlockInput],
) -> Result<UpstreamBatchResult, TranslateError> {
    let mut body = json!({
        "model": route.model,
        "temperature": 0,
        "response_format": { "type": "json_object" },
        "messages": [
            { "role": "system", "content": TRANSLATION_SYSTEM_PROMPT },
            { "role": "user", "content": format_batch_prompt(target_lang, blocks) }
        ]
    });
    if route.provider_kind == "openai" {
        body["reasoning_effort"] = json!(route.reasoning_effort);
    } else if route.provider_kind == "deepseek" {
        body["thinking"] = json!({ "type": "disabled" });
    }

    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| TranslateError::Upstream(format!("http client init failed: {e}")))?;

    let response = client
        .post(endpoint)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| TranslateError::Upstream(format!("translation request failed: {e}")))?;

    // An API key is never refreshed: a 401 means the configured key was
    // rejected, which only a new key fixes.
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(TranslateError::InvalidApiKey(route.provider_kind.clone()));
    }
    if !response.status().is_success() {
        let status = response.status();
        return Err(TranslateError::Upstream(format!(
            "translation provider returned HTTP {status}"
        )));
    }
    let payload: Value = response
        .json()
        .await
        .map_err(|e| TranslateError::Upstream(format!("invalid provider JSON: {e}")))?;
    let content = payload
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or_else(|| TranslateError::Upstream("missing message content".to_owned()))?;
    let translations = parse_translations_json(content)?;
    let tokens_used = payload
        .pointer("/usage/total_tokens")
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens(blocks, &translations));
    Ok(UpstreamBatchResult {
        translations,
        tokens_used,
        machine_id: None,
    })
}
