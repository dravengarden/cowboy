//! Route identity and content-addressed cache key derivation for verified
//! document translations.

use crate::store::preferences::DocTranslationPreferences;
use sha2::{Digest, Sha256};

pub const PROMPT_VER: &str = "v1";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RouteIdentity {
    pub provider_kind: String,
    pub base_url: String,
    pub model: String,
    pub reasoning_effort: String,
}

impl RouteIdentity {
    pub fn from_preferences(prefs: &DocTranslationPreferences) -> Self {
        let base_url = prefs
            .base_url
            .clone()
            .unwrap_or_else(|| default_base_url(&prefs.provider).to_owned());
        // Codex subscription gpt-6-luna does not accept "none" (probe-verified
        // on codex-cli 0.172.0); normalize to "low" on the codex route.
        let reasoning_effort = if prefs.provider == "codex" && prefs.reasoning_effort == "none" {
            "low".to_owned()
        } else {
            prefs.reasoning_effort.clone()
        };
        Self {
            provider_kind: prefs.provider.clone(),
            base_url,
            model: prefs.model.clone(),
            reasoning_effort,
        }
    }

    pub fn route_hash(&self) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.provider_kind.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.base_url.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.model.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.reasoning_effort.as_bytes());
        format!("sha256:{}", hex_lower(&hasher.finalize()))
    }

    pub fn cache_key(&self, block_md: &str, target_lang: &str) -> String {
        let route_hash = self.route_hash();
        let mut hasher = Sha256::new();
        hasher.update(block_md.as_bytes());
        hasher.update(b"\0");
        hasher.update(target_lang.as_bytes());
        hasher.update(b"\0");
        hasher.update(PROMPT_VER.as_bytes());
        hasher.update(b"\0");
        hasher.update(route_hash.as_bytes());
        format!("sha256:{}", hex_lower(&hasher.finalize()))
    }

    pub fn provider_model_label(&self) -> String {
        format!(
            "{}/{}:{}",
            self.provider_kind, self.model, self.reasoning_effort
        )
    }

    pub fn account_bucket(&self) -> String {
        format!("{}:{}", self.provider_kind, self.base_url)
    }
}

pub fn default_base_url(provider: &str) -> &'static str {
    match provider {
        "codex" => "codex://subscription",
        "openai" => "https://api.openai.com/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        "gemini" => "https://generativelanguage.googleapis.com/v1beta/openai",
        _ => "custom://unset",
    }
}

pub fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}
