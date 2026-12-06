//! Antigravity access-token renewals within one refresh-token lineage.
//!
//! Every `agy` worker renews its own short-lived OAuth access token from the
//! shared refresh token. Offering each renewal as a refresh candidate churned
//! several Service generations an hour, and applying each one rolled every
//! Antigravity worker on every other Machine. A renewal that keeps the refresh
//! token is still projected to disk, but nothing has to reload for it.
//!
//! The Service applies the same rules (`provider_service::antigravity_refresh`
//! in `cowboy-store`); keep both copies in step.
use base64::Engine as _;
use serde_json::{Map, Value};

use super::{MachinePluginStore, PortableCredentialBundle, ProviderAuthAction, ProviderPackage};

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
/// extend it by at least this much, to be offered.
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
        && !expires_in.as_f64().is_some_and(|value| value.is_finite())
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
pub(super) fn is_same_refresh_token_access_renewal(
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
pub(super) fn antigravity_token_expiry_ms(bundle: &PortableCredentialBundle) -> Option<i64> {
    let document = oauth_document(bundle)?;
    let token = token(&document)?;
    let (field, value) = EXPIRY_FIELDS
        .iter()
        .find_map(|field| token.get(*field).map(|value| (*field, value)))?;
    parse_expiry_value(field, value)
}

/// Whether offering `proposed` over `current` would only churn generations:
/// a same-refresh-token renewal while the current access token has at least
/// [`RENEWAL_MARGIN_MS`] left and the proposal does not extend it by that much.
pub(super) fn antigravity_refresh_redundant(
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

/// Generations whose explicit portable renewal was triggered by the Controller
/// (e.g. recovering an explicitly rejected credential before nominal expiry)
/// so the Machine must not suppress their resulting refresh candidate.
#[derive(Default)]
pub(super) struct RenewalBypass(
    std::collections::BTreeMap<(crate::provider_account::ProviderAccountId, String), u64>,
);

impl RenewalBypass {
    pub(super) fn record(
        &mut self,
        account: &crate::provider_account::ProviderAccountId,
        provider: &str,
        generation: u64,
    ) {
        self.0
            .insert((account.clone(), provider.to_owned()), generation);
    }

    pub(super) fn active(
        &self,
        account: &crate::provider_account::ProviderAccountId,
        provider: &str,
        generation: u64,
    ) -> bool {
        self.0
            .get(&(account.clone(), provider.to_owned()))
            .is_some_and(|recorded| *recorded == generation)
    }

    pub(super) fn clear_older(
        &mut self,
        account: &crate::provider_account::ProviderAccountId,
        provider: &str,
        generation: u64,
    ) {
        let key = (account.clone(), provider.to_owned());
        if self
            .0
            .get(&key)
            .is_some_and(|recorded| *recorded < generation)
        {
            self.0.remove(&key);
        }
    }
}

impl MachinePluginStore {
    pub(super) fn record_antigravity_renewal_bypass(&self, provider_id: &str, generation: u64) {
        self.antigravity_renewal_bypass
            .lock()
            .record(&self.account_id, provider_id, generation);
    }

    pub(super) fn antigravity_renewal_bypassed(&self, provider_id: &str, generation: u64) -> bool {
        self.antigravity_renewal_bypass
            .lock()
            .active(&self.account_id, provider_id, generation)
    }

    pub(super) fn clear_older_antigravity_renewal_bypass(
        &self,
        provider_id: &str,
        generation: u64,
    ) {
        self.antigravity_renewal_bypass.lock().clear_older(
            &self.account_id,
            provider_id,
            generation,
        );
    }

    /// Whether every writable runtime projection already holds exactly this
    /// bundle: credential files (shared through the canonical projection) and
    /// each generation's environment. Any unreadable projection counts as a
    /// change, so uncertainty still reloads workers.
    pub(super) fn runtime_projects_bundle(
        &self,
        package: &ProviderPackage,
        bundle: &PortableCredentialBundle,
    ) -> bool {
        self.every_runtime_projection(package, bundle, |projected| {
            projected.materially_equals(bundle)
        })
    }

    /// Whether applying `bundle` leaves nothing for running workers to reload.
    /// Besides an exact projection, a Provider without projected environment
    /// whose current replica and every projection hold the same method and
    /// refresh token only gets a renewed access token: the credential file is
    /// still rewritten on disk, but the workers keep running. A new sign-in,
    /// method change or wipe still rolls. Called before the incoming replica
    /// is published, so the latest replica is the one workers were given.
    pub(super) fn runtime_projects_bundle_without_roll(
        &self,
        package: &ProviderPackage,
        bundle: &PortableCredentialBundle,
    ) -> bool {
        self.runtime_projects_bundle(package, bundle)
            || (package
                .manifest
                .authentication
                .environment_projection
                .is_empty()
                && self
                    .latest_auth_envelope(&package.manifest.id)
                    .ok()
                    .flatten()
                    .filter(|previous| previous.action == ProviderAuthAction::Apply)
                    .and_then(|previous| self.encryption.open(&previous).ok())
                    .and_then(|plain| serde_json::from_slice(&plain).ok())
                    .is_some_and(|previous| {
                        is_same_refresh_token_access_renewal(&previous, bundle)
                    })
                && self.every_runtime_projection(package, bundle, |projected| {
                    is_same_refresh_token_access_renewal(projected, bundle)
                }))
    }

    fn every_runtime_projection(
        &self,
        package: &ProviderPackage,
        bundle: &PortableCredentialBundle,
        matches: impl Fn(&PortableCredentialBundle) -> bool,
    ) -> bool {
        let auth = &package.manifest.authentication;
        let Ok(Some(_canonical)) = self.canonical_runtime_projection(package) else {
            return false;
        };
        let Ok(generations) = self.writable_auth_projection_generations(package) else {
            return false;
        };
        !generations.is_empty()
            && generations.iter().all(|generation| {
                super::projected_credential_bundle(auth, generation, &bundle.method_id)
                    .is_ok_and(|projected| matches(&projected))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::fs;

    const MINUTE: i64 = 60 * 1000;
    const NOW: i64 = 1_800_000_000_000;
    const CREDENTIAL: &str = ".gemini/antigravity-cli/antigravity-oauth-token";

    fn rfc3339(ms: i64) -> String {
        chrono::DateTime::from_timestamp_millis(ms)
            .unwrap()
            .to_rfc3339()
    }

    fn document(refresh: &str, access: &str, expiry_ms: i64) -> String {
        serde_json::json!({
            "token": {
                "access_token": access,
                "token_type": "Bearer",
                "refresh_token": refresh,
                "expiry": rfc3339(expiry_ms),
            },
            "auth_method": "google",
        })
        .to_string()
    }

    fn bundle_of(document: &str) -> PortableCredentialBundle {
        PortableCredentialBundle {
            portable_schema: PORTABLE_SCHEMA.into(),
            method_id: "google-account".into(),
            values: BTreeMap::from([(
                TOKEN_BUNDLE_KEY.into(),
                base64::engine::general_purpose::STANDARD.encode(document),
            )]),
        }
    }

    fn token_bundle(refresh: &str, access: &str, expiry_ms: i64) -> PortableCredentialBundle {
        bundle_of(&document(refresh, access, expiry_ms))
    }

    #[test]
    fn antigravity_refresh_detects_same_refresh_token_access_renewals() {
        let current = token_bundle("refresh-1", "access-1", NOW + 50 * MINUTE);
        let renewed = token_bundle("refresh-1", "access-2", NOW + 60 * MINUTE);
        assert!(is_same_refresh_token_access_renewal(&current, &renewed));
        let relogin = token_bundle("refresh-2", "access-2", NOW + 60 * MINUTE);
        assert!(!is_same_refresh_token_access_renewal(&current, &relogin));
        let missing = bundle_of(r#"{"token":{"access_token":"a"},"auth_method":"google"}"#);
        assert!(!is_same_refresh_token_access_renewal(&missing, &missing));
        let mut method = renewed.clone();
        method.method_id = "google-subscription".into();
        assert!(!is_same_refresh_token_access_renewal(&current, &method));
        let client = bundle_of(
            &serde_json::json!({
                "token": {
                    "access_token": "access-2",
                    "token_type": "Bearer",
                    "refresh_token": "refresh-1",
                    "expiry": rfc3339(NOW + 60 * MINUTE),
                    "client_id": "other",
                },
                "auth_method": "google",
            })
            .to_string(),
        );
        assert!(!is_same_refresh_token_access_renewal(&current, &client));
        let mut foreign = renewed;
        foreign.portable_schema = "gemini-auth-v1".into();
        assert!(!is_same_refresh_token_access_renewal(&foreign, &foreign));
        assert_eq!(
            antigravity_token_expiry_ms(&bundle_of(
                r#"{"token":{"refresh_token":"r","expires_at":1800000000}}"#
            )),
            Some(NOW)
        );
    }

    #[test]
    fn antigravity_refresh_redundancy_thresholds() {
        let current = token_bundle("refresh-1", "access-1", NOW + 50 * MINUTE);
        let small = token_bundle("refresh-1", "access-2", NOW + 60 * MINUTE);
        assert!(antigravity_refresh_redundant(&current, &small, NOW));
        assert!(!antigravity_refresh_redundant(
            &current,
            &small,
            NOW + 36 * MINUTE
        ));
        let long = token_bundle("refresh-1", "access-2", NOW + 65 * MINUTE);
        assert!(!antigravity_refresh_redundant(&current, &long, NOW));
        let no_access = token_bundle("refresh-1", "", NOW + 50 * MINUTE);
        assert!(!antigravity_refresh_redundant(&no_access, &small, NOW));
        let relogin = token_bundle("refresh-2", "access-2", NOW + 60 * MINUTE);
        assert!(!antigravity_refresh_redundant(&current, &relogin, NOW));
    }

    struct Fixture {
        _root: tempfile::TempDir,
        store: MachinePluginStore,
        scoped: MachinePluginStore,
        account: crate::provider_account::ProviderAccountId,
        package: ProviderPackage,
        signer: crate::machine_auth::MachineIdentity,
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let store = MachinePluginStore::new_for_account_fence_test(root.path());
            let account: crate::provider_account::ProviderAccountId =
                uuid::Uuid::new_v4().to_string().try_into().unwrap();
            let scoped = store.for_account(&account).unwrap();
            let source: cowboy_provider_sdk::StandardProviderSource = serde_json::from_str(
                include_str!("../../../../plugins/antigravity/provider.json"),
            )
            .unwrap();
            let package = cowboy_provider_sdk::build_package(source.compile().unwrap()).unwrap();
            assert!(
                package
                    .manifest
                    .authentication
                    .environment_projection
                    .is_empty()
            );
            super::super::native_profile::tests::install_test_antigravity_generation(
                &store, &package, true,
            );
            let signer =
                crate::machine_auth::MachineIdentity::load_or_create(&root.path().join("signer"))
                    .unwrap();
            Self {
                _root: root,
                store,
                scoped,
                account,
                package,
                signer,
            }
        }

        fn envelope(
            &self,
            generation: u64,
            bundle: &PortableCredentialBundle,
        ) -> crate::machine_protocol::SealedProviderAuth {
            super::super::tests::seal_auth_for_test(
                &self.scoped,
                &self.package,
                &self.signer,
                generation,
                bundle,
            )
        }

        fn credential(&self, generation: u64) -> String {
            fs::read_to_string(
                self.scoped
                    .auth_provider_root("antigravity")
                    .join(format!("runtime/generations/{generation}/home"))
                    .join(CREDENTIAL),
            )
            .unwrap()
        }

        fn pending_roll(&self) -> Option<u64> {
            self.store.pending_roll(&self.account, "antigravity")
        }

        fn take_roll(&self) {
            if let Some(generation) = self.pending_roll() {
                self.store
                    .clear_pending_roll(&self.account, "antigravity", generation)
                    .unwrap();
            }
        }
    }

    #[tokio::test]
    async fn antigravity_refresh_access_renewal_reprojects_without_rolling_workers() {
        let fixture = Fixture::new();
        let now = chrono::Utc::now().timestamp_millis();
        let first = document("refresh-1", "access-1", now + 50 * MINUTE);
        let receipt = fixture
            .store
            .apply_auth(&fixture.envelope(2, &bundle_of(&first)))
            .await
            .unwrap();
        assert!(receipt.auth_generation_advanced);
        assert_eq!(fixture.credential(2), first);
        fixture.take_roll();

        // Another Machine's worker renewed the access token: the file every
        // worker reads is rewritten, but no worker reloads.
        let renewed = document("refresh-1", "access-2", now + 60 * MINUTE);
        let receipt = fixture
            .store
            .apply_auth(&fixture.envelope(3, &bundle_of(&renewed)))
            .await
            .unwrap();
        assert!(receipt.auth_generation_advanced);
        assert!(!receipt.runtime_changed);
        assert_eq!(fixture.pending_roll(), None);
        assert_eq!(fixture.credential(2), renewed);
        assert_eq!(fixture.credential(3), renewed);

        // A new sign-in (new refresh token) reloads every worker.
        let relogin = document("refresh-2", "access-3", now + 60 * MINUTE);
        let receipt = fixture
            .store
            .apply_auth(&fixture.envelope(4, &bundle_of(&relogin)))
            .await
            .unwrap();
        assert!(receipt.auth_generation_advanced);
        assert!(receipt.runtime_changed);
        assert_eq!(fixture.pending_roll(), Some(4));
        assert_eq!(fixture.credential(2), relogin);
        fixture.take_roll();

        // A different method also reloads, even with the same refresh token.
        let mut method = bundle_of(&document("refresh-2", "access-4", now + 60 * MINUTE));
        assert!(
            fixture
                .scoped
                .runtime_projects_bundle_without_roll(&fixture.package, &method)
        );
        method.method_id = "google-subscription".into();
        assert!(
            !fixture
                .scoped
                .runtime_projects_bundle_without_roll(&fixture.package, &method)
        );

        // A wipe always rolls.
        let mut wipe = fixture.envelope(5, &bundle_of(&relogin));
        wipe.action = ProviderAuthAction::Wipe;
        wipe.signature = fixture
            .signer
            .sign_namespaced(
                crate::machine_auth::PROVIDER_AUTH_SIGNATURE_NAMESPACE,
                &wipe.proof(),
            )
            .unwrap();
        let receipt = fixture.store.apply_auth(&wipe).await.unwrap();
        assert!(receipt.auth_generation_advanced);
        assert!(receipt.runtime_changed);
        assert_eq!(fixture.pending_roll(), Some(5));
    }

    #[tokio::test]
    async fn antigravity_refresh_candidates_skip_redundant_renewals() {
        let fixture = Fixture::new();
        let now = chrono::Utc::now().timestamp_millis();
        let baseline = bundle_of(&document("refresh-1", "access-1", now + 50 * MINUTE));
        fixture
            .store
            .apply_auth(&fixture.envelope(2, &baseline))
            .await
            .unwrap();
        let projected = fixture
            .scoped
            .auth_provider_root("antigravity")
            .join("runtime/generations/2/home")
            .join(CREDENTIAL);
        let candidates = |written: &str| {
            fs::write(&projected, written).unwrap();
            let (bundles, incomplete) = fixture
                .scoped
                .projected_refresh_bundles(&fixture.package, &baseline)
                .unwrap();
            assert!(!incomplete);
            bundles
        };
        // A local `agy` renewed a still-fresh access token: nothing to offer.
        assert!(candidates(&document("refresh-1", "access-2", now + 60 * MINUTE)).is_empty());
        // A renewal that extends the expiry by at least 15 minutes is offered.
        let extended = document("refresh-1", "access-2", now + 70 * MINUTE);
        assert_eq!(candidates(&extended), [bundle_of(&extended)]);
        // A rotated refresh token is always offered.
        let rotated = document("refresh-2", "access-2", now + 60 * MINUTE);
        assert_eq!(candidates(&rotated), [bundle_of(&rotated)]);
        // A malformed on-disk projection is never suppressed as a harmless renewal.
        let malformed = r#"{"token":{"refresh_token":"refresh-1","access_token":"access-2","expiry":"invalid"},"auth_method":"google"}"#;
        assert_eq!(candidates(malformed), [bundle_of(malformed)]);
        // An explicit renewal bypass surfaces even a short renewal for recovery,
        // and clears automatically once a newer generation is applied.
        let short = document("refresh-1", "access-2", now + 55 * MINUTE);
        assert!(candidates(&short).is_empty());
        fixture
            .scoped
            .record_antigravity_renewal_bypass("antigravity", 2);
        assert_eq!(candidates(&short), [bundle_of(&short)]);
        fixture
            .store
            .apply_auth(&fixture.envelope(3, &bundle_of(&short)))
            .await
            .unwrap();
        assert!(
            !fixture
                .scoped
                .antigravity_renewal_bypassed("antigravity", 2)
        );
        assert!(
            !fixture
                .scoped
                .antigravity_renewal_bypassed("antigravity", 3)
        );
    }
}
