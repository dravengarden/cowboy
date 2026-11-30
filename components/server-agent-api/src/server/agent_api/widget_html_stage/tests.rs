use super::super::widget_html::ByteBudget;
use super::*;
use crate::store::session_widgets::html_stages::{
    HTML_STAGED_BYTES_PER_SESSION, HTML_STAGES_PER_SESSION, StagedClaim,
};
use crate::store::session_widgets::{PublishOutcome, WriteExtras};
use crate::widgets::html::HTML_SOURCE_BYTES;

const GRANT: &str = "grant-1";

async fn store(sessions: &[&str]) -> (tempfile::TempDir, crate::store::Store) {
    let directory = tempfile::tempdir().unwrap();
    let store = crate::store::Store::connect("sqlite::memory:", directory.path().to_owned())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    for session in sessions {
        store
            .insert_session(&crate::store::fixtures::session(session))
            .await
            .unwrap();
    }
    (directory, store)
}

fn budget(burst: f64) -> CurrentBudget {
    std::sync::Arc::new(move || ByteBudget {
        burst,
        per_hour: 1.0,
    })
}

fn roomy() -> CurrentBudget {
    budget(64.0 * 1024.0 * 1024.0)
}

fn owner<'a>(session: &'a str, grant: &'a str) -> StageOwner<'a> {
    owner_at(session, grant, 0)
}

fn owner_at<'a>(session: &'a str, grant: &'a str, generation: i64) -> StageOwner<'a> {
    StageOwner {
        session_id: session,
        grant_id: grant,
        generation,
    }
}

