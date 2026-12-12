use std::sync::OnceLock;

use anyhow::{Result, ensure};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::json;

use super::super::super::{EvalFact, EvalLane, Family};

#[derive(Deserialize)]
struct PriceTable {
    price: Vec<Price>,
}

#[derive(Deserialize)]
struct Price {
    provider: String,
    model: String,
    input: Rate,
    cache_read: Rate,
    cache_write_5m: Rate,
    cache_write_1h: Rate,
    output: Rate,
    reasoning: Rate,
    effective_from: NaiveDate,
}

const RATE_SCALE: i128 = 1_000_000;

#[derive(Deserialize)]
#[serde(try_from = "String")]
struct Rate(i128);

impl TryFrom<String> for Rate {
    type Error = anyhow::Error;

    fn try_from(value: String) -> Result<Self> {
        let (whole, fraction) = value.split_once('.').unwrap_or((&value, ""));
        ensure!(
            fraction.len() <= 6 && fraction.bytes().all(|digit| digit.is_ascii_digit()),
            "eval price requires at most six decimal places",
        );
        let whole = i128::from(whole.parse::<u32>()?);
        let fraction = i128::from(format!("{fraction:0<6}").parse::<u32>()?);
        Ok(Self(whole * RATE_SCALE + fraction))
    }
}

static TABLE: OnceLock<PriceTable> = OnceLock::new();

fn glob_matches(pattern: &str, model: &str) -> bool {
    let Some((prefix, remaining_pattern)) = pattern.split_once('*') else {
        return pattern == model;
    };
    let (middle, suffix) = remaining_pattern
        .rsplit_once('*')
        .unwrap_or(("", remaining_pattern));
    let Some(mut remaining_model) = model
        .strip_prefix(prefix)
        .and_then(|rest| rest.strip_suffix(suffix))
    else {
        return false;
    };
    for segment in middle.split('*').filter(|segment| !segment.is_empty()) {
        let Some((_, rest)) = remaining_model.split_once(segment) else {
            return false;
        };
        remaining_model = rest;
    }
    true
}

fn lookup(provider: &str, model: &str, at_ms: i64) -> (&'static str, Option<&'static Price>) {
    let provider = match provider {
        "claude-deepseek" | "codex-deepseek" | "deepseek-harness" => "deepseek",
        provider => provider,
    };
    let model = model.to_ascii_lowercase();
    let table = TABLE.get_or_init(|| {
        toml::from_str(include_str!("../../../../../models/prices.toml"))
            .expect("checked-in eval prices must decode")
    });
    let mut prices = table
        .price
        .iter()
        .filter(|price| price.provider == provider)
        .peekable();
    if prices.peek().is_none() {
        return ("unknown_provider", None);
    }
    let date = DateTime::<Utc>::from_timestamp_millis(at_ms).map(|at| at.date_naive());
    let price = prices
        .filter(|price| {
            date.is_some_and(|date| price.effective_from <= date)
                && glob_matches(&price.model, &model)
        })
        .max_by_key(|price| {
            (
                price.model == model,
                price.model.len(),
                price.effective_from,
            )
        });
    if price.is_some() {
        ("priced", price)
    } else {
        ("unknown_model", None)
    }
}

impl Price {
    // One USD per million tokens equals one microdollar per token.
    // Reasoning is carried separately for analysis and included in output.
    fn estimate(&self, fact: &EvalFact) -> Option<i64> {
        let m = &fact.measures;
        let output = *m.get("output")?;
        let read = m.get("cache_read").copied().unwrap_or(0);
        let short = m.get("cache_write_5m").copied().unwrap_or(0);
        let long = m.get("cache_write_1h").copied().unwrap_or(0);
        let write = m
            .get("cache_write")
            .copied()
            .unwrap_or(short.saturating_add(long));
        let fresh = m.get("uncached_input").copied().or_else(|| {
            m.get("input")
                .map(|input| input.saturating_sub(read).saturating_sub(write))
        })?;
        // Unclassified cache writes use the short-window list rate.
        let short = write.saturating_sub(long).max(short);
        let reasoning = m.get("reasoning").copied().unwrap_or(0).min(output);
        let total = [
            (fresh, &self.input),
            (read, &self.cache_read),
            (short, &self.cache_write_5m),
            (long, &self.cache_write_1h),
            (output - reasoning, &self.output),
            (reasoning, &self.reasoning),
        ]
        .into_iter()
        .map(|(tokens, rate)| i128::from(tokens) * rate.0)
        .sum::<i128>();
        i64::try_from((total + RATE_SCALE / 2) / RATE_SCALE).ok()
    }
}

pub fn cost(fact: &EvalFact) -> Result<EvalFact> {
    let mut cost = EvalFact::new(
        Family::Cost,
        EvalLane::Projector,
        fact.observed_at_ms,
        &(&fact.fact_id,),
    )?;
    cost.envelope = fact.envelope.clone();
    let (status, price) = lookup(
        fact.envelope.provider.as_deref().unwrap_or_default(),
        fact.envelope.model.as_deref().unwrap_or_default(),
        fact.observed_at_ms,
    );
    let grain = if fact.family == Family::Turn {
        "turn"
    } else {
        "request"
    };
    cost.dims.insert("grain".into(), json!(grain));
    cost.dims.insert("price_status".into(), json!(status));
    if let Some(micros) = price.and_then(|price| price.estimate(fact)) {
        cost.measures.insert("usd_micros".into(), micros);
    }
    Ok(cost)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn price_lookup_handles_globs_and_unknowns() {
        let now = NaiveDate::from_ymd_opt(2026, 12, 11)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_utc()
            .timestamp_millis();
        let (status, row) = lookup("claude-code", "claude-opus-5-5-20261211", now);
        assert_eq!(status, "priced");
        let price = row.unwrap();
        assert_eq!(price.input.0, 4_000_000);
        assert!(glob_matches(
            "claude-*-5-*-preview",
            "claude-opus-5-5-preview"
        ));
        assert!(!glob_matches(
            "claude-*-5-*-preview",
            "claude-opus-4-6-preview"
        ));
        assert_eq!(lookup("claude-code", "private", now).0, "unknown_model");
        assert_eq!(
            lookup("private", "claude-opus-5-5", now).0,
            "unknown_provider"
        );
        assert_eq!(
            lookup("claude-code", "claude-opus-5-5", 0).0,
            "unknown_model"
        );

        let mut fact =
            EvalFact::new(Family::LlmRequest, EvalLane::Projector, now, &("request",)).unwrap();
        fact.envelope.provider = Some("claude-code".into());
        fact.envelope.model = Some("claude-opus-5-5".into());
        fact.measures.extend([
            ("input".into(), 100),
            ("uncached_input".into(), 20),
            ("cache_read".into(), 50),
            ("cache_write".into(), 30),
            ("cache_write_5m".into(), 10),
            ("cache_write_1h".into(), 20),
            ("output".into(), 10),
            ("reasoning".into(), 6),
        ]);
        assert_eq!(cost(&fact).unwrap().measures["usd_micros"], 500);
    }
}
