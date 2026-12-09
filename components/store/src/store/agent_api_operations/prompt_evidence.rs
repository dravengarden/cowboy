//! Read the watch's own turn from canonical durable events, even after its
//! echo has left the Controller's bounded transcript.
use super::{StorageBackend, Store};
use crate::store::observed_sql as sql;
use anyhow::{Context, Result};
use serde_json::Value;

#[derive(Debug, PartialEq, Eq)]
pub enum DurablePromptBoundary {
    Open,
    Finished {
        stop_reason: String,
        end_seq: u64,
        final_text: String,
        tool_calls: u32,
        usage: Option<crate::agent_model::TurnUsage>,
    },
    Interrupted,
}

#[derive(Debug, PartialEq, Eq)]
pub struct DurablePromptEvidence {
    pub echo_seq: u64,
    pub boundary: DurablePromptBoundary,
}

/// Collect the final assistant message walking backwards. This mirrors the
/// message-selection rule of the Hub's managed-turn reader: advisory and
/// steering updates do not end the answer, and a native message ID change
/// or a non-advisory update ends the preceding message.
pub struct FinalAssistantText {
    after_answer: bool,
    message_id: Option<String>,
    chunks: Vec<String>,
    identified_len: usize,
}

impl FinalAssistantText {
    pub fn new(provider: &str, version: &str) -> Self {
        Self {
            // This is the first Antigravity release whose proxy validates
            // the marker (stripping any native copy of it).
            after_answer: provider == "antigravity"
                && semver::Version::parse(version)
                    .is_ok_and(|version| version >= semver::Version::new(0, 2, 15)),
            message_id: None,
            chunks: Vec::new(),
            identified_len: 0,
        }
    }

    /// Returns false when the preceding rows cannot belong to the answer.
    pub fn push(&mut self, update: &Value) -> bool {
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                let id = update["messageId"].as_str();
                if id.is_some_and(|id| self.message_id.as_deref().is_some_and(|known| known != id))
                {
                    return false;
                }
                if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                    self.chunks.push(text.to_owned());
                }
                if let Some(id) = id {
                    self.message_id.get_or_insert_with(|| id.to_owned());
                    self.identified_len = self.chunks.len();
                }
                true
            }
            Some(
                "user_message_chunk"
                | "agent_thought_chunk"
                | "usage_update"
                | "available_commands_update"
                | "current_mode_update"
                | "config_option_update"
                | "notice",
            )
            | None => true,
            Some(_) => {
                self.after_answer
                    && update.pointer("/_meta/cowboy.dev~1afterAnswer") == Some(&Value::Bool(true))
            }
        }
    }

    pub fn finish(mut self) -> String {
        if self.message_id.is_some() {
            // Unlabelled chunks may continue a labelled message, but any
            // before its first ID belonged to the preceding message.
            self.chunks.truncate(self.identified_len);
        }
        self.chunks.into_iter().rev().collect()
    }
}

const PAGE_ROWS: i64 = 256;

