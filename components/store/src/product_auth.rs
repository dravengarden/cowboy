//! Product-account password hashing, username rules, and cookie helpers.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use anyhow::Result;
use axum::http::{HeaderMap, Uri, header};
use base64::Engine as _;

use crate::admin::AdminRole;

/// WebSocket close code for a later-revoked or expired product principal.
pub const WS_AUTH_REQUIRED_CLOSE_CODE: u16 = 4001;

/// Product login cookie. Distinct from `cowboy_admin`.
pub const USER_SESSION_COOKIE: &str = "cowboy_user";
/// Stored in `users.password_algo`. The PHC string is the only hash material.
pub const PASSWORD_ALGO_ARGON2ID: &str = "argon2id";

/// `Authorization: Bearer` personal access tokens start with this prefix.
pub const API_TOKEN_SECRET_PREFIX: &str = "cow_";
/// List UIs show only the first 8 characters of the full `cow_…` secret.
pub const API_TOKEN_PREFIX_LEN: usize = 8;
/// Default personal-access-token lifetime.
pub const API_TOKEN_DEFAULT_TTL_SECS: i64 = 365 * 86_400;
/// Shortest `ttl_seconds` a client may request.
pub const API_TOKEN_MIN_TTL_SECS: i64 = 3_600;
/// `last_used_at` is written at most this often.
pub const API_TOKEN_LAST_USED_TOUCH_MS: i64 = 10 * 60 * 1_000;

const API_TOKEN_NAME_MAX_LEN: usize = 64;

use crate::credentials::random_bytes;
/// Moved to the leaf `credentials` module; kept here for existing paths.
pub use crate::credentials::{
    cookie_value, ensure_password, hash_password, new_session_token, new_user_id,
    normalize_username, verify_password, verify_unknown_user_password,
};

