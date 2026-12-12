//! Declarative Evals contracts. The Controller validates references against
//! its fact schemas when selecting a pack.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Number, Value};

pub const EVAL_METRIC_PACK_SCHEMA: &str = "matrix.eval_metric_pack/v1";
pub const EVAL_METRIC_REGISTRY_API: u16 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalMetricPack {
    pub schema: String,
    pub registry_api: u16,
    pub metrics: Vec<EvalMetricDeclaration>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalMetricDeclaration {
    pub id: String,
    pub version: u32,
    pub title: String,
    pub description: String,
    pub domain: String,
    pub role: EvalMetricRole,
    pub statistic: EvalMetricStatistic,
    pub numerator: EvalMetricTerm,
    pub denominator: Option<EvalMetricTerm>,
    pub quantile: Option<Number>,
    pub unit: EvalMetricUnit,
    pub direction: EvalMetricDirection,
    pub population: EvalMetricPopulation,
    pub strata: Vec<String>,
    pub min_units: u32,
    pub guardrail: Option<EvalMetricGuardrail>,
    pub lifecycle: EvalMetricLifecycle,
    pub owner: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalMetricTerm {
    pub family: String,
    #[serde(rename = "where")]
    pub conditions: BTreeMap<String, Vec<Value>>,
    #[serde(
        default,
        deserialize_with = "selected_term",
        skip_serializing_if = "Option::is_none"
    )]
    pub sum: Option<Vec<String>>,
    #[serde(
        default,
        deserialize_with = "selected_term",
        skip_serializing_if = "Option::is_none"
    )]
    pub count: Option<String>,
}

fn selected_term<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalMetricPopulation {
    pub session_origin: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalMetricGuardrail {
    pub threshold: Number,
    pub breach: EvalMetricBreach,
}

macro_rules! vocabulary {
    ($name:ident { $($variant:ident),+ }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($variant),+ }
    };
}

vocabulary!(EvalMetricRole {
    Driver,
    Guardrail,
    Diagnostic
});
vocabulary!(EvalMetricStatistic {
    Proportion,
    Ratio,
    MeanPerUnit,
    Quantile
});
vocabulary!(EvalMetricUnit {
    Ratio,
    Percent,
    Tokens,
    Ms,
    Bytes,
    Usd,
    Count
});
vocabulary!(EvalMetricDirection {
    HigherIsBetter,
    LowerIsBetter,
    Neutral
});
vocabulary!(EvalMetricLifecycle {
    Incubating,
    Active,
    Deprecated,
    Retired
});
vocabulary!(EvalMetricBreach { Above, Below });

impl EvalMetricPack {
    /// Check the package format independent of the Controller's fact schemas.
    ///
    /// # Errors
    /// Returns the first malformed declaration or unsupported contract field.
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.schema == EVAL_METRIC_PACK_SCHEMA && self.registry_api == EVAL_METRIC_REGISTRY_API,
            "unsupported eval metric pack contract"
        );
        let mut ids = BTreeSet::new();
        for metric in &self.metrics {
            ensure!(
                ids.insert(&metric.id),
                "duplicate eval metric id {}",
                metric.id
            );
            metric
                .validate()
                .with_context(|| format!("metric {}", metric.id))?;
        }
        Ok(())
    }
}

impl EvalMetricDeclaration {
    fn validate(&self) -> Result<()> {
        ensure!(
            (1..=48).contains(&self.id.len())
                && self
                    .id
                    .bytes()
                    .all(|b| domain_char(b) || b.is_ascii_digit()),
            "invalid eval metric id"
        );
        ensure!(
            (1..=24).contains(&self.domain.len()) && self.domain.bytes().all(domain_char),
            "invalid eval metric domain"
        );
        ensure!(self.version > 0, "invalid eval metric version");
        let ratio = matches!(
            self.statistic,
            EvalMetricStatistic::Proportion | EvalMetricStatistic::Ratio
        );
        ensure!(self.denominator.is_some() == ratio, "invalid denominator");
        if self.statistic == EvalMetricStatistic::Quantile {
            ensure!(
                self.quantile
                    .as_ref()
                    .and_then(Number::as_f64)
                    .is_some_and(|q| q > 0.0 && q < 1.0),
                "quantile must be in (0,1)"
            );
        } else {
            ensure!(self.quantile.is_none(), "unexpected quantile");
        }
        ensure!(
            self.guardrail.is_none() || self.role == EvalMetricRole::Guardrail,
            "guardrail threshold requires the guardrail role"
        );
        self.numerator.validate()?;
        if let Some(term) = &self.denominator {
            term.validate()?;
        }
        Ok(())
    }
}

impl EvalMetricTerm {
    fn validate(&self) -> Result<()> {
        match (&self.sum, &self.count) {
            (Some(measures), None) => ensure!(
                !measures.is_empty()
                    && measures.iter().collect::<BTreeSet<_>>().len() == measures.len(),
                "sum requires distinct measures"
            ),
            (None, Some(_)) => {}
            _ => anyhow::bail!("term requires exactly one of sum or count"),
        }
        ensure!(
            self.conditions.values().all(|values| !values.is_empty()),
            "where values must be non-empty"
        );
        Ok(())
    }
}

fn domain_char(byte: u8) -> bool {
    byte.is_ascii_lowercase() || byte == b'_'
}
