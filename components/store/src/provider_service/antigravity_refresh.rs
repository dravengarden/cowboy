//! Antigravity access-token renewals within one refresh-token lineage.
//!
//! Every `agy` worker renews its own short-lived OAuth access token from the
//! shared refresh token. Promoting each renewal as a new Service generation
//! churned several generations an hour across concurrent workers and
//! redistributed every one of them. A renewal that neither replaces the
//! refresh token nor meaningfully extends a still-fresh access token carries
//! nothing another worker needs, so it is reported as unchanged.
//!
//! The Machine applies the same rules (`machine_plugins::antigravity_refresh`);
//! keep both copies in step.
use base64::Engine as _;
use serde_json::{Map, Value};

use crate::machine_protocol::PortableCredentialBundle;

const PORTABLE_SCHEMA: &str = "antigravity-auth-v1";
const TOKEN_BUNDLE_KEY: &str = "oauth_token";
/// Fields of the OAuth `token` object a renewal may rewrite.
const RENEWAL_FIELDS: [&str; 6] = [
    "access_token",
    "expiry",
    "expiry_date",
    "expires_at",
    "expires_in",
    "token_type",
];
/// Expiry spellings in lookup order (`auth-probe.mjs` `expiry`).
const EXPIRY_FIELDS: [&str; 3] = ["expiry", "expiry_date", "expires_at"];
/// A renewal must find the current access token at most this fresh, or
/// extend it by at least this much, to be promoted.
const RENEWAL_MARGIN_MS: i64 = 15 * 60 * 1000;

fn oauth_document(bundle: &PortableCredentialBundle) -> Option<Map<String, Value>> {
    let encoded = bundle.values.get(TOKEN_BUNDLE_KEY)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    match serde_json::from_slice(&bytes).ok()? {
        Value::Object(document) => Some(document),
        _ => None,
    }
}

fn token(document: &Map<String, Value>) -> Option<&Map<String, Value>> {
    document.get("token")?.as_object()
}

fn valid_oauth_token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 8192
        && value.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
}

fn non_empty_string<'a>(token: &'a Map<String, Value>, field: &str) -> Option<&'a str> {
    token
        .get(field)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
}

fn parse_expiry_value(field: &str, value: &Value) -> Option<i64> {
    match value {
        Value::String(text) => chrono::DateTime::parse_from_rfc3339(text)
            .ok()
            .map(|time| time.timestamp_millis()),
        Value::Number(number) => {
            let value = number.as_f64().filter(|value| value.is_finite())?;
            // Match `auth-probe.mjs` `expiry`: only `expires_at` below `1e12`
            // is interpreted as Unix seconds; `expiry` and `expiry_date` are
            // milliseconds. Float-to-integer casts saturate.
            #[allow(clippy::cast_possible_truncation)]
            let millis = (if field == "expires_at" && value < 1e12 {
                value * 1000.0
            } else {
                value
            }) as i64;
            Some(millis)
        }
        _ => None,
    }
}

fn token_structurally_valid(token: &Map<String, Value>) -> bool {
    let Some(refresh) = non_empty_string(token, "refresh_token") else {
        return false;
    };
    if !valid_oauth_token(refresh) {
        return false;
    }
    if let Some(access) = token.get("access_token") {
        match access {
            Value::Null => {}
            Value::String(text) if text.is_empty() || valid_oauth_token(text) => {}
            _ => return false,
        }
    }
    for field in EXPIRY_FIELDS {
        if let Some(value) = token.get(field)
            && !value.is_null()
            && parse_expiry_value(field, value).is_none()
        {
            return false;
        }
    }
    if let Some(expires_in) = token.get("expires_in")
        && !expires_in.is_null()
        && !expires_in.as_f64().is_some_and(f64::is_finite)
    {
        return false;
    }
    if let Some(token_type) = token.get("token_type")
        && !token_type.is_null()
        && !token_type.is_string()
    {
        return false;
    }
    true
}

