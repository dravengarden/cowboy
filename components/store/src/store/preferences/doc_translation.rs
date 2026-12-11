//! Account-level preferences for optional English-to-Chinese document
//! translation and comparison reading.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const DOC_TRANSLATION_SCOPE: &str = "doc_translation";

pub const ALLOWED_MODES: &[&str] = &["en", "bilingual", "zh"];
pub const ALLOWED_PROVIDERS: &[&str] =
    &["codex", "openai", "deepseek", "gemini", "openai-compatible"];
pub const ALLOWED_EFFORTS: &[&str] = &["none", "low", "medium"];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct DocTranslationPreferences {
    pub enabled: bool,
    pub default_mode: String,
    pub target_lang: String,
    pub provider: String,
    pub model: String,
    pub reasoning_effort: String,
    pub base_url: Option<String>,
    /// The Codex route's named account; `None` follows the owner's Codex
    /// default account at request time.
    pub account_id: Option<String>,
    /// The Codex route's pinned Machine; `None` places automatically.
    pub machine_id: Option<String>,
}

impl Default for DocTranslationPreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            default_mode: "en".to_owned(),
            target_lang: "zh-CN".to_owned(),
            provider: "codex".to_owned(),
            model: "gpt-6-luna".to_owned(),
            // Probe-verified against codex-cli 0.172.0: gpt-6-luna on Codex
            // subscription supports low..max (not none).
            reasoning_effort: "low".to_owned(),
            base_url: None,
            account_id: None,
            machine_id: None,
        }
    }
}

impl DocTranslationPreferences {
    pub fn from_value(value: &Value) -> Self {
        let mut prefs = Self::default();
        let Some(obj) = value.as_object() else {
            return prefs;
        };
        if let Some(enabled) = obj.get("enabled").and_then(Value::as_bool) {
            prefs.enabled = enabled;
        }
        if let Some(mode) = obj
            .get("default_mode")
            .and_then(Value::as_str)
            .filter(|m| ALLOWED_MODES.contains(m))
        {
            mode.clone_into(&mut prefs.default_mode);
        }
        if let Some(lang) = obj
            .get("target_lang")
            .and_then(Value::as_str)
            .filter(|l| valid_lang(l))
        {
            lang.clone_into(&mut prefs.target_lang);
        }
        if let Some(provider) = obj
            .get("provider")
            .and_then(Value::as_str)
            .filter(|p| ALLOWED_PROVIDERS.contains(p))
        {
            provider.clone_into(&mut prefs.provider);
        }
        if let Some(model) = obj
            .get("model")
            .and_then(Value::as_str)
            .filter(|m| valid_model(m))
        {
            model.clone_into(&mut prefs.model);
        }
        if let Some(effort) = obj
            .get("reasoning_effort")
            .and_then(Value::as_str)
            .filter(|e| ALLOWED_EFFORTS.contains(e))
        {
            effort.clone_into(&mut prefs.reasoning_effort);
        }
        if let Some(raw) = obj.get("base_url") {
            prefs.base_url = raw
                .as_str()
                .filter(|u| valid_base_url(u))
                .map(str::to_owned);
        }
        prefs.account_id = obj
            .get("account_id")
            .and_then(Value::as_str)
            .filter(|id| valid_account_id(id))
            .map(str::to_owned);
        prefs.machine_id = obj
            .get("machine_id")
            .and_then(Value::as_str)
            .filter(|id| valid_machine_id(id))
            .map(str::to_owned);
        prefs
    }
}

pub fn default_values() -> Value {
    serde_json::to_value(DocTranslationPreferences::default()).unwrap_or_else(|_| json!({}))
}

pub fn schema_entry() -> Value {
    json!({
        "storage": "database",
        "ownership": "current_user",
        "fields": {
            "enabled": {"type": "boolean", "default": false},
            "default_mode": {"type": "enum", "values": ALLOWED_MODES, "default": "en"},
            "target_lang": {"type": "string", "default": "zh-CN", "pattern": "^[A-Za-z0-9-]{2,32}$"},
            "provider": {"type": "enum", "values": ALLOWED_PROVIDERS, "default": "codex"},
            "model": {"type": "string", "default": "gpt-6-luna", "max_len": 128},
            "reasoning_effort": {"type": "enum", "values": ALLOWED_EFFORTS, "default": "low"},
            "base_url": {"type": "nullable_url", "default": null, "meaning": "Optional HTTPS or loopback base URL for openai-compatible endpoints"},
            "account_id": {"type": "nullable_account_id", "default": null, "meaning": "Codex route: one of the owner's named Codex accounts; null follows the owner's Codex default account at request time"},
            "machine_id": {"type": "nullable_machine_id", "default": null, "meaning": "Codex route: an enrolled Machine to translate on (no failover); null places automatically by doc_translation.machine_order"}
        },
        "write": "person_only",
        "semantics": "Optional read-only English-to-Chinese spec/document translation and comparison mode. English in Git always remains the canonical source of truth. The default codex route uses gpt-6-luna at effort low on the owner's named Codex account, executed on a Machine in that account's vault replica scope; it never redeems a refresh token, and an expired credential degrades with sign_in_required naming the account. API-key routes (openai, deepseek, gemini, openai-compatible) remain selectable. Only the owner edits this scope (agents receive owner_only_preference). Clear cached blocks via DELETE /api/doc-translation/cache."
    })
}

/// A named account ID: a lowercase UUID, never the legacy `default`.
fn valid_account_id(id: &str) -> bool {
    id.len() == 36
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
}

fn valid_machine_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
}

fn valid_lang(lang: &str) -> bool {
    (2..=32).contains(&lang.len()) && lang.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn valid_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 128
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:/".contains(&b))
}

fn valid_base_url(url: &str) -> bool {
    !url.is_empty()
        && url.len() <= 512
        && !url
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        && (url.starts_with("https://")
            || url.starts_with("http://127.0.0.1")
            || url.starts_with("http://localhost"))
}

pub fn valid_field(key: &str, value: &Value) -> bool {
    match key {
        "enabled" => value.is_boolean(),
        "default_mode" => value
            .as_str()
            .is_some_and(|mode| ALLOWED_MODES.contains(&mode)),
        "target_lang" => value.as_str().is_some_and(valid_lang),
        "provider" => value
            .as_str()
            .is_some_and(|provider| ALLOWED_PROVIDERS.contains(&provider)),
        "model" => value.as_str().is_some_and(valid_model),
        "reasoning_effort" => value
            .as_str()
            .is_some_and(|effort| ALLOWED_EFFORTS.contains(&effort)),
        "base_url" => value.is_null() || value.as_str().is_some_and(valid_base_url),
        "account_id" => value.is_null() || value.as_str().is_some_and(valid_account_id),
        "machine_id" => value.is_null() || value.as_str().is_some_and(valid_machine_id),
        _ => false,
    }
}
