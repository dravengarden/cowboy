//! Short-lived private overflow. The existing gateway authorizes every
//! request; the cache additionally binds each entry to the exact service,
//! owner, session and grant that produced it. No persistent data or new
//! credential is introduced.

use std::sync::LazyLock;

use blitz_protocol::{
    ResourceUri, now_ms,
    rmcp::model::{CacheScope, CallToolResult},
};
use blitz_resources::{CacheHint, MemoryOverflowStore, OverflowPolicy, OverflowStore};
use serde_json::{Value, json};

use super::{AppState, Arc, Grant, SessionMeta, actions, error, largest_fields};
use crate::agent_api::{MAX_REPLY_BYTES, MAX_RESULT_BYTES};

const TTL_MS: u64 = 120_000;
const MAX_ENTRIES: usize = 128;
const MAX_STORED_BYTES: usize = 16 * 1024 * 1024;

static STORE: LazyLock<MemoryOverflowStore> = LazyLock::new(|| {
    MemoryOverflowStore::new(
        ResourceUri::new(cowboy::agent_mcp::OVERFLOW_ROOT).expect("overflow namespace"),
        MAX_ENTRIES,
        MAX_STORED_BYTES,
    )
    .expect("valid overflow bounds")
});

pub(super) fn principal(service: &str, meta: &SessionMeta, grant: &Grant) -> Option<String> {
    if grant.parent_session_id != meta.id || !grant.agent_api {
        return None;
    }
    let owner = meta.owner_user_id.as_deref()?;
    let scope = json!([
        service,
        owner,
        meta.id,
        grant.grant_id,
        grant.agent_actions,
        grant.mcp
    ]);
    Some(
        blitz_security::lockfile::snapshot_digest(&scope)
            .ok()?
            .into_string(),
    )
}

pub(super) fn spill(principal: &str, value: &Value) -> Option<Value> {
    spill_at(&*STORE, principal, value, now_ms().ok()?)
}

fn spill_at(store: &dyn OverflowStore, principal: &str, value: &Value, now: u64) -> Option<Value> {
    // This is an extension to the inline structured-result budget, not a
    // way around the sandbox's existing 256 KiB output/broker ceilings.
    // Unstructured text still requires an explicit projection/window.
    if !value.is_object() && !value.is_array() {
        return None;
    }
    let bytes = serde_json::to_vec(value).ok()?.len();
    if !(MAX_RESULT_BYTES + 1..=MAX_REPLY_BYTES).contains(&bytes) {
        return None;
    }
    let mut full = CallToolResult::default();
    full.is_error = Some(false);
    full.structured_content = Some(value.clone());
    let policy = OverflowPolicy::new(
        MAX_RESULT_BYTES,
        CacheHint::new(TTL_MS, CacheScope::Private),
    );
    let payload = policy.plan(&full).ok()??;
    let uri = store.put(&payload, principal, now).ok()?;
    let link = blitz_protocol::to_json(&payload.link(&uri)).ok()?;
    Some(json!({
        "schema":1, "state":"ok",
        "value":{"overflow":true,"resource_uri":uri.as_str(),"sizeBytes":bytes,
            "largest":largest_fields(value),"ttlMs":TTL_MS,
            "message":"Read the resource for the full original value in structuredContent."},
        "resource_link":link["content"][0],
    }))
}

pub(super) async fn read_for_parent(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    grant: &Grant,
    uri: &str,
) -> Value {
    if actions::read_parent(&state.hub, state.store.as_ref(), meta)
        .await
        .is_err()
    {
        return error("not_found");
    }
    let Some(scope) = principal(&state.service_id, meta, grant) else {
        return error("not_found");
    };
    let Some(resource) = now_ms()
        .ok()
        .and_then(|now| read_at(&*STORE, &scope, uri, now))
    else {
        return error("not_found");
    };
    json!({"schema":1,"state":"ok","value":resource})
}

