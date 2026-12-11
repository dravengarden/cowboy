//! Document translation preferences are owner-only and their account and
//! Machine references are validated against the caller (req-9d4t6f).
use serde_json::{Value, json};

use crate::core::SessionOrigin;
use crate::server::preferences::update_value;
use crate::store::preferences::{DOC_TRANSLATION_SCOPE, PreferenceChange, person_only_scope};
use crate::store::provider_accounts::{Change, Mutation, MutationResult};
use crate::store::{ProductUser, Store};

const OWNER: &str = "33333333333333333333333333333333";
const OTHER: &str = "44444444444444444444444444444444";

async fn user(store: &Store, id: &str) {
    store
        .insert_user(&ProductUser {
            id: id.into(),
            username: format!("translation-{id}"),
            password_algo: "disabled".into(),
            password_hash: "!test-login-disabled".into(),
            created_at_ms: 1,
            updated_at_ms: 1,
            disabled_at_ms: None,
        })
        .await
        .unwrap();
}

async fn account(store: &Store, owner: &str, provider: &str, label: &str) -> String {
    let revision = store.provider_accounts(owner).await.unwrap().revision;
    let MutationResult::Applied(created) = store
        .mutate_provider_accounts(
            owner,
            &format!("create-{owner}-{provider}"),
            &Mutation {
                expected_revision: revision,
                change: Change::Create {
                    provider_id: provider.into(),
                    label: label.into(),
                },
            },
        )
        .await
        .unwrap()
    else {
        panic!("create {provider}")
    };
    created.account_id.as_str().to_owned()
}

#[tokio::test]
async fn doc_translation_preferences_are_person_only_and_validated() {
    let data = tempfile::tempdir().unwrap();
    let store = Store::connect("sqlite::memory:", data.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    user(&store, OWNER).await;
    user(&store, OTHER).await;
    let codex = account(&store, OWNER, "codex", "OpenAI · Pika").await;
    let claude = account(&store, OWNER, "claude-code", "Personal").await;
    let foreign = account(&store, OTHER, "codex", "Not mine").await;
    let enrollment = store
        .create_machine_enrollment("ovh", "OVH", 60)
        .await
        .unwrap();
    let key = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [29_u8; 32]);
    store
        .consume_machine_enrollment(&enrollment, &format!("ssh-ed25519 {key}"), &key)
        .await
        .unwrap();
    let state = crate::session_task_stop_tests::app_state(store.clone(), data.path()).await;
    let revision = || async {
        store
            .preferences(OWNER, DOC_TRANSLATION_SCOPE)
            .await
            .unwrap()
            .unwrap()
            .revision
    };
    let change = |revision: i64, changes: Value| PreferenceChange {
        scope: DOC_TRANSLATION_SCOPE.into(),
        expected_revision: revision,
        changes,
    };

    // Agents cannot rebind the translation account (person-only scope).
    assert!(person_only_scope(DOC_TRANSLATION_SCOPE));
    state.hub.create_local_session(
        "translation-agent".into(),
        "codex".into(),
        "/tmp".into(),
        "Agent".into(),
        SessionOrigin::Api,
        false,
    );
    let agent = state.hub.session_info("translation-agent").unwrap().meta;
    assert_eq!(
        update_value(
            &state,
            OWNER,
            "agent-write",
            &change(0, json!({"account_id": codex})),
            Some(&agent),
        )
        .await,
        Err("owner_only_preference")
    );

    // Only a Codex account the caller owns, and only an enrolled Machine.
    for (changes, code) in [
        (
            json!({"account_id": foreign}),
            "translation_account_invalid",
        ),
        (json!({"account_id": claude}), "translation_account_invalid"),
        (
            json!({"account_id": "55555555-5555-4555-8555-555555555555"}),
            "translation_account_invalid",
        ),
        (
            json!({"machine_id": "falcon"}),
            "translation_machine_invalid",
        ),
    ] {
        assert_eq!(
            update_value(
                &state,
                OWNER,
                &format!("refused-{changes}"),
                &change(0, changes.clone()),
                None
            )
            .await,
            Err(code),
            "{changes}"
        );
    }
    let saved = update_value(
        &state,
        OWNER,
        "bind",
        &change(0, json!({"account_id": codex, "machine_id": "ovh"})),
        None,
    )
    .await
    .unwrap();
    assert_eq!(saved["preferences"]["values"]["account_id"], codex);
    assert_eq!(saved["preferences"]["values"]["machine_id"], "ovh");
    // The idempotent receipt replays without revalidating.
    let replay = update_value(
        &state,
        OWNER,
        "bind",
        &change(0, json!({"account_id": codex, "machine_id": "ovh"})),
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        replay["preferences"]["revision"],
        saved["preferences"]["revision"]
    );

    // A later removed account never blocks editing other fields.
    let stale = json!({"account_id": "66666666-6666-4666-8666-666666666666"});
    let current = revision().await;
    store
        .update_preferences(OWNER, "stale", &change(current, stale))
        .await
        .unwrap();
    let edited = update_value(
        &state,
        OWNER,
        "enable",
        &change(revision().await, json!({"enabled": true})),
        None,
    )
    .await
    .unwrap();
    assert_eq!(edited["preferences"]["values"]["enabled"], true);
    // Null restores the default account and automatic placement.
    let reset = update_value(
        &state,
        OWNER,
        "reset",
        &change(
            revision().await,
            json!({"account_id": null, "machine_id": null}),
        ),
        None,
    )
    .await
    .unwrap();
    assert!(reset["preferences"]["values"]["account_id"].is_null());
    assert!(reset["preferences"]["values"]["machine_id"].is_null());
}
