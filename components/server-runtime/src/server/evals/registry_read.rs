//! Read the declarations in one accepted activation snapshot.

use std::{collections::BTreeMap, ops::Bound, sync::Arc};

use axum::extract::Query;
use cowboy::analytical_query::{CURSOR_ERROR, decode_cursor, encode_cursor, filter_hash};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::server::{
    AppState, Extension, HeaderMap, IntoResponse, Json, ProductPrincipal, Response, State,
    StatusCode, Uri, header, require_admin_role,
};
use crate::server::{AuthenticatedProductRequest, Hub};
use crate::store::eval_facts::metric_registry::{RejectedPack, StratumVocabulary};

use super::registry::{MetricRegistry, PackGeneration, RegistryMetric, snapshot};

const QUERY_ERROR: &str = "expected cursor, limit (1..50), or detail (compact|full)";
const CURSOR_CHARS: usize = 1024;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Detail {
    #[default]
    Compact,
    Full,
}

impl Detail {
    const fn bytes(self) -> usize {
        match self {
            Self::Compact => 10 * 1024,
            Self::Full => 256 * 1024,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct RegistryQuery {
    cursor: Option<String>,
    limit: Option<usize>,
    detail: Detail,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    scope: u64,
    filters: u64,
    registry_digest: String,
    after: String,
}

fn scope(
    hub: &Hub,
    authenticated: Option<&ProductPrincipal>,
    headers: &HeaderMap,
) -> Result<u64, StatusCode> {
    if let Some(principal) = authenticated {
        return principal
            .can_reorder()
            .then(|| filter_hash(&("evals.registry", "product", &principal.user_id)))
            .ok_or(StatusCode::FORBIDDEN);
    }
    require_admin_role(hub, headers, crate::admin::AdminRole::Operator)
        .map(|principal| filter_hash(&("evals.registry", "admin", principal.account)))
}

pub async fn api_evals_registry(
    State(state): State<Arc<AppState>>,
    authenticated: Option<Extension<AuthenticatedProductRequest>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let authenticated = authenticated
        .as_ref()
        .map(|Extension(auth)| &auth.principal);
    let mut response = match scope(&state.hub, authenticated, &headers) {
        Ok(scope) => read(&state, &uri, scope),
        Err(status) => status.into_response(),
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

fn read(state: &AppState, uri: &Uri, scope: u64) -> Response {
    let Some(store) = &state.store else {
        return error(StatusCode::SERVICE_UNAVAILABLE, "store_unavailable");
    };
    if !store.evals_mode().enabled() {
        return error(StatusCode::CONFLICT, "evals_off");
    }
    let Ok(Query(query)) = Query::<RegistryQuery>::try_from_uri(uri) else {
        return error(StatusCode::BAD_REQUEST, QUERY_ERROR);
    };
    match page(&snapshot(state), query, scope) {
        Ok(bytes) => ([(header::CONTENT_TYPE, "application/json")], bytes).into_response(),
        Err(code) => error(StatusCode::BAD_REQUEST, code),
    }
}

fn error(status: StatusCode, code: &'static str) -> Response {
    (status, Json(json!({"error": code}))).into_response()
}

#[derive(Serialize)]
struct RegistryPage<'a> {
    schema: &'static str,
    resolved_query: ResolvedRegistryQuery<'a>,
    packs: Vec<&'a PackGeneration>,
    rejected: Vec<&'a RejectedPack>,
    metrics: Vec<&'a RegistryMetric>,
    strata: BTreeMap<&'a str, &'a StratumVocabulary>,
    next_cursor: Option<String>,
    omitted: BTreeMap<&'static str, usize>,
}

#[derive(Serialize)]
struct ResolvedRegistryQuery<'a> {
    registry_digest: &'a str,
    detail: Detail,
    limit: usize,
    as_of_ms: i64,
    packs: Vec<&'a PackGeneration>,
}

fn page(
    registry: &MetricRegistry,
    query: RegistryQuery,
    scope: u64,
) -> Result<Vec<u8>, &'static str> {
    let limit = query.limit.unwrap_or(20);
    if !(1..=50).contains(&limit) {
        return Err(QUERY_ERROR);
    }
    let filters = filter_hash(&(limit, query.detail));
    let cursor = query
        .cursor
        .as_deref()
        .map(|token| {
            let cursor: Cursor = decode_cursor(token, CURSOR_CHARS)?;
            if cursor.scope != scope
                || cursor.filters != filters
                || cursor.registry_digest != registry.digest
                || !registry.declarations().contains_key(&cursor.after)
            {
                return Err(CURSOR_ERROR);
            }
            Ok(cursor)
        })
        .transpose()?;
    let after = cursor.as_ref().map_or(Bound::Unbounded, |cursor| {
        Bound::Excluded(cursor.after.as_str())
    });
    let mut remaining = registry
        .declarations()
        .range::<str, _>((after, Bound::Unbounded));
    let metrics = remaining
        .by_ref()
        .take(limit)
        .map(|(_, metric)| metric)
        .collect();
    let more = remaining.next().is_some();
    let page = RegistryPage {
        schema: "matrix.evals.registry/v1",
        resolved_query: ResolvedRegistryQuery {
            registry_digest: &registry.digest,
            detail: query.detail,
            limit,
            as_of_ms: chrono::Utc::now().timestamp_millis(),
            packs: Vec::new(),
        },
        packs: registry.packs.values().collect(),
        rejected: registry.rejected.values().collect(),
        metrics,
        strata: registry
            .strata
            .iter()
            .map(|(key, value)| (key.as_str(), value))
            .collect(),
        next_cursor: None,
        omitted: BTreeMap::new(),
    };
    Ok(page.bounded_bytes(registry, scope, filters, more))
}

impl<'a> RegistryPage<'a> {
    fn bounded_bytes(
        mut self,
        registry: &'a MetricRegistry,
        scope: u64,
        filters: u64,
        mut more: bool,
    ) -> Vec<u8> {
        loop {
            let contributors: std::collections::BTreeSet<_> = self
                .metrics
                .iter()
                .map(|metric| metric.pack.as_str())
                .collect();
            self.resolved_query.packs =
                contributors.iter().map(|id| &registry.packs[*id]).collect();
            self.next_cursor = self.metrics.last().filter(|_| more).map(|metric| {
                encode_cursor(&Cursor {
                    scope,
                    filters,
                    registry_digest: registry.digest.clone(),
                    after: metric.declaration.id.clone(),
                })
            });
            let bytes = serde_json::to_vec(&self).expect("registry projection serializes");
            if bytes.len() <= self.resolved_query.detail.bytes() {
                return bytes;
            }
            // Retain at least one metric where possible so continuation advances.
            let field = if self.metrics.len() > 1 {
                self.metrics.pop();
                more = true;
                "metrics"
            } else if self.rejected.pop().is_some() {
                "rejected"
            } else if self.strata.pop_last().is_some() {
                "strata"
            } else if self.packs.pop().is_some() {
                "packs"
            } else {
                self.metrics
                    .pop()
                    .expect("empty registry page fits the byte cap");
                "metrics"
            };
            *self.omitted.entry(field).or_default() += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cowboy_plugin_sdk::EvalMetricPack;
    use serde_json::Value;

    fn registry(description_bytes: usize, generation_digest: &str) -> MetricRegistry {
        let metrics: Vec<_> = (0..5)
            .map(|index| {
                json!({
                    "id": format!("metric_{index}"),
                    "version": 1,
                    "title": "Turn duration",
                    "description": "a".repeat(description_bytes),
                    "domain": "test",
                    "role": "diagnostic",
                    "statistic": "mean_per_unit",
                    "numerator":{"family":"turn","sum":["duration_ms"],"where":{}},
                    "unit": "ms",
                    "direction": "neutral",
                    "population": {"session_origin": ["interactive"]},
                    "strata": ["provider", "execution_mode", "renewed"],
                    "min_units": 30,
                    "lifecycle": if index == 0 { "retired" } else { "active" },
                    "owner": "matrix"
                })
            })
            .collect();
        let pack: EvalMetricPack = serde_json::from_value(json!({
            "schema": "matrix.eval_metric_pack/v1",
            "registry_api": 1,
            "metrics": metrics,
        }))
        .unwrap();
        MetricRegistry::build([(
            PackGeneration {
                id: "evals-test".into(),
                version: "1.0.0".into(),
                generation_digest: generation_digest.into(),
            },
            &pack,
        )])
    }

    #[test]
    fn evals_registry_shape_and_paging() {
        let live = registry(3000, "first");
        let query = RegistryQuery::default();
        let first = page(&live, query, 1).unwrap();
        assert!(first.len() <= 10 * 1024);
        let first: Value = serde_json::from_slice(&first).unwrap();
        assert_eq!(first["schema"], "matrix.evals.registry/v1");
        assert_eq!(first["strata"]["provider"], "token");
        assert_eq!(first["strata"]["renewed"], json!(["false", "true"]));
        assert_eq!(first["packs"], first["resolved_query"]["packs"]);
        assert_eq!(first["packs"][0]["generation_digest"], "first");
        assert_eq!(first["resolved_query"]["registry_digest"], live.digest);
        assert_eq!(first["metrics"][0]["id"], "evals-test/metric_0");
        assert_eq!(first["metrics"][0]["pack"], "evals-test");
        assert_eq!(first["metrics"][0]["lifecycle"], "retired");
        assert!(live.metric("evals-test/metric_0").is_none());
        assert_eq!(live.metrics().count(), 4);
        let returned = first["metrics"].as_array().unwrap().len();
        assert_eq!(first["omitted"]["metrics"], 5 - returned);
        let cursor = first["next_cursor"].as_str().unwrap();
        assert_eq!(cursor_result(&live, cursor, 2, None), Err(CURSOR_ERROR));
        assert_eq!(cursor_result(&live, cursor, 1, Some(1)), Err(CURSOR_ERROR));
        assert_eq!(
            cursor_result(&registry(3000, "changed"), cursor, 1, None),
            Err(CURSOR_ERROR)
        );
        let mut seen = returned;
        let mut next = first["next_cursor"].clone();
        while let Some(cursor) = next.as_str() {
            let continued = cursor_result(&live, cursor, 1, None).unwrap();
            let metrics = continued["metrics"].as_array().unwrap();
            assert!(!metrics.is_empty());
            for entry in metrics {
                assert_eq!(entry["id"], format!("evals-test/metric_{seen}"));
                seen += 1;
            }
            next = continued["next_cursor"].clone();
        }
        assert_eq!(seen, 5);
        let full = page(
            &live,
            RegistryQuery {
                detail: Detail::Full,
                ..RegistryQuery::default()
            },
            1,
        )
        .unwrap();
        let full: Value = serde_json::from_slice(&full).unwrap();
        assert_eq!(full["metrics"].as_array().unwrap().len(), 5);
    }

    fn cursor_result(
        registry: &MetricRegistry,
        cursor: &str,
        scope: u64,
        limit: Option<usize>,
    ) -> Result<Value, &'static str> {
        page(
            registry,
            RegistryQuery {
                cursor: Some(cursor.to_owned()),
                limit,
                ..RegistryQuery::default()
            },
            scope,
        )
        .map(|body| serde_json::from_slice(&body).unwrap())
    }

    #[test]
    fn evals_registry_requires_an_operator() {
        let hub = Hub::new();
        let headers = HeaderMap::new();
        let mut principal = ProductPrincipal {
            user_id: "fixture".into(),
            username: "fixture".into(),
            role: crate::admin::AdminRole::Viewer,
        };
        assert_eq!(scope(&hub, None, &headers), Err(StatusCode::UNAUTHORIZED));
        assert_eq!(
            scope(&hub, Some(&principal), &headers),
            Err(StatusCode::FORBIDDEN)
        );
        principal.role = crate::admin::AdminRole::Operator;
        assert!(scope(&hub, Some(&principal), &headers).is_ok());
        principal.role = crate::admin::AdminRole::Owner;
        assert!(scope(&hub, Some(&principal), &headers).is_ok());
    }
}
