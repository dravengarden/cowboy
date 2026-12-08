use serde::{Deserialize, Serialize};

/// Native usage for exactly one prompt, retained with its turn-end event.
/// Input includes cache reads; reasoning is already included in output.
/// Missing cache evidence stays unknown rather than becoming zero.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct TurnUsage {
    pub total_tokens: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: Option<u64>,
    pub uncached_input_tokens: Option<u64>,
    pub cache_write_tokens: Option<u64>,
    pub reasoning_tokens: Option<u64>,
}

/// First-party providers whose ACP/gateway surfaces do not meter cache writes
/// (or default absent write counts to zero). Third-party ACP plugins and
/// `claude-code` are NOT listed here, so measured zero write counts are preserved.
pub const UNMETERED_ZERO_CACHE_WRITE_PROVIDERS: &[&str] = &[
    "codex",
    "antigravity",
    "claude-deepseek",
    "codex-deepseek",
    "deepseek-harness",
    "grok",
];

/// Whether `provider` genuinely reports `cache_write_tokens == 0` as a measured
/// zero (as Anthropic Messages and third-party metered ACP plugins do) rather
/// than defaulting an unsupported/absent write counter to zero.
#[must_use]
pub fn provider_reports_zero_cache_write_meaningfully(provider: &str) -> bool {
    !UNMETERED_ZERO_CACHE_WRITE_PROVIDERS.contains(&provider)
}

impl TurnUsage {
    /// ACP adapters report either disjoint fresh/read/write input counts or
    /// inclusive input. Require the reported totals to reconcile before
    /// projecting a common representation; never count reasoning twice.
    #[must_use]
    pub fn from_acp(usage: &agent_client_protocol::v1::schema::Usage) -> Option<Self> {
        let total = usage.total_tokens;
        let output = usage.output_tokens;
        let input = total.checked_sub(output)?;
        let read = usage.cached_read_tokens;
        let write = usage.cached_write_tokens;
        let disjoint = usage
            .input_tokens
            .checked_add(read.unwrap_or(0))?
            .checked_add(write.unwrap_or(0))?;
        if (usage.input_tokens != input && disjoint != input)
            || read.is_some_and(|tokens| tokens > input)
            || write.is_some_and(|tokens| tokens > input.saturating_sub(read.unwrap_or(0)))
            || usage.thought_tokens.is_some_and(|tokens| tokens > output)
            || total > 9_007_199_254_740_991
        {
            return None;
        }
        Some(Self {
            total_tokens: total,
            input_tokens: input,
            output_tokens: output,
            cached_input_tokens: read,
            uncached_input_tokens: read.map(|tokens| input - tokens),
            cache_write_tokens: write,
            reasoning_tokens: usage.thought_tokens,
        })
    }

    /// Provider-aware ACP usage projection: preserves positive `cache_write_tokens`
    /// for all providers, keeps `Some(0)` for providers with genuine write metering
    /// (`claude-code`), and normalizes unsupported zero-defaulted `cache_write_tokens`
    /// to `None` so downstream coverage metrics stay honest.
    #[must_use]
    pub fn from_acp_for_provider(
        provider: &str,
        usage: &agent_client_protocol::v1::schema::Usage,
    ) -> Option<Self> {
        let mut projected = Self::from_acp(usage)?;
        if projected.cache_write_tokens == Some(0)
            && !provider_reports_zero_cache_write_meaningfully(provider)
        {
            projected.cache_write_tokens = None;
        }
        Some(projected)
    }
}