/// `cow_` plus 32 url-safe random bytes. Shown once; only the hash is stored.
///
/// # Errors
/// Returns when the OS random device cannot be read.
pub fn new_api_token_secret() -> Result<String> {
    let bytes = random_bytes(32)?;
    Ok(format!(
        "{API_TOKEN_SECRET_PREFIX}{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    ))
}

/// First 8 characters of the full secret, including `cow_`.
#[must_use]
pub fn api_token_prefix(secret: &str) -> String {
    secret.chars().take(API_TOKEN_PREFIX_LEN).collect()
}

/// Trim and accept a 1–64 character personal-access-token name.
///
/// # Errors
/// Returns when the name is empty or longer than 64 characters.
pub fn ensure_api_token_name(name: &str) -> Result<String> {
    let name = name.trim();
    anyhow::ensure!(!name.is_empty(), "token name cannot be empty");
    anyhow::ensure!(
        name.chars().count() <= API_TOKEN_NAME_MAX_LEN,
        "token name is too long"
    );
    Ok(name.to_owned())
}

/// Resolve the requested TTL, defaulting to 365 days.
///
/// # Errors
/// Returns when the caller asks for less than one hour or more than 365 days.
pub fn api_token_ttl_secs(requested: Option<i64>) -> Result<i64> {
    let ttl = requested.unwrap_or(API_TOKEN_DEFAULT_TTL_SECS);
    anyhow::ensure!(
        (API_TOKEN_MIN_TTL_SECS..=API_TOKEN_DEFAULT_TTL_SECS).contains(&ttl),
        "ttl_seconds must be between 1 hour and 365 days"
    );
    Ok(ttl)
}

#[must_use]
pub fn user_cookie_token(headers: &HeaderMap) -> Option<String> {
    cookie_value(headers, USER_SESSION_COOKIE)
}

#[must_use]
pub fn session_cookie(token: &str, secure: bool, max_age_secs: i64) -> String {
    let mut cookie = format!(
        "{USER_SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}"
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

#[must_use]
pub fn clear_session_cookie(secure: bool) -> String {
    let mut cookie = format!("{USER_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

#[must_use]
pub fn request_is_https(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(',')
                .next()
                .unwrap_or(value)
                .trim()
                .eq_ignore_ascii_case("https")
        })
}

/// Last `X-Forwarded-For` hop when the peer is loopback; otherwise the peer.
#[must_use]
pub fn client_ip(headers: &HeaderMap, peer: SocketAddr) -> IpAddr {
    if peer.ip().is_loopback()
        && let Some(xff) = headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok())
        && let Some(last) = xff.split(',').map(str::trim).rfind(|part| !part.is_empty())
        && let Ok(ip) = last.parse()
    {
        return ip;
    }
    peer.ip()
}

/// Authenticated product user. Admin cookies never become this type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProductPrincipal {
    pub user_id: String,
    pub username: String,
    pub role: AdminRole,
}

impl ProductPrincipal {
    #[must_use]
    pub fn sees_every_session(&self) -> bool {
        self.role == AdminRole::Owner
    }

    #[must_use]
    pub fn can_reorder(&self) -> bool {
        self.role.at_least(AdminRole::Operator)
    }

    /// Viewer+ sees own rows and unowned (`owner_user_id` NULL) rows. An owner
    /// grant sees every row.
    #[must_use]
    pub fn can_see(&self, owner_user_id: Option<&str>) -> bool {
        self.sees_every_session() || owner_user_id.is_none_or(|owner| owner == self.user_id)
    }

    /// Viewer cannot mutate. Operator mutates own or unowned. Owner grant
    /// mutates any.
    #[must_use]
    pub fn can_mutate(&self, owner_user_id: Option<&str>) -> bool {
        self.role.at_least(AdminRole::Operator)
            && (self.sees_every_session()
                || owner_user_id.is_none_or(|owner| owner == self.user_id))
    }
}

/// Owner-equivalent principal used only while the product-auth feature flag is
/// disabled. This preserves Cowboy's original single-user behavior without
/// weakening the separate admin-console authentication plane.
#[must_use]
pub fn local_product_principal() -> ProductPrincipal {
    ProductPrincipal {
        user_id: "local".to_owned(),
        username: "local".to_owned(),
        role: AdminRole::Owner,
    }
}

/// `Authorization: Bearer cow_...` secret, if the header is well-formed.
#[must_use]
pub fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?.trim();
    let token = value
        .strip_prefix("Bearer ")
        .or_else(|| value.strip_prefix("bearer "))?
        .trim();
    token.starts_with("cow_").then(|| token.to_owned())
}

const FORWARDED_CLIENT_HEADERS: [&str; 4] = [
    "x-forwarded-for",
    "x-forwarded-proto",
    "x-forwarded-host",
    "x-real-ip",
];

/// Victoria scrapes `127.0.0.1` directly. Any forwarded hop is a public
/// reverse-proxy request and must not see `/metrics`.
#[must_use]
pub fn metrics_scrape_allowed(peer: SocketAddr, headers: &HeaderMap) -> bool {
    peer.ip().is_loopback() && !has_forwarded_client_headers(headers)
}

#[must_use]
pub fn has_forwarded_client_headers(headers: &HeaderMap) -> bool {
    FORWARDED_CLIENT_HEADERS
        .iter()
        .any(|name| headers.contains_key(*name))
}

/// Same-origin allow-list for cookie POST/PUT/DELETE and cookie `/ws`.
#[must_use]
pub fn origin_allowed(headers: &HeaderMap, peer: SocketAddr, public_origins: &[String]) -> bool {
    let fetch_site = headers
        .get("sec-fetch-site")
        .and_then(|value| value.to_str().ok())
        .map(str::trim);
    if matches!(fetch_site, Some("cross-site" | "same-site")) {
        return false;
    }
    let allowed = allowed_origins(headers, peer, public_origins);
    if let Some(candidate) = request_candidate_origin(headers) {
        return allowed.iter().any(|entry| entry == &candidate);
    }
    // WebKit / standalone iOS PWAs can omit Origin or send `Origin: null` under
    // `Referrer-Policy: no-referrer` on same-origin requests while independently
    // asserting `Sec-Fetch-Site: same-origin`.
    let raw_origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .map(str::trim);
    let raw_referer = headers.get(header::REFERER);
    raw_referer.is_none()
        && matches!(raw_origin, None | Some("null"))
        && fetch_site == Some("same-origin")
        && !allowed.is_empty()
}

/// Only the two exact HTTPS origins of the same control-plane deployment
/// are transition aliases. Other deployments keep their own allow-lists.
#[must_use]
pub fn paired_public_origin(origin: &str) -> Option<&'static str> {
    match origin {
        "https://matrix.stormbird.xyz" => Some("https://cowboy.stormbird.xyz"),
        "https://cowboy.stormbird.xyz" => Some("https://matrix.stormbird.xyz"),
        _ => None,
    }
}