fn b64(bytes: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn sha(bytes: &[u8]) -> String {
    use sha2::{Digest as _, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

struct Run<'a> {
    store: &'a crate::store::Store,
    session: &'a str,
    grant: &'a str,
    budget: CurrentBudget,
    now: i64,
    generation: i64,
}

impl Run<'_> {
    async fn call(&self, args: Value, operation: &str) -> Value {
        let now = self.now;
        step(
            self.store,
            owner_at(self.session, self.grant, self.generation),
            &self.budget,
            &args,
            operation,
            i64::MAX,
            &move || now,
        )
        .await
        .unwrap()
    }

    async fn begin(&self, operation: &str) -> String {
        let reply = self.call(json!({"step":"begin"}), operation).await;
        assert_eq!(reply["state"], "ok", "{reply}");
        reply["value"]["staged"].as_str().unwrap().to_owned()
    }

    async fn append(&self, staged: &str, offset: usize, chunk: &[u8]) -> Value {
        self.call(
            json!({"step":"append","staged":staged,"offset":offset,"base64":b64(chunk)}),
            "append",
        )
        .await
    }

    async fn seal(&self, staged: &str, bytes: &[u8]) -> Value {
        self.call(
            json!({"step":"seal","staged":staged,"bytes":bytes.len(),"sha256":sha(bytes)}),
            "seal",
        )
        .await
    }
}

fn code(reply: &Value) -> &str {
    reply["error"]["code"].as_str().unwrap_or("ok")
}

/// Chunks are appended in order: a retried chunk is answered without
/// being stored twice, a gap or overlap is refused with the upload's
/// length, and nothing is appended once the upload is sealed.
#[tokio::test]
async fn chunks_are_appended_in_order_and_retries_are_idempotent() {
    let (_dir, store) = store(&["stage-order"]).await;
    let run = Run {
        store: &store,
        session: "stage-order",
        grant: GRANT,
        budget: roomy(),
        now: 1_000,
        generation: 0,
    };
    let staged = run.begin("op-1").await;
    assert!(rules::valid_staged_id(&staged));
    // A retried begin answers the same upload.
    assert_eq!(run.begin("op-1").await, staged);
    let (first, second) = (b"<!doctype html>\n".as_slice(), b"<p>hi</p>\n".as_slice());
    assert_eq!(run.append(&staged, 0, first).await["value"]["bytes"], 16);
    assert_eq!(run.append(&staged, 0, first).await["value"]["bytes"], 16);
    let gap = run.append(&staged, 20, second).await;
    assert_eq!(
        (code(&gap), gap["bytes"].as_i64()),
        ("offset_mismatch", Some(16))
    );
    let overlap = run.append(&staged, 4, second).await;
    assert_eq!(code(&overlap), "offset_mismatch");
    assert_eq!(run.append(&staged, 16, second).await["value"]["bytes"], 26);
    let whole = [first, second].concat();
    let sealed = run.seal(&staged, &whole).await;
    assert_eq!(sealed["value"]["source"]["staged"], staged.as_str());
    assert_eq!(sealed["value"]["source"]["sha256"], sha(&whole));
    // Sealing again repeats the answer; appending is over.
    assert_eq!(run.seal(&staged, &whole).await["state"], "ok");
    assert_eq!(code(&run.append(&staged, 26, b"x").await), "sealed");
    // Chunks larger than 128 KiB are refused before anything is stored.
    let large = vec![b'x'; HTML_STAGE_CHUNK_BYTES + 1];
    let staged_large = run.begin("op-large").await;
    assert!(
        step(
            &store,
            owner("stage-order", GRANT),
            &run.budget,
            &json!({"step":"append","staged":staged_large,"offset":0,"base64":b64(&large)}),
            "a",
            i64::MAX,
            &|| 1_000,
        )
        .await
        .is_err()
    );
}

/// A seal names the exact size and digest; anything else is refused and the
/// upload stays open. A sealed document that is not an HTML source is
/// refused and its upload aborted.
#[tokio::test]
async fn seals_require_the_exact_bytes_and_digest() {
    let (_dir, store) = store(&["stage-seal"]).await;
    let run = Run {
        store: &store,
        session: "stage-seal",
        grant: GRANT,
        budget: roomy(),
        now: 1_000,
        generation: 0,
    };
    let staged = run.begin("op").await;
    let body = b"<!doctype html><p>x</p>";
    run.append(&staged, 0, body).await;
    let wrong_sha = run
        .call(
            json!({"step":"seal","staged":staged,"bytes":body.len(),"sha256":"0".repeat(64)}),
            "s",
        )
        .await;
    assert_eq!(code(&wrong_sha), "staged_mismatch");
    assert_eq!(wrong_sha["sealed"], false);
    let wrong_size = run
        .call(
            json!({"step":"seal","staged":staged,"bytes":body.len() - 1,"sha256":sha(body)}),
            "s",
        )
        .await;
    assert_eq!(code(&wrong_size), "staged_mismatch");
    assert_eq!(run.seal(&staged, body).await["state"], "ok");

    let invalid = run.begin("op-invalid").await;
    run.append(&invalid, 0, b"<p>no doctype</p>").await;
    let refused = run.seal(&invalid, b"<p>no doctype</p>").await;
    assert_eq!(
        (code(&refused), &refused["aborted"]),
        ("invalid_html", &json!(true))
    );
    assert_eq!(
        code(&run.append(&invalid, 17, b"x").await),
        "unknown_staged"
    );
}

/// Appended chunks are charged to the session's byte bucket; an expired
/// upload (and an aborted one, or a refused chunk) gives its bytes back.
#[tokio::test]
async fn staged_bytes_are_charged_and_refunded_on_expiry_abort_and_refusal() {
    let (_dir, store) = store(&["stage-refund"]).await;
    let session = "stage-refund";
    let chunk = vec![b'x'; 1000];
    let tight = budget(1000.0);
    let run = Run {
        store: &store,
        session,
        grant: GRANT,
        budget: std::sync::Arc::clone(&tight),
        now: 1_000,
        generation: 0,
    };
    let staged = run.begin("op").await;
    assert_eq!(run.append(&staged, 0, &chunk).await["value"]["bytes"], 1000);
    // The bucket is empty now.
    let limited = run.append(&staged, 1000, &chunk).await;
    assert_eq!(code(&limited), "rate_limited");
    // The upload expires; touching the session's staging refunds it.
    let later = Run {
        now: 1_000 + HTML_STAGE_TTL_MS,
        ..run
    };
    // The expiry job deletes it and gives its bytes back.
    expire(&store, &tight, later.now).await;
    assert_eq!(
        code(&later.append(&staged, 1000, &chunk).await),
        "unknown_staged"
    );
    // That refusal took nothing: a new upload can take 1000.
    let again = later.begin("op-2").await;
    assert_eq!(
        later.append(&again, 0, &chunk).await["value"]["bytes"],
        1000
    );
    // Aborting returns the bytes.
    let aborted = later
        .call(json!({"step":"abort","staged":again}), "abort")
        .await;
    assert_eq!(aborted["value"]["bytes"], 1000);
    let third = later.begin("op-3").await;
    assert_eq!(
        later.append(&third, 0, &chunk).await["value"]["bytes"],
        1000
    );
}

/// A session stages at most four uploads and 8 MiB at once, and one upload
/// holds at most one source.
#[tokio::test]
async fn staging_is_bounded_per_session() {
    let (_dir, store) = store(&["stage-limits"]).await;
    let run = Run {
        store: &store,
        session: "stage-limits",
        grant: GRANT,
        budget: roomy(),
        now: 1_000,
        generation: 0,
    };
    let mut uploads = Vec::new();
    for index in 0..HTML_STAGES_PER_SESSION {
        uploads.push(run.begin(&format!("op-{index}")).await);
    }
    assert_eq!(
        code(&run.call(json!({"step":"begin"}), "op-extra").await),
        "staging_limit"
    );
    let chunk = vec![b'x'; HTML_STAGE_CHUNK_BYTES];
    let per_upload = usize::try_from(HTML_STAGE_BYTES).unwrap() / HTML_STAGE_CHUNK_BYTES;
    for upload in &uploads[..2] {
        for index in 0..per_upload {
            let reply = run
                .append(upload, index * HTML_STAGE_CHUNK_BYTES, &chunk)
                .await;
            assert_eq!(reply["state"], "ok", "{reply}");
        }
    }
    // One upload holds one whole source…
    let over = run
        .append(&uploads[0], per_upload * HTML_STAGE_CHUNK_BYTES, b"x")
        .await;
    assert_eq!(code(&over), "html_limit");
    assert!(over["message"].as_str().unwrap().contains("4 MiB"));
    // …and the session two at once.
    assert_eq!(HTML_STAGED_BYTES_PER_SESSION, 2 * HTML_STAGE_BYTES);
    assert_eq!(HTML_STAGE_BYTES, i64::try_from(HTML_SOURCE_BYTES).unwrap());
    let session_bound = run.append(&uploads[2], 0, b"x").await;
    assert_eq!(code(&session_bound), "html_limit");
    assert!(session_bound["message"].as_str().unwrap().contains("8 MiB"));
    // Aborting one makes room again.
    run.call(json!({"step":"abort","staged":uploads[1]}), "a")
        .await;
    assert_eq!(run.append(&uploads[2], 0, b"x").await["state"], "ok");
    run.call(json!({"step":"abort","staged":uploads[3]}), "a")
        .await;
    assert_eq!(run.begin("op-fresh").await.len(), 36);
}

/// An upload is bound to the worker grant that began it and to the
/// transcript generation: another grant can neither append, seal nor
/// publish it, and Clear deletes it.
#[tokio::test]
async fn uploads_are_bound_to_their_grant_and_cleared_with_the_transcript() {
    let (_dir, store) = store(&["stage-bound"]).await;
    let session = "stage-bound";
    let run = Run {
        store: &store,
        session,
        grant: GRANT,
        budget: roomy(),
        now: 1_000,
        generation: 0,
    };
    let other = Run {
        grant: "grant-2",
        budget: roomy(),
        ..run
    };
    let body = b"<!doctype html><p>bound</p>";
    let staged = run.begin("op").await;
    assert_eq!(
        code(&other.append(&staged, 0, body).await),
        "unknown_staged"
    );
    run.append(&staged, 0, body).await;
    assert_eq!(code(&other.seal(&staged, body).await), "unknown_staged");
    assert_eq!(run.seal(&staged, body).await["state"], "ok");
    assert!(
        store
            .sealed_html_stage(owner(session, "grant-2"), &staged, &sha(body), 1_000)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .sealed_html_stage(owner(session, GRANT), &staged, &sha(body), 1_000)
            .await
            .unwrap()
            .is_some()
    );
    // Clear deletes the session's uploads; a step admitted before it is
    // refused as cleared.
    store.clear_events(session, 0).await.unwrap();
    assert_eq!(code(&run.seal(&staged, body).await), "cleared");
    let after = Run {
        generation: 1,
        budget: roomy(),
        ..run
    };
    assert_eq!(code(&after.seal(&staged, body).await), "unknown_staged");
    assert!(
        store
            .sealed_html_stage(owner_at(session, GRANT, 1), &staged, &sha(body), 1_000)
            .await
            .unwrap()
            .is_none()
    );
    // The operation's receipt outlives its upload: retrying it answers that
    // the upload is gone instead of beginning another; a new operation
    // begins a fresh upload with a fresh id.
    assert_eq!(
        code(&after.call(json!({"step":"begin"}), "op").await),
        "staged_gone"
    );
    let fresh = after.begin("op-new").await;
    assert_ne!(fresh, staged);
    assert_eq!(code(&after.append(&fresh, 0, body).await), "ok");
}

/// A publish consumes its sealed upload in the widget write's transaction:
/// the upload becomes one version, and a second publish naming it (or one
/// naming another grant's upload) is refused without writing anything.
#[tokio::test]
async fn a_publish_consumes_its_upload_exactly_once() {
    let (_dir, store) = store(&["stage-publish"]).await;
    let session = "stage-publish";
    let run = Run {
        store: &store,
        session,
        grant: GRANT,
        budget: roomy(),
        now: chrono::Utc::now().timestamp_millis(),
        generation: 0,
    };
    let body = b"<!doctype html><p>published</p>";
    let staged = run.begin("op").await;
    run.append(&staged, 0, body).await;
    run.seal(&staged, body).await;
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
        "title":"P","fallback":"f","html":{"sha256":sha(body),"bytes":body.len(),"version":1}}});
    let publish = |widget: &'static str, grant: &'static str| {
        let (store, document, staged) = (store.clone(), document.clone(), staged.clone());
        async move {
            let claim = StagedClaim {
                staged_id: staged,
                grant_id: grant.to_owned(),
                sha256: sha(body),
            };
            store
                .publish_session_widget(
                    &store.widget_write_now(session).await.unwrap(),
                    widget,
                    &document,
                    chrono::Utc::now().timestamp_millis(),
                    WriteExtras {
                        staged: Some(&claim),
                        ..Default::default()
                    },
                )
                .await
                .unwrap()
        }
    };
    assert_eq!(
        publish("w-other", "grant-2").await,
        PublishOutcome::StagedGone
    );
    assert!(matches!(
        publish("w1", GRANT).await,
        PublishOutcome::Committed(_)
    ));
    assert_eq!(publish("w2", GRANT).await, PublishOutcome::StagedGone);
    assert!(store.session_widget(session, "w2").await.unwrap().is_none());
    assert!(
        store
            .session_widget(session, "w-other")
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(code(&run.seal(&staged, body).await), "unknown_staged");
}