fn read_at(store: &dyn OverflowStore, principal: &str, uri: &str, now: u64) -> Option<Value> {
    // Use the same exact URI validation as the MCP shim.
    cowboy::agent_mcp::overflow_read_code(uri)?;
    let uri = ResourceUri::new(uri).ok()?;
    let result = store.read(&uri, principal, now).ok()?;
    blitz_protocol::to_json(&result).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_api::MAX_RESULT_BYTES;

    fn store(entries: usize, bytes: usize) -> MemoryOverflowStore {
        MemoryOverflowStore::new(
            ResourceUri::new(cowboy::agent_mcp::OVERFLOW_ROOT).unwrap(),
            entries,
            bytes,
        )
        .unwrap()
    }

    #[test]
    fn structured_overflow_is_private_bounded_expiring_and_lossless() {
        let store = store(2, MAX_STORED_BYTES);
        let value = json!({"rows":[{"text":"中".repeat(MAX_RESULT_BYTES)}]});
        let result = spill_at(&store, "owner/session/grant-a", &value, 100).unwrap();
        let uri = result["value"]["resource_uri"].as_str().unwrap();
        assert!(uri.starts_with(cowboy::agent_mcp::OVERFLOW_ROOT));
        assert_eq!(result["resource_link"]["uri"], uri);
        assert_eq!(result["resource_link"]["type"], "resource_link");
        assert_eq!(result["value"]["overflow"], true);
        assert!(serde_json::to_vec(&result).unwrap().len() < MAX_RESULT_BYTES);
        let resource = read_at(&store, "owner/session/grant-a", uri, 101).unwrap();
        assert_eq!(resource["cacheScope"], "private");
        assert_eq!(resource["ttlMs"], TTL_MS - 1);
        let full: Value =
            serde_json::from_str(resource["contents"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(full["structuredContent"], value);
        for other in [
            "owner/session/grant-b",
            "owner/other-session/grant-a",
            "other-owner/session/grant-a",
        ] {
            assert!(read_at(&store, other, uri, 101).is_none(), "{other}");
        }
        assert!(read_at(&store, "owner/session/grant-a", uri, 100 + TTL_MS).is_none());
    }

    #[tokio::test]
    async fn controller_read_is_bound_to_the_real_parent_and_grant() {
        use crate::server::capability_exposure::test_support::Fixture;
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        let owner = fixture.add("overflow-owner", "codex", false).await;
        let other = fixture.add("overflow-other", "codex", false).await;
        let mut grant = Grant {
            grant_id: "overflow-grant".into(),
            parent_session_id: owner.id.clone(),
            agent_api: true,
            agent_actions: true,
            mcp: false,
        };
        let value = json!({"rows":"x".repeat(MAX_RESULT_BYTES + 1)});
        let scope = principal(&state.service_id, &owner, &grant).unwrap();
        let result =
            super::super::finish(true, json!({"value":value}), |value| spill(&scope, value));
        let uri = result["value"]["resource_uri"].as_str().unwrap();
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        let connection =
            state
                .machine_control
                .install("hawk".into(), "overflow-epoch".into(), true, 63, tx);
        let ledger = crate::managed_calls::service::Ledger::for_parent(
            state.store.as_ref().unwrap().clone(),
            &state.service_id,
            &owner,
        )
        .unwrap();
        let reply = super::super::read(
            state,
            &connection,
            &grant,
            &owner,
            &ledger,
            super::super::Program {
                code: cowboy::agent_mcp::overflow_read_code(uri).unwrap(),
                typescript: false,
                module: false,
                timeout_ms: 5000,
            },
        )
        .await;
        assert_eq!(reply["state"], "ok", "{reply}");
        let text = reply["value"]["contents"][0]["text"].as_str().unwrap();
        let full: Value = serde_json::from_str(text).unwrap();
        assert_eq!(full["structuredContent"], value);
        // The same owner cannot read another session's resource, even with
        // the same grant-ID string. Rotating the original grant also denies.
        grant.parent_session_id = other.id.clone();
        assert_eq!(
            read_for_parent(state, &other, &grant, uri).await["error"]["code"],
            "not_found"
        );
        assert!(principal(&state.service_id, &owner, &grant).is_none());
        grant.parent_session_id = owner.id.clone();
        grant.grant_id = "replacement-grant".into();
        assert_eq!(
            read_for_parent(state, &owner, &grant, uri).await["error"]["code"],
            "not_found"
        );
    }

    #[test]
    fn overflow_refuses_scalars_unbounded_values_and_full_store_without_links() {
        let store = store(1, MAX_STORED_BYTES);
        let value = json!({"data":"x".repeat(MAX_RESULT_BYTES + 1)});
        assert!(
            spill_at(
                &store,
                "session",
                &json!("x".repeat(MAX_RESULT_BYTES + 1)),
                10
            )
            .is_none()
        );
        assert!(spill_at(&store, "session", &json!([1]), 10).is_none());
        assert!(
            spill_at(
                &store,
                "session",
                &json!(["x".repeat(MAX_REPLY_BYTES + 1)]),
                10
            )
            .is_none()
        );
        assert!(spill_at(&store, "session", &value, 10).is_some());
        assert!(spill_at(&store, "session", &value, 11).is_none());
        assert!(spill_at(&store, "session", &value, 10 + TTL_MS).is_some());
        assert!(spill_at(&self::store(1, MAX_RESULT_BYTES), "session", &value, 10).is_none());
    }
}