#[must_use]
pub fn load_public_origins() -> Vec<String> {
    std::env::var_os("MATRIX_PUBLIC_ORIGIN")
        .or_else(|| std::env::var_os("COWBOY_PUBLIC_ORIGIN"))
        .and_then(|value| value.into_string().ok())
        .map_or_else(Vec::new, |value| parse_public_origins(&value))
}

fn parse_public_origins(value: &str) -> Vec<String> {
    let mut origins: Vec<_> = value
        .split(',')
        .filter_map(|part| normalize_origin(part.trim()))
        .collect();
    // Keep the operator's configured first origin for links and device
    // authorization; append just the exact transition partner if absent.
    if let Some(partner) = origins
        .iter()
        .find_map(|origin| paired_public_origin(origin))
        && !origins.iter().any(|origin| origin == partner)
    {
        origins.push(partner.to_owned());
    }
    origins
}

fn request_candidate_origin(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .and_then(normalize_origin)
        .or_else(|| {
            headers
                .get(header::REFERER)
                .and_then(|value| value.to_str().ok())
                .and_then(normalize_origin)
        })
}

fn allowed_origins(
    headers: &HeaderMap,
    peer: SocketAddr,
    public_origins: &[String],
) -> Vec<String> {
    let https = request_is_https(headers);
    let mut origins = Vec::new();
    if let Some(host) = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|host| !host.is_empty())
    {
        let scheme = if https { "https" } else { "http" };
        if let Some(origin) = normalize_origin(&format!("{scheme}://{host}")) {
            origins.push(origin);
        }
    }
    if peer.ip().is_loopback()
        && let Some(forwarded_host) = first_forwarded_host(headers)
        && let Some(origin) = normalize_origin(&format!("https://{forwarded_host}"))
    {
        origins.push(origin);
    }
    origins.extend(public_origins.iter().cloned());
    // Vite Origins are a debug exception only. COWBOY_DEV_CSRF is ignored.
    #[cfg(debug_assertions)]
    {
        origins.push("http://localhost:5173".to_owned());
        origins.push("http://127.0.0.1:5173".to_owned());
    }
    origins
}

fn first_forwarded_host(headers: &HeaderMap) -> Option<String> {
    headers
        .get("x-forwarded-host")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value
                .split(',')
                .map(str::trim)
                .find(|part| !part.is_empty())
        })
        .map(ToOwned::to_owned)
}

fn normalize_origin(value: &str) -> Option<String> {
    let uri = value.parse::<Uri>().ok()?;
    let scheme = uri.scheme_str()?.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let authority = uri.authority()?;
    let host = authority.host().to_ascii_lowercase();
    Some(match authority.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    })
}

/// In-process failure map. Reset on success. Delay after 5 failures.
#[derive(Debug, Default)]
pub struct AuthRateLimiter {
    failures: parking_lot::Mutex<HashMap<(String, String), u32>>,
}