// Keep the two backends' boundary and summary predicates in lockstep. The
// read transaction gives all pages and the count the same transcript snapshot
// (including when Clear commits concurrently).
macro_rules! read_evidence {
    ($name:ident, $finished:ident, $pool:ty, $db:ty, $begin:literal, $cmid:literal, $update:literal,
        $kind:literal, $delivery:literal, $tool_id:literal) => {
        async fn $name(
            pool: &$pool,
            session_id: &str,
            cmid: &str,
        ) -> Result<Option<DurablePromptEvidence>> {
            let mut tx = sql::begin_with(pool, $begin).await?;
            let echo: Option<i64> = sql::query_scalar(concat!(
                "SELECT MAX(seq) FROM events WHERE session_id = $1 AND ",
                $cmid,
                " = $2 AND ",
                $update,
                " = 'user_message_chunk'"
            ))
            .bind(session_id)
            .bind(cmid)
            .fetch_one(&mut *tx)
            .await?;
            let Some(echo) = echo else {
                sql::commit(tx).await?;
                return Ok(None);
            };
            let boundary: Option<(i64, Value)> = sql::query_as(concat!(
                "SELECT seq, payload FROM events WHERE session_id = $1 AND seq > $2 AND (",
                $kind,
                " = 'turn_end' OR (",
                $update,
                " = 'user_message_chunk' AND ",
                $cmid,
                " IS NOT NULL AND ",
                $cmid,
                " <> $3 AND COALESCE(",
                $delivery,
                ", '') <> 'current_turn')) ORDER BY seq ASC LIMIT 1"
            ))
            .bind(session_id)
            .bind(echo)
            .bind(cmid)
            .fetch_optional(&mut *tx)
            .await?;
            let boundary = match boundary {
                None => DurablePromptBoundary::Open,
                Some((_, payload)) if payload["kind"] != "turn_end" => {
                    DurablePromptBoundary::Interrupted
                }
                Some((end, payload)) => $finished(&mut tx, session_id, echo, end, &payload).await?,
            };
            sql::commit(tx).await?;
            Ok(Some(DurablePromptEvidence {
                echo_seq: u64::try_from(echo)?,
                boundary,
            }))
        }

        async fn $finished(
            tx: &mut sqlx::Transaction<'_, $db>,
            session_id: &str,
            echo: i64,
            end: i64,
            payload: &Value,
        ) -> Result<DurablePromptBoundary> {
            let stop_reason = payload["stop_reason"]
                .as_str()
                .context("missing durable prompt stop reason")?
                .to_owned();
            let tool_calls: i64 = sql::query_scalar(concat!(
                "SELECT COUNT(DISTINCT NULLIF(",
                $tool_id,
                ", '')) + ",
                "COUNT(CASE WHEN ",
                $update,
                " = 'tool_call' AND COALESCE(",
                $tool_id,
                ", '') = '' THEN 1 END) FROM events ",
                "WHERE session_id = $1 AND seq > $2 AND seq < $3 AND ",
                $update,
                " IN ('tool_call', 'tool_call_update')"
            ))
            .bind(session_id)
            .bind(echo)
            .bind(end)
            .fetch_one(&mut **tx)
            .await?;
            let (provider, version): (String, String) =
                sql::query_as("SELECT provider, provider_version FROM sessions WHERE id = $1")
                    .bind(session_id)
                    .fetch_one(&mut **tx)
                    .await?;
            let mut answer = FinalAssistantText::new(&provider, &version);
            let mut cursor = end;
            'pages: loop {
                let rows: Vec<(i64, Value)> = sql::query_as(
                    "SELECT seq, payload FROM events WHERE session_id = $1 AND seq > $2 \
                     AND seq < $3 ORDER BY seq DESC LIMIT $4",
                )
                .bind(session_id)
                .bind(echo)
                .bind(cursor)
                .bind(PAGE_ROWS)
                .fetch_all(&mut **tx)
                .await?;
                let Some((first_seq, _)) = rows.last() else {
                    break;
                };
                cursor = *first_seq;
                for (_, payload) in &rows {
                    if let Some(update) = payload.get("update")
                        && !answer.push(update)
                    {
                        break 'pages;
                    }
                }
            }
            Ok(DurablePromptBoundary::Finished {
                stop_reason,
                end_seq: u64::try_from(end)?,
                final_text: answer.finish(),
                tool_calls: u32::try_from(tool_calls).unwrap_or(u32::MAX),
                usage: payload
                    .get("usage")
                    .filter(|value| !value.is_null())
                    .and_then(|value| serde_json::from_value(value.clone()).ok()),
            })
        }
    };
}

read_evidence!(
    read_postgres,
    read_finished_postgres,
    sqlx::PgPool,
    sqlx::Postgres,
    "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    "payload->>'cmid'",
    "payload->'update'->>'sessionUpdate'",
    "payload->>'kind'",
    "payload->'update'->'_meta'->>'cowboyDelivery'",
    "payload->'update'->>'toolCallId'"
);

read_evidence!(
    read_sqlite,
    read_finished_sqlite,
    sqlx::SqlitePool,
    sqlx::Sqlite,
    "BEGIN",
    "json_extract(payload, '$.cmid')",
    "json_extract(payload, '$.update.sessionUpdate')",
    "json_extract(payload, '$.kind')",
    "json_extract(payload, '$.update._meta.cowboyDelivery')",
    "json_extract(payload, '$.update.toolCallId')"
);

impl Store {
    pub async fn prompt_turn_evidence(
        &self,
        session_id: &str,
        cmid: &str,
    ) -> Result<Option<DurablePromptEvidence>> {
        match &self.backend {
            StorageBackend::Postgres(db) => read_postgres(&db.pool, session_id, cmid).await,
            StorageBackend::Sqlite(db) => read_sqlite(&db.pool, session_id, cmid).await,
        }
    }