fn stable_fields_equal(left: &Map<String, Value>, right: &Map<String, Value>) -> bool {
    let stable = |token: &Map<String, Value>| {
        token
            .iter()
            .filter(|(field, _)| !RENEWAL_FIELDS.contains(&field.as_str()))
            .map(|(field, value)| (field.clone(), value.clone()))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    stable(left) == stable(right)
}

/// Whether `incoming` only renews the access token of `current`: same
/// Antigravity method and bundle keys, the same non-empty refresh token, valid
/// OAuth token structure on both sides, and no other credential, identity or
/// client field changed.
pub(crate) fn is_same_refresh_token_access_renewal(
    current: &PortableCredentialBundle,
    incoming: &PortableCredentialBundle,
) -> bool {
    if current.portable_schema != PORTABLE_SCHEMA
        || incoming.portable_schema != PORTABLE_SCHEMA
        || current.method_id != incoming.method_id
        || !current.values.keys().eq(incoming.values.keys())
        || !current
            .values
            .iter()
            .all(|(key, value)| key == TOKEN_BUNDLE_KEY || incoming.values[key] == *value)
    {
        return false;
    }
    let (Some(current), Some(incoming)) = (oauth_document(current), oauth_document(incoming))
    else {
        return false;
    };
    let (Some(current_token), Some(incoming_token)) = (token(&current), token(&incoming)) else {
        return false;
    };
    let refresh = non_empty_string(current_token, "refresh_token");
    refresh.is_some()
        && refresh == non_empty_string(incoming_token, "refresh_token")
        && token_structurally_valid(current_token)
        && token_structurally_valid(incoming_token)
        && current.len() == incoming.len()
        && current
            .iter()
            .all(|(field, value)| field == "token" || incoming.get(field) == Some(value))
        && stable_fields_equal(current_token, incoming_token)
}

/// The access token's expiry in Unix milliseconds: an RFC 3339 string, or a
/// number in milliseconds (`expires_at` below `1e12` is Unix seconds).
pub(crate) fn antigravity_token_expiry_ms(bundle: &PortableCredentialBundle) -> Option<i64> {
    let document = oauth_document(bundle)?;
    let token = token(&document)?;
    let (field, value) = EXPIRY_FIELDS
        .iter()
        .find_map(|field| token.get(*field).map(|value| (*field, value)))?;
    parse_expiry_value(field, value)
}

/// Whether promoting `proposed` over `current` would only churn generations:
/// a same-refresh-token renewal while the current access token has at least
/// [`RENEWAL_MARGIN_MS`] left and the proposal does not extend it by that much.
pub(crate) fn antigravity_refresh_redundant(
    current: &PortableCredentialBundle,
    proposed: &PortableCredentialBundle,
    now_ms: i64,
) -> bool {
    if !is_same_refresh_token_access_renewal(current, proposed) {
        return false;
    }
    let has_access = oauth_document(current)
        .as_ref()
        .and_then(token)
        .and_then(|token| non_empty_string(token, "access_token"))
        .is_some();
    let Some(current_expiry) = antigravity_token_expiry_ms(current) else {
        return false;
    };
    has_access
        && current_expiry.saturating_sub(now_ms) >= RENEWAL_MARGIN_MS
        && antigravity_token_expiry_ms(proposed)
            .is_none_or(|expiry| expiry < current_expiry.saturating_add(RENEWAL_MARGIN_MS))
}

/// Whether a proposed refresh should be treated as `Unchanged` (either
/// materially identical or a redundant Antigravity renewal of a `Ready` token).
pub(crate) fn refresh_is_unchanged(
    state: super::ServiceAuthenticationState,
    current: &PortableCredentialBundle,
    proposed: &PortableCredentialBundle,
    now_ms: i64,
) -> bool {
    current.materially_equals(proposed)
        || (state == super::ServiceAuthenticationState::Ready
            && antigravity_refresh_redundant(current, proposed, now_ms))
}

pub(crate) fn unchanged_result(
    packages: &[cowboy_provider_sdk::ProviderPackage],
    providers: &std::collections::BTreeMap<String, super::StoredProviderAuthentication>,
) -> super::ProviderAuthRefreshResult {
    let statuses = packages
        .iter()
        .filter_map(|package| providers.get(&package.manifest.id))
        .map(super::StoredProviderAuthentication::status)
        .collect();
    super::ProviderAuthRefreshResult::Unchanged(statuses)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::collections::BTreeMap;

    pub(in crate::provider_service) const MINUTE: i64 = 60 * 1000;
    pub(in crate::provider_service) const NOW: i64 = 1_800_000_000_000;

    pub(in crate::provider_service) fn rfc3339(ms: i64) -> String {
        chrono::DateTime::from_timestamp_millis(ms)
            .unwrap()
            .to_rfc3339()
    }

    pub(in crate::provider_service) fn antigravity_bundle(
        document: &Value,
    ) -> PortableCredentialBundle {
        PortableCredentialBundle {
            portable_schema: PORTABLE_SCHEMA.into(),
            method_id: "google-account".into(),
            values: BTreeMap::from([(
                TOKEN_BUNDLE_KEY.into(),
                base64::engine::general_purpose::STANDARD.encode(document.to_string()),
            )]),
        }
    }

    pub(in crate::provider_service) fn token_bundle(
        refresh: &str,
        access: &str,
        expiry_ms: i64,
    ) -> PortableCredentialBundle {
        antigravity_bundle(&serde_json::json!({
            "token": {
                "access_token": access,
                "token_type": "Bearer",
                "refresh_token": refresh,
                "expiry": rfc3339(expiry_ms),
            },
            "auth_method": "google",
        }))
    }

    #[test]
    fn antigravity_refresh_detects_same_refresh_token_access_renewals() {
        let current = token_bundle("refresh-1", "access-1", NOW + 50 * MINUTE);
        let renewed = token_bundle("refresh-1", "access-2", NOW + 60 * MINUTE);
        assert!(is_same_refresh_token_access_renewal(&current, &renewed));
        assert!(is_same_refresh_token_access_renewal(&current, &current));
        // Re-login: a new refresh token is a new credential lineage.
        let relogin = token_bundle("refresh-2", "access-2", NOW + 60 * MINUTE);
        assert!(!is_same_refresh_token_access_renewal(&current, &relogin));
        // Missing or empty refresh tokens never match.
        let missing = antigravity_bundle(&serde_json::json!({
            "token": {"access_token": "access-2", "expiry": rfc3339(NOW)},
            "auth_method": "google",
        }));
        assert!(!is_same_refresh_token_access_renewal(&current, &missing));
        assert!(!is_same_refresh_token_access_renewal(&missing, &missing));
        let empty = token_bundle("", "access-1", NOW + 50 * MINUTE);
        assert!(!is_same_refresh_token_access_renewal(&empty, &empty));
        // Method change.
        let mut other_method = renewed.clone();
        other_method.method_id = "google-subscription".into();
        assert!(!is_same_refresh_token_access_renewal(
            &current,
            &other_method
        ));
        // A stable field inside `token` or beside it changed.
        let scoped = antigravity_bundle(&serde_json::json!({
            "token": {
                "access_token": "access-2",
                "token_type": "Bearer",
                "refresh_token": "refresh-1",
                "expiry": rfc3339(NOW + 60 * MINUTE),
                "scope": "other",
            },
            "auth_method": "google",
        }));
        assert!(!is_same_refresh_token_access_renewal(&current, &scoped));
        let client = antigravity_bundle(&serde_json::json!({
            "token": {
                "access_token": "access-2",
                "token_type": "Bearer",
                "refresh_token": "refresh-1",
                "expiry": rfc3339(NOW + 60 * MINUTE),
            },
            "auth_method": "other",
        }));
        assert!(!is_same_refresh_token_access_renewal(&current, &client));
        // An extra bundle key or a different value beside the token.
        let mut extra = renewed.clone();
        extra.values.insert("other".into(), "eA==".into());
        assert!(!is_same_refresh_token_access_renewal(&current, &extra));
        let mut current_extra = current.clone();
        current_extra.values.insert("other".into(), "eQ==".into());
        assert!(!is_same_refresh_token_access_renewal(
            &current_extra,
            &extra
        ));
        // Another Provider schema.
        let mut foreign = current.clone();
        foreign.portable_schema = "gemini-auth-v1".into();
        let mut foreign_renewed = renewed.clone();
        foreign_renewed.portable_schema = "gemini-auth-v1".into();
        assert!(!is_same_refresh_token_access_renewal(
            &foreign,
            &foreign_renewed
        ));
        // Undecodable documents.
        let mut garbage = renewed;
        garbage
            .values
            .insert(TOKEN_BUNDLE_KEY.into(), "not base64!".into());
        assert!(!is_same_refresh_token_access_renewal(&current, &garbage));
    }

    #[test]
    fn antigravity_refresh_parses_every_expiry_spelling() {
        let expiry = |field: &str, value: Value| {
            antigravity_token_expiry_ms(&antigravity_bundle(&serde_json::json!({
                "token": {"refresh_token": "r", field: value},
            })))
        };
        assert_eq!(expiry("expiry", Value::String(rfc3339(NOW))), Some(NOW));
        assert_eq!(
            expiry(
                "expiry",
                Value::String("2027-01-02T03:04:05.123456789+08:00".into())
            ),
            Some(
                chrono::DateTime::parse_from_rfc3339("2027-01-02T03:04:05.123+08:00")
                    .unwrap()
                    .timestamp_millis()
            )
        );
        assert_eq!(expiry("expiry_date", serde_json::json!(NOW)), Some(NOW));
        // Only `expires_at` below 1e12 scales from Unix seconds; `expiry` and
        // `expiry_date` stay milliseconds, matching `auth-probe.mjs`.
        assert_eq!(
            expiry("expiry_date", serde_json::json!(NOW / 1000)),
            Some(NOW / 1000)
        );
        assert_eq!(
            expiry("expiry", serde_json::json!(NOW / 1000)),
            Some(NOW / 1000)
        );
        assert_eq!(
            expiry("expires_at", serde_json::json!(NOW / 1000)),
            Some(NOW)
        );
        assert_eq!(expiry("expiry", Value::String("soon".into())), None);
        assert_eq!(expiry("expiry", Value::Null), None);
        // Malformed OAuth fields never qualify as a harmless access renewal.
        let valid = token_bundle("refresh-1", "access-1", NOW + 50 * MINUTE);
        let bad_access = antigravity_bundle(&serde_json::json!({
            "token": {"refresh_token": "refresh-1", "access_token": 42, "expiry": rfc3339(NOW + 60 * MINUTE)},
            "auth_method": "google",
        }));
        assert!(!is_same_refresh_token_access_renewal(&valid, &bad_access));
        assert!(!is_same_refresh_token_access_renewal(&bad_access, &valid));
        let bad_expiry = antigravity_bundle(&serde_json::json!({
            "token": {"refresh_token": "refresh-1", "access_token": "access-2", "expiry": "invalid"},
            "auth_method": "google",
        }));
        assert!(!is_same_refresh_token_access_renewal(&valid, &bad_expiry));
        assert!(!is_same_refresh_token_access_renewal(&bad_expiry, &valid));
        assert_eq!(
            antigravity_token_expiry_ms(&antigravity_bundle(&serde_json::json!({
                "token": {"refresh_token": "r"},
            }))),
            None
        );
    }

    #[test]
    fn antigravity_refresh_redundancy_thresholds() {
        let current = token_bundle("refresh-1", "access-1", NOW + 50 * MINUTE);
        // Still fresh, small extension: redundant.
        let small = token_bundle("refresh-1", "access-2", NOW + 60 * MINUTE);
        assert!(antigravity_refresh_redundant(&current, &small, NOW));
        // Proposal without a parseable expiry cannot prove an extension.
        let undated = antigravity_bundle(&serde_json::json!({
            "token": {"access_token": "access-2", "token_type": "Bearer", "refresh_token": "refresh-1"},
            "auth_method": "google",
        }));
        assert!(antigravity_refresh_redundant(&current, &undated, NOW));
        // Less than 15 minutes left: the renewal is promoted.
        assert!(!antigravity_refresh_redundant(
            &current,
            &small,
            NOW + 36 * MINUTE
        ));
        // Extends the expiry by at least 15 minutes: promoted.
        let long = token_bundle("refresh-1", "access-2", NOW + 65 * MINUTE);
        assert!(!antigravity_refresh_redundant(&current, &long, NOW));
        let short = token_bundle("refresh-1", "access-2", NOW + 65 * MINUTE - 1);
        assert!(antigravity_refresh_redundant(&current, &short, NOW));
        // The baseline has no access token (or no expiry): promoted.
        let no_access = token_bundle("refresh-1", "", NOW + 50 * MINUTE);
        assert!(!antigravity_refresh_redundant(&no_access, &small, NOW));
        let undated_current = antigravity_bundle(&serde_json::json!({
            "token": {"access_token": "access-1", "token_type": "Bearer", "refresh_token": "refresh-1"},
            "auth_method": "google",
        }));
        assert!(!antigravity_refresh_redundant(
            &undated_current,
            &small,
            NOW
        ));
        // A new refresh token is never redundant.
        let relogin = token_bundle("refresh-2", "access-2", NOW + 60 * MINUTE);
        assert!(!antigravity_refresh_redundant(&current, &relogin, NOW));
    }

    #[test]
    fn antigravity_refresh_compare_and_swap_skips_redundant_renewals() {
        use crate::provider_service::{ProviderAuthRefreshResult, ProviderAuthService};
        let root = tempfile::tempdir().unwrap();
        let service = ProviderAuthService::open(root.path()).unwrap();
        let source: cowboy_provider_sdk::StandardProviderSource = serde_json::from_str(
            include_str!("../../../../plugins/antigravity/provider.json"),
        )
        .unwrap();
        let package = cowboy_provider_sdk::build_package(source.compile().unwrap()).unwrap();
        let packages = std::slice::from_ref(&package);
        let id: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let account = service.account(&id).unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let first = account
            .commit_account(
                packages,
                &token_bundle("refresh-1", "access-1", now + 50 * MINUTE),
                "antigravity",
                12,
            )
            .unwrap();
        assert_eq!(first[0].auth_generation, 13);
        // Another worker renewed the still-fresh access token: unchanged.
        let redundant = account
            .compare_and_swap_refresh(
                packages,
                &token_bundle("refresh-1", "access-2", now + 60 * MINUTE),
                "antigravity",
                13,
            )
            .unwrap();
        assert!(
            matches!(redundant, ProviderAuthRefreshResult::Unchanged(ref statuses) if statuses[0].auth_generation == 13),
            "{redundant:?}"
        );
        // A renewal that extends the expiry by at least 15 minutes promotes.
        let extended = account
            .compare_and_swap_refresh(
                packages,
                &token_bundle("refresh-1", "access-3", now + 70 * MINUTE),
                "antigravity",
                13,
            )
            .unwrap();
        assert!(
            matches!(extended, ProviderAuthRefreshResult::Updated(ref statuses) if statuses[0].auth_generation == 14),
            "{extended:?}"
        );
        // A new refresh token always promotes.
        let relogin = account
            .compare_and_swap_refresh(
                packages,
                &token_bundle("refresh-2", "access-3", now + 70 * MINUTE),
                "antigravity",
                14,
            )
            .unwrap();
        assert!(
            matches!(relogin, ProviderAuthRefreshResult::Updated(ref statuses) if statuses[0].auth_generation == 15),
            "{relogin:?}"
        );
        // An access token close to expiry promotes even a short renewal.
        let account_two: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let expiring = service.account(&account_two).unwrap();
        expiring
            .commit_account(
                packages,
                &token_bundle("refresh-1", "access-1", now + 5 * MINUTE),
                "antigravity",
                1,
            )
            .unwrap();
        let renewed = expiring
            .compare_and_swap_refresh(
                packages,
                &token_bundle("refresh-1", "access-2", now + 10 * MINUTE),
                "antigravity",
                2,
            )
            .unwrap();
        assert!(
            matches!(renewed, ProviderAuthRefreshResult::Updated(ref statuses) if statuses[0].auth_generation == 3),
            "{renewed:?}"
        );
    }

    #[test]
    fn antigravity_refresh_compare_and_swap_recovers_expired_credentials() {
        use crate::provider_service::{ProviderAuthRefreshResult, ProviderAuthService};
        let root = tempfile::tempdir().unwrap();
        let service = ProviderAuthService::open(root.path()).unwrap();
        let source: cowboy_provider_sdk::StandardProviderSource = serde_json::from_str(
            include_str!("../../../../plugins/antigravity/provider.json"),
        )
        .unwrap();
        let package = cowboy_provider_sdk::build_package(source.compile().unwrap()).unwrap();
        let packages = std::slice::from_ref(&package);
        let now = chrono::Utc::now().timestamp_millis();
        let account_three: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let rejected = service.account(&account_three).unwrap();
        rejected
            .commit_account(
                packages,
                &token_bundle("refresh-1", "access-1", now + 50 * MINUTE),
                "antigravity",
                1,
            )
            .unwrap();
        rejected.mark_expired("antigravity", 2).unwrap().unwrap();
        let recovered = rejected
            .compare_and_swap_refresh(
                packages,
                &token_bundle("refresh-1", "access-2", now + 55 * MINUTE),
                "antigravity",
                2,
            )
            .unwrap();
        assert!(
            matches!(
                recovered,
                ProviderAuthRefreshResult::Updated(ref statuses)
                    if statuses[0].auth_generation == 3
                        && statuses[0].authentication_state
                            == crate::provider_service::ServiceAuthenticationState::Ready
            ),
            "{recovered:?}"
        );
    }
}