impl AuthRateLimiter {
    #[must_use]
    pub fn delay(&self, username: &str, ip: &str) -> Option<Duration> {
        let count = self
            .failures
            .lock()
            .get(&(username.to_owned(), ip.to_owned()))
            .copied()
            .unwrap_or(0);
        if count < 5 {
            return None;
        }
        let shift = (count - 5).min(4);
        Some(Duration::from_secs(1_u64 << shift))
    }

    pub fn record_failure(&self, username: &str, ip: &str) {
        let mut failures = self.failures.lock();
        *failures
            .entry((username.to_owned(), ip.to_owned()))
            .or_insert(0) += 1;
    }

    pub fn reset(&self, username: &str, ip: &str) {
        self.failures
            .lock()
            .remove(&(username.to_owned(), ip.to_owned()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, SocketAddr};
    use std::time::Duration;

    use axum::http::HeaderMap;

    #[test]
    fn normalize_username_trims_and_lowercases() {
        assert_eq!(normalize_username(" Draven._-1 ").unwrap(), "draven._-1");
    }

    #[test]
    fn normalize_username_rejects_empty_long_and_invalid() {
        assert!(normalize_username("").is_err());
        assert!(normalize_username("   ").is_err());
        assert!(normalize_username(&"a".repeat(65)).is_err());
        assert!(normalize_username("Draven!").is_err());
        assert!(normalize_username("draven@x").is_err());
    }

    #[test]
    fn ensure_password_rejects_short_and_username() {
        assert!(ensure_password("short", "draven").is_err());
        assert!(ensure_password("draven", "draven").is_err());
        assert!(ensure_password("long-enough-password", "draven").is_ok());
    }

    #[test]
    fn hash_password_is_argon2id_phc_and_round_trips() {
        let hash = hash_password("long-enough-password").unwrap();
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password("long-enough-password", &hash));
        assert!(!verify_password("wrong-password", &hash));
    }

    #[test]
    fn unknown_user_dummy_verify_does_not_accept_caller_password() {
        assert!(!verify_unknown_user_password("long-enough-password"));
        assert!(!verify_unknown_user_password("another-password"));
    }

    #[test]
    fn new_user_id_is_32_hex() {
        let id = new_user_id().unwrap();
        assert_eq!(id.len(), 32);
        assert!(id.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(id, new_user_id().unwrap());
    }

    fn loopback() -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], 3333))
    }

    fn header_map(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            headers.append(
                axum::http::HeaderName::from_bytes(name.as_bytes()).unwrap(),
                value.parse().unwrap(),
            );
        }
        headers
    }

    #[test]
    fn last_xff_hop_is_used_only_from_loopback_peer() {
        let headers = header_map(&[("x-forwarded-for", "1.2.3.4, 127.0.0.1")]);
        assert_eq!(
            client_ip(&headers, loopback()),
            "127.0.0.1".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            client_ip(&headers, SocketAddr::from(([10, 0, 0, 8], 3333))),
            "10.0.0.8".parse::<IpAddr>().unwrap()
        );
    }

    #[test]
    fn public_origin_transition_pair_preserves_preference_and_other_deployments() {
        for (first, second) in [
            (
                "https://matrix.stormbird.xyz",
                "https://cowboy.stormbird.xyz",
            ),
            (
                "https://cowboy.stormbird.xyz",
                "https://matrix.stormbird.xyz",
            ),
        ] {
            assert_eq!(parse_public_origins(first), [first, second]);
            assert_eq!(
                parse_public_origins(&format!("{first},{second}")),
                [first, second]
            );
        }
        for other in [
            "https://cowboy.example",
            "http://matrix.stormbird.xyz",
            "https://matrix.stormbird.xyz:444",
            "https://matrix.stormbird.xyz.other.example",
        ] {
            assert_eq!(parse_public_origins(other), [other]);
        }
        assert!(parse_public_origins("").is_empty());
    }

    #[test]
    fn matrix_public_origin_env_child() {
        let Ok(expected) = std::env::var("COWBOY_TEST_EXPECTED_ORIGIN") else {
            return;
        };
        assert_eq!(load_public_origins(), parse_public_origins(&expected));
    }

    #[test]
    fn matrix_public_origin_env_precedes_cowboy_and_empty_does_not_fall_back() {
        for (matrix, cowboy, expected) in [
            (
                None,
                Some("https://cowboy.stormbird.xyz"),
                "https://cowboy.stormbird.xyz",
            ),
            (
                Some("https://matrix.stormbird.xyz"),
                None,
                "https://matrix.stormbird.xyz",
            ),
            (
                Some("https://matrix.stormbird.xyz"),
                Some("https://cowboy.example"),
                "https://matrix.stormbird.xyz",
            ),
            (Some(""), Some("https://cowboy.stormbird.xyz"), ""),
        ] {
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .args([
                    "--exact",
                    "product_auth::tests::matrix_public_origin_env_child",
                ])
                .env_clear()
                .env("COWBOY_TEST_EXPECTED_ORIGIN", expected);
            if let Some(value) = matrix {
                command.env("MATRIX_PUBLIC_ORIGIN", value);
            }
            if let Some(value) = cowboy {
                command.env("COWBOY_PUBLIC_ORIGIN", value);
            }
            let result = command.output().unwrap();
            assert!(
                result.status.success(),
                "{} {}",
                String::from_utf8_lossy(&result.stdout),
                String::from_utf8_lossy(&result.stderr)
            );
        }
    }

    #[test]
    fn origin_allow_list_accepts_host_and_rejects_evil() {
        let headers = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("origin", "https://cowboy.example"),
        ]);
        assert!(origin_allowed(&headers, loopback(), &[]));
        let evil = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("origin", "https://evil.example"),
        ]);
        assert!(!origin_allowed(&evil, loopback(), &[]));
        let missing = header_map(&[("host", "cowboy.example")]);
        assert!(!origin_allowed(&missing, loopback(), &[]));
        let pwa_same_origin = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("origin", "null"),
            ("sec-fetch-site", "same-origin"),
        ]);
        assert!(origin_allowed(&pwa_same_origin, loopback(), &[]));
        let omitted_origin_same_origin = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("sec-fetch-site", "same-origin"),
        ]);
        assert!(origin_allowed(&omitted_origin_same_origin, loopback(), &[]));
        let cross_site = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("origin", "https://cowboy.example"),
            ("sec-fetch-site", "cross-site"),
        ]);
        assert!(!origin_allowed(&cross_site, loopback(), &[]));
        let null_none = header_map(&[
            ("host", "cowboy.example"),
            ("x-forwarded-proto", "https"),
            ("origin", "null"),
            ("sec-fetch-site", "none"),
        ]);
        assert!(!origin_allowed(&null_none, loopback(), &[]));
    }

    #[test]
    #[cfg(debug_assertions)]
    fn vite_origin_is_allowed_only_in_debug() {
        let headers = header_map(&[
            ("host", "127.0.0.1:3333"),
            ("origin", "http://localhost:5173"),
        ]);
        assert!(origin_allowed(&headers, loopback(), &[]));
    }

    #[test]
    fn product_acl_matches_capability_matrix() {
        let viewer = ProductPrincipal {
            user_id: "viewer".to_owned(),
            username: "viewer".to_owned(),
            role: crate::admin::AdminRole::Viewer,
        };
        let operator = ProductPrincipal {
            user_id: "op".to_owned(),
            username: "op".to_owned(),
            role: crate::admin::AdminRole::Operator,
        };
        let owner = ProductPrincipal {
            user_id: "own".to_owned(),
            username: "own".to_owned(),
            role: crate::admin::AdminRole::Owner,
        };
        assert!(viewer.can_see(None));
        assert!(viewer.can_see(Some("viewer")));
        assert!(!viewer.can_see(Some("other")));
        assert!(!viewer.can_mutate(None));
        assert!(!viewer.can_mutate(Some("viewer")));
        assert!(!viewer.can_reorder());
        assert!(operator.can_see(None));
        assert!(operator.can_mutate(None));
        assert!(operator.can_mutate(Some("op")));
        assert!(!operator.can_mutate(Some("other")));
        assert!(!operator.can_see(Some("other")));
        assert!(operator.can_reorder());
        assert!(owner.can_see(Some("other")));
        assert!(owner.can_mutate(Some("other")));
    }

    #[test]
    fn bearer_token_requires_cow_prefix() {
        let headers = header_map(&[("authorization", "Bearer cow_abcd")]);
        assert_eq!(bearer_token(&headers).as_deref(), Some("cow_abcd"));
        let other = header_map(&[("authorization", "Bearer secret")]);
        assert!(bearer_token(&other).is_none());
        assert!(bearer_token(&header_map(&[])).is_none());
    }

    #[test]
    fn api_token_secret_prefix_is_first_eight_of_full_cow_secret() {
        let secret = new_api_token_secret().unwrap();
        assert!(secret.starts_with(API_TOKEN_SECRET_PREFIX));
        assert!(secret.len() > API_TOKEN_PREFIX_LEN);
        let prefix = api_token_prefix(&secret);
        assert_eq!(prefix, &secret[..API_TOKEN_PREFIX_LEN]);
        assert_eq!(prefix.len(), API_TOKEN_PREFIX_LEN);
        assert_eq!(api_token_prefix("cow_abcdrest"), "cow_abcd");
        assert_eq!(ensure_api_token_name("  zed  ").unwrap(), "zed");
        assert!(ensure_api_token_name("   ").is_err());
        assert_eq!(
            api_token_ttl_secs(None).unwrap(),
            API_TOKEN_DEFAULT_TTL_SECS
        );
        assert_eq!(api_token_ttl_secs(Some(3_600)).unwrap(), 3_600);
        assert!(api_token_ttl_secs(Some(3_599)).is_err());
        assert!(api_token_ttl_secs(Some(API_TOKEN_DEFAULT_TTL_SECS + 1)).is_err());
    }

    #[test]
    fn metrics_scrape_refuses_forwarded_and_non_loopback() {
        let empty = header_map(&[]);
        assert!(metrics_scrape_allowed(loopback(), &empty));
        assert!(!metrics_scrape_allowed(
            SocketAddr::from(([10, 0, 0, 8], 3333)),
            &empty
        ));
        assert!(!metrics_scrape_allowed(
            loopback(),
            &header_map(&[("x-forwarded-for", "1.2.3.4")])
        ));
        assert!(!metrics_scrape_allowed(
            loopback(),
            &header_map(&[("x-real-ip", "1.2.3.4")])
        ));
        assert!(!metrics_scrape_allowed(
            loopback(),
            &header_map(&[("x-forwarded-host", "cowboy.example")])
        ));
        assert!(!metrics_scrape_allowed(
            loopback(),
            &header_map(&[("x-forwarded-proto", "https")])
        ));
    }

    #[test]
    fn rate_limiter_delays_after_five_failures_and_resets() {
        let limiter = AuthRateLimiter::default();
        for _ in 0..5 {
            limiter.record_failure("draven", "127.0.0.1");
        }
        assert_eq!(
            limiter.delay("draven", "127.0.0.1"),
            Some(Duration::from_secs(1))
        );
        limiter.record_failure("draven", "127.0.0.1");
        assert_eq!(
            limiter.delay("draven", "127.0.0.1"),
            Some(Duration::from_secs(2))
        );
        limiter.reset("draven", "127.0.0.1");
        assert_eq!(limiter.delay("draven", "127.0.0.1"), None);
    }
}