/// `cowboy widget html-upload` end to end against this Controller's steps
/// and store: the CLI's client streams a document of several chunks through
/// one exchange per action, survives a lost reply (it resends the same
/// idempotent step), and its printed `source` publishes once.
#[tokio::test]
async fn the_cli_upload_round_trips_through_the_controller_steps() {
    use crate::managed_calls::html_upload::{CHUNK_BYTES, upload};
    use crate::managed_calls::protocol::Action;
    let (_dir, store) = store(&["stage-cli"]).await;
    let session = "stage-cli";
    let budget = roomy();
    let body = format!(
        "<!doctype html>\n<p>{}</p>\n",
        "cli upload ".repeat(3 * CHUNK_BYTES / 11)
    )
    .into_bytes();
    assert!(body.len() > 2 * CHUNK_BYTES);
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let exchange = |action: Action| {
        let (store, budget, calls) = (store.clone(), budget.clone(), calls.clone());
        async move {
            let Action::AgentInvoke {
                action,
                arguments,
                operation,
            } = action
            else {
                panic!("an agent action")
            };
            assert_eq!(action, "widgets.html_stage");
            assert!(action_fits(&arguments));
            let reply = step(
                &store,
                owner(session, GRANT),
                &budget,
                &arguments,
                operation.as_deref().unwrap(),
                i64::MAX,
                &wall_clock_ms,
            )
            .await
            .unwrap();
            // The second exchange (the first append) applies, but its
            // reply is lost on the way back.
            if calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 1 {
                return json!({"schema":1,"state":"error",
                    "error":{"code":"gateway_unavailable","admission":"unknown"}});
            }
            reply
        }
    };
    let sealed = upload(&body, Some(&sha(&body)), "html-upload-test", exchange)
        .await
        .unwrap();
    assert_eq!(sealed["bytes"], body.len());
    assert_eq!(sealed["sha256"], sha(&body));
    let source = &sealed["source"];
    let claim = StagedClaim {
        staged_id: source["staged"].as_str().unwrap().to_owned(),
        grant_id: GRANT.to_owned(),
        sha256: source["sha256"].as_str().unwrap().to_owned(),
    };
    assert_eq!(
        store
            .sealed_html_stage(
                owner(session, GRANT),
                &claim.staged_id,
                &claim.sha256,
                chrono::Utc::now().timestamp_millis(),
            )
            .await
            .unwrap()
            .as_deref(),
        Some(body.as_slice())
    );
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
        "title":"P","fallback":"f","html":{"sha256":claim.sha256,"bytes":body.len(),"version":1}}});
    let published = store
        .publish_session_widget(
            &store.widget_write_now(session).await.unwrap(),
            "w",
            &document,
            chrono::Utc::now().timestamp_millis(),
            WriteExtras {
                staged: Some(&claim),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(matches!(published, PublishOutcome::Committed(_)));
}

fn action_fits(arguments: &Value) -> bool {
    serde_json::to_vec(arguments).unwrap().len() <= crate::agent_api::MAX_SOURCE_BYTES
}

/// A Service configuration with `widgets.html_apps` set to `enabled`.
fn config(enabled: bool) -> crate::config::Handle {
    let handle = crate::config::Handle::new(crate::config::Config::defaults(
        crate::config::Scope::Service,
    ));
    let report = crate::config::check_text(
        crate::config::Scope::Service,
        &format!("schema = 1\n[widgets]\nhtml_apps = {enabled}\n"),
        None,
    );
    assert!(report.is_valid(), "{}", report.render_text());
    handle.reload(&report).unwrap();
    handle
}

/// `widgets.html_apps` is off by default and refuses every staging step
/// while off; turning it on admits them, live.
#[test]
fn staging_is_refused_while_html_apps_are_disabled() {
    let defaults = crate::config::Handle::new(crate::config::Config::defaults(
        crate::config::Scope::Service,
    ));
    assert!(!rules::enabled(&defaults));
    let refusal = refused_while_disabled(&defaults).expect("refused by default");
    assert_eq!(code(&refusal), "html_apps_disabled");
    assert!(
        refusal["message"]
            .as_str()
            .unwrap()
            .contains("HTML apps are disabled on this Controller")
    );
    assert_eq!(refused_while_disabled(&config(false)), Some(refusal));
    assert_eq!(refused_while_disabled(&config(true)), None);
}

/// A retried chunk whose first reply was lost is answered from the stored
/// chunk before anything is charged: it succeeds even when the original
/// append spent the whole byte budget.
#[tokio::test]
async fn a_committed_chunk_retry_is_never_charged() {
    let (_dir, store) = store(&["stage-replay"]).await;
    let run = Run {
        store: &store,
        session: "stage-replay",
        grant: GRANT,
        budget: budget(1000.0),
        now: 1_000,
        generation: 0,
    };
    let staged = run.begin("op").await;
    let chunk = vec![b'x'; 1000];
    assert_eq!(run.append(&staged, 0, &chunk).await["value"]["bytes"], 1000);
    let retried = run.append(&staged, 0, &chunk).await;
    assert_eq!(
        (code(&retried), &retried["value"]["bytes"]),
        ("ok", &json!(1000))
    );
    // A chunk that would add data is charged, and the bucket is empty.
    assert_eq!(code(&run.append(&staged, 1000, b"y").await), "rate_limited");
}

/// Upload ids are random and never reused: a retried begin answers its
/// own upload, or that it is gone, and never begins a second one, so a
/// delayed abort of the first can never delete a later upload.
#[tokio::test]
async fn upload_ids_are_never_reused_by_a_retried_begin() {
    let (_dir, store) = store(&["stage-ids"]).await;
    let run = Run {
        store: &store,
        session: "stage-ids",
        grant: GRANT,
        budget: roomy(),
        now: 1_000,
        generation: 0,
    };
    let first = run.begin("op-1").await;
    assert_eq!(run.begin("op-1").await, first, "a retry answers its upload");
    let aborted = run.call(json!({"step":"abort","staged":first}), "a").await;
    assert_eq!(aborted["value"]["status"], "aborted");
    let retried = run.call(json!({"step":"begin"}), "op-1").await;
    assert_eq!(
        (code(&retried), retried["staged"].as_str()),
        ("staged_gone", Some(first.as_str()))
    );
    let second = run.begin("op-2").await;
    assert_ne!(second, first);
    assert_eq!(
        code(&run.append(&second, 0, b"<!doctype html>").await),
        "ok"
    );
    // The first upload's delayed abort names only the first upload.
    let late = run.call(json!({"step":"abort","staged":first}), "a").await;
    assert_eq!(code(&late), "unknown_staged");
    assert_eq!(
        run.append(&second, 15, b"x").await["value"]["bytes"],
        16,
        "the later upload survived"
    );
}

/// The one expiry path deletes every expired upload and refunds each
/// session the bytes its uploads held; a live upload is untouched.
#[tokio::test]
async fn expiry_refunds_each_session_its_bytes() {
    let (_dir, store) = store(&["stage-exp-a", "stage-exp-b"]).await;
    let tight = budget(1000.0);
    let chunk = vec![b'x'; 1000];
    let mut staged = Vec::new();
    for session in ["stage-exp-a", "stage-exp-b"] {
        let run = Run {
            store: &store,
            session,
            grant: GRANT,
            budget: std::sync::Arc::clone(&tight),
            now: 1_000,
            generation: 0,
        };
        let upload = run.begin("op").await;
        assert_eq!(run.append(&upload, 0, &chunk).await["state"], "ok");
        assert_eq!(code(&run.append(&upload, 1000, b"y").await), "rate_limited");
        staged.push(upload);
    }
    // Before the TTL nothing goes.
    expire(&store, &tight, 1_000 + HTML_STAGE_TTL_MS - 1).await;
    for session in ["stage-exp-a", "stage-exp-b"] {
        let run = Run {
            store: &store,
            session,
            grant: GRANT,
            budget: std::sync::Arc::clone(&tight),
            now: 1_000,
            generation: 0,
        };
        assert_eq!(code(&run.call(json!({"step":"begin"}), "op").await), "ok");
    }
    expire(&store, &tight, 1_000 + HTML_STAGE_TTL_MS).await;
    for (session, upload) in ["stage-exp-a", "stage-exp-b"].into_iter().zip(&staged) {
        let run = Run {
            store: &store,
            session,
            grant: GRANT,
            budget: std::sync::Arc::clone(&tight),
            now: 1_000 + HTML_STAGE_TTL_MS,
            generation: 0,
        };
        assert_eq!(
            code(&run.append(upload, 1000, b"y").await),
            "unknown_staged"
        );
        // Refunded: a new upload takes the whole bucket again.
        let fresh = run.begin("op-after").await;
        assert_eq!(run.append(&fresh, 0, &chunk).await["state"], "ok");
    }
}

/// While `widgets.html_apps` is off an `html_app` document is refused on
/// publish and update with a clear message; any other widget is not, and
/// turning the setting on admits it.
#[test]
fn html_app_writes_are_refused_while_disabled() {
    use super::super::widgets::html_apps_refusal;
    let html = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
        "title":"P","fallback":"f","source":{"html":"<!doctype html><p>x</p>"}}});
    let text = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"text","text":"t"}});
    let refusal = html_apps_refusal(&config(false), &html).expect("refused while disabled");
    assert_eq!(code(&refusal), "html_apps_disabled");
    assert_eq!(refusal["message"], rules::DISABLED);
    assert!(rules::DISABLED.starts_with("HTML apps are disabled on this Controller"));
    assert_eq!(html_apps_refusal(&config(false), &text), None);
    assert_eq!(html_apps_refusal(&config(true), &html), None);
}