    pub async fn has_unretired_prompt_dispatch(
        &self,
        session_id: &str,
        cmid: &str,
    ) -> Result<bool> {
        // The existing PostgreSQL and SQLite retirement migrations both use
        // INTEGER (0/1), not a PostgreSQL boolean.
        match &self.backend {
            StorageBackend::Postgres(db) => Ok(sql::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM prompt_dispatches WHERE session_id = $1 AND cmid = $2 AND undelivered_retired = 0)",
            ).bind(session_id).bind(cmid).fetch_one(&db.pool).await?),
            StorageBackend::Sqlite(db) => Ok(sql::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM prompt_dispatches WHERE session_id = ?1 AND cmid = ?2 AND undelivered_retired = 0)",
            ).bind(session_id).bind(cmid).fetch_one(&db.pool).await?),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_model::Event;
    use crate::model::Envelope;
    use crate::prompt_origin::{DeliveryOrigin, PromptDispatchRecord};
    use serde_json::json;

    const SESSION: &str = "prompt-evidence-target";

    fn update(seq: u64, cmid: Option<&str>, update: Value) -> Envelope {
        Envelope {
            session_id: SESSION.into(),
            seq,
            event: Event::Update { update },
            cmid: cmid.map(str::to_owned),
        }
    }

    fn echo(seq: u64, cmid: &str, steering: bool) -> Envelope {
        let mut row = json!({
            "sessionUpdate": "user_message_chunk",
            "content": {"type": "text", "text": "brief"}
        });
        if steering {
            row["_meta"] = json!({"cowboyDelivery":"current_turn"});
        }
        update(seq, Some(cmid), row)
    }

    fn message(seq: u64, id: Option<&str>, text: &str) -> Envelope {
        let mut row =
            json!({"sessionUpdate":"agent_message_chunk", "content":{"type":"text", "text":text}});
        if let Some(id) = id {
            row["messageId"] = json!(id);
        }
        update(seq, None, row)
    }

    fn end(seq: u64) -> Envelope {
        Envelope {
            session_id: SESSION.into(),
            seq,
            event: Event::TurnEnd {
                stop_reason: "end_turn".into(),
                usage: None,
            },
            cmid: None,
        }
    }

    async fn append(store: &Store, events: &[Envelope]) {
        store
            .upsert_event_batch(events, &std::collections::HashMap::new())
            .await
            .unwrap();
    }

    async fn evidence(store: &Store, cmid: &str) -> Option<DurablePromptEvidence> {
        store.prompt_turn_evidence(SESSION, cmid).await.unwrap()
    }

    #[tokio::test]
    async fn sqlite_prompt_evidence() {
        exercise("sqlite::memory:").await;
    }

    #[tokio::test]
    #[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
    async fn postgres_prompt_evidence() {
        exercise(&std::env::var("COWBOY_TEST_POSTGRES_URL").unwrap()).await;
    }

    async fn exercise(url: &str) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect(url, directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let mut meta = crate::store::fixtures::session(SESSION);
        meta.provider = "antigravity".into();
        meta.provider_version = "0.2.15".into();
        store.insert_session(&meta).await.unwrap();

        exercise_open(&store).await;
        exercise_finished(&store).await;
        exercise_interrupted(&store).await;
        exercise_dispatch(&store).await;
    }

    async fn exercise_open(store: &Store) {
        assert_eq!(evidence(store, "brief").await, None);
        append(
            store,
            &[
                echo(1, "brief", false),
                echo(2, "brief", false),
                echo(3, "steer", true),
            ],
        )
        .await;
        assert_eq!(
            evidence(store, "brief").await,
            Some(DurablePromptEvidence {
                echo_seq: 2,
                boundary: DurablePromptBoundary::Open,
            })
        );
    }

    async fn exercise_finished(store: &Store) {
        append(
            store,
            &[
                update(
                    4,
                    None,
                    json!({"sessionUpdate":"tool_call", "toolCallId":"first"}),
                ),
                update(
                    5,
                    None,
                    json!({"sessionUpdate":"tool_call_update", "toolCallId":"first"}),
                ),
                update(
                    6,
                    None,
                    json!({"sessionUpdate":"tool_call_update", "toolCallId":"second"}),
                ),
                update(7, None, json!({"sessionUpdate":"tool_call"})),
                update(
                    8,
                    None,
                    json!({"sessionUpdate":"tool_call", "toolCallId":""}),
                ),
                update(
                    9,
                    None,
                    json!({"sessionUpdate":"tool_call_update", "toolCallId":""}),
                ),
                message(10, Some("old"), "not the final answer"),
                message(11, None, "nor this unlabelled continuation"),
                message(12, Some("final"), "last "),
            ],
        )
        .await;
        // A long final block crosses the 256-row backwards page boundary.
        let chunks: Vec<_> = (13..=280).map(|seq| message(seq, None, "x")).collect();
        append(store, &chunks).await;
        append(
            store,
            &[
                message(281, Some("final"), " reply"),
                update(
                    282,
                    None,
                    json!({
                        "sessionUpdate":"tool_call_update", "toolCallId":"first",
                        "_meta": {"cowboy.dev/afterAnswer": true}
                    }),
                ),
                update(283, None, json!({"sessionUpdate":"notice"})),
                end(284),
                echo(285, "later", false),
                message(286, None, "not part of the watched turn"),
            ],
        )
        .await;
        assert_eq!(
            evidence(store, "brief").await,
            Some(DurablePromptEvidence {
                echo_seq: 2,
                boundary: DurablePromptBoundary::Finished {
                    stop_reason: "end_turn".into(),
                    end_seq: 284,
                    final_text: format!("last {} reply", "x".repeat(chunks.len())),
                    tool_calls: 4,
                    usage: None,
                },
            })
        );
        assert_eq!(evidence(store, "missing").await, None);
        assert_eq!(
            store
                .prompt_turn_evidence("other-session", "brief")
                .await
                .unwrap(),
            None
        );
    }

    async fn exercise_interrupted(store: &Store) {
        append(store, &[echo(287, "replacement", false), end(288)]).await;
        assert_eq!(
            evidence(store, "later").await,
            Some(DurablePromptEvidence {
                echo_seq: 285,
                boundary: DurablePromptBoundary::Interrupted,
            })
        );
        assert_eq!(
            evidence(store, "replacement").await,
            Some(DurablePromptEvidence {
                echo_seq: 287,
                boundary: DurablePromptBoundary::Finished {
                    stop_reason: "end_turn".into(),
                    end_seq: 288,
                    final_text: String::new(),
                    tool_calls: 0,
                    usage: None,
                },
            })
        );
    }

    async fn exercise_dispatch(store: &Store) {
        let cmid = "dispatch";
        assert!(
            !store
                .has_unretired_prompt_dispatch(SESSION, cmid)
                .await
                .unwrap()
        );
        let origin = DeliveryOrigin::cowboy("session_notice");
        store
            .record_prompt_dispatch(&PromptDispatchRecord {
                session_id: SESSION.into(),
                cmid: cmid.into(),
                origin: origin.clone(),
                trigger: origin,
                dispatched_at_ms: 100,
                undelivered_retired: false,
                dispatch_seq: 0,
            })
            .await
            .unwrap();
        assert!(
            store
                .has_unretired_prompt_dispatch(SESSION, cmid)
                .await
                .unwrap()
        );
        assert!(
            !store
                .has_unretired_prompt_dispatch("other-session", cmid)
                .await
                .unwrap()
        );
        assert_eq!(evidence(store, cmid).await, None);
        store
            .update_pending_with_notice_ops(SESSION, &[], &[], &[], &[], &[cmid.into()])
            .await
            .unwrap();
        assert!(
            !store
                .has_unretired_prompt_dispatch(SESSION, cmid)
                .await
                .unwrap()
        );
    }

    #[test]
    fn prompt_evidence_ignores_after_answer_only_for_the_validated_proxy() {
        let answer = json!({"sessionUpdate":"agent_message_chunk","content":{"text":"answer"}});
        let late_tool =
            json!({"sessionUpdate":"tool_call_update","_meta":{"cowboy.dev/afterAnswer":true}});
        for (provider, version, trusted) in [
            ("antigravity", "0.2.15", true),
            ("antigravity", "0.2.14", false),
            ("codex", "0.2.15", false),
        ] {
            let mut text = FinalAssistantText::new(provider, version);
            assert_eq!(text.push(&late_tool), trusted);
            if trusted {
                assert!(text.push(&answer));
            }
            assert_eq!(text.finish(), if trusted { "answer" } else { "" });
        }
    }
}
