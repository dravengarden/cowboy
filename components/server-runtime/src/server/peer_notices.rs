//! Session completion notices (docs/agent-api.md, "Session completion
//! notices"). A session that queues a prompt into another session with
//! `notify:true`, or creates one with an `initial_prompt` and `notify:true`,
//! gets one Cowboy notice when that prompt's own turn ends, so it can end its
//! turn instead of polling. While the turn runs, a watch also sends at most
//! [`MAX_REMINDERS`] no-activity reminders to the sender. Human requests and
//! Machine outages alert the owner; they never end the watch.
//!
//! A restart recovers saved watches from the Store's small restart record.
//! `GET /api/sessions/{id}/prompts/{prompt}` remains the authority on a prompt.

use std::sync::LazyLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::*;
use crate::core::PromptProgress;
use crate::store::agent_api_operations::peer_watches::PeerWatch;

mod advisories;
mod inline;
mod pending;
mod recovery;
mod registry;

pub use inline::{Wait, reply_handed_off};
pub use recovery::recover;
use recovery::{SavedReminder, Terminal};
use tokio::time::Instant as DeadlineClock;

pub(super) use advisories::machine_offline;
pub(super) use registry::Registry;
use registry::{Attention, Observation, WatchState};

const POLL: Duration = Duration::from_secs(2);
/// A watch older than this stops silently; the sender can still read state.
const MAX_WATCH: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_WATCHES: usize = 256;
const EXCERPT_CHARS: usize = 1200;
/// A pending approval or in-session question older than this is reported.
const ATTENTION_REMINDER_AFTER: Duration = Duration::from_secs(2 * 60);
/// A busy turn with no activity for this long is reported once.
const IDLE_REMINDER_AFTER: Duration = Duration::from_secs(30 * 60);
const MAX_REMINDERS: usize = 3;
/// How long a created session's first prompt may stay unobserved before the
/// watch treats it as withdrawn (both creation paths queue it synchronously).
const CREATED_PROMPT_GRACE: Duration = Duration::from_secs(60);
/// A prompt still queued in a session that stayed crashed this long is
/// reported as stopped (the prompt stays queued for manual recovery).
const CRASHED_QUEUED_AFTER: Duration = Duration::from_secs(60);
/// Longest server-side wait of one progress request, below the CLI's 60 s
/// HTTP timeout so `cowboy api` can carry it.
const MAX_LONG_POLL_MS: u64 = 50_000;

static WATCHES: AtomicUsize = AtomicUsize::new(0);
/// This Controller process. Older receipts consult the persisted watch.
static GENERATION: LazyLock<String> = LazyLock::new(|| uuid::Uuid::new_v4().to_string());

/// One admitted watch slot, released when its watch ends or is never started.
pub struct Slot(());

impl Drop for Slot {
    fn drop(&mut self) {
        WATCHES.fetch_sub(1, Ordering::AcqRel);
    }
}

fn rejected(code: &str, next: &str) -> Value {
    json!({"status": "rejected", "error": code, "next": next})
}

/// Admit an Agent API command's `notify` option. `Err` is a definite refusal
/// receipt: nothing was submitted, and the same operation cannot run later.
pub fn admit(
    hub: &crate::core::Hub,
    name: &str,
    input: &mut Value,
    sender: &str,
) -> Result<Option<Slot>, Value> {
    let target = input["session_id"].as_str().unwrap_or_default().to_owned();
    if name != "queue.submit" && name != "sessions.create" {
        return Ok(None);
    }
    if let Some(wait) = input
        .as_object_mut()
        .and_then(|map| map.remove("wait_ms_before_async"))
        && (wait.as_u64().is_none() || input["notify"] != true)
    {
        return Err(rejected(
            "invalid_argument",
            "wait_ms_before_async requires a non-negative integer and notify:true.",
        ));
    }
    let Some(notify) = input.as_object_mut().and_then(|map| map.remove("notify")) else {
        return Ok(None);
    };
    let Some(notify) = notify.as_bool() else {
        return Err(rejected("invalid_argument", "notify is a boolean."));
    };
    if !notify {
        return Ok(None);
    }
    if name == "sessions.create" {
        let prompt = input["body"]["initial_prompt"].as_str();
        if prompt.is_none_or(|text| text.trim().is_empty()) {
            return Err(rejected(
                "notify_requires_initial_prompt",
                "Give body.initial_prompt to be notified when its turn ends.",
            ));
        }
        return reserve();
    }
    if target == sender {
        return Err(rejected(
            "notify_requires_another_session",
            "A prompt to this session runs after you end this turn.",
        ));
    }
    if input["force"] == true || input["delivery"].as_str().is_some_and(|d| d != "next_turn") {
        return Err(rejected(
            "notify_requires_next_turn",
            "Send with next_turn delivery to be notified.",
        ));
    }
    let empty = input["text"].as_str().is_none_or(|t| t.trim().is_empty())
        && input["content"].as_array().is_none_or(Vec::is_empty);
    if empty || hub.is_managed_child(&target) || hub.is_orchestrated_child(&target) {
        return Err(rejected(
            "notify_unavailable",
            "This prompt cannot run as its own turn of that session.",
        ));
    }
    reserve()
}

/// Take one of the process's [`MAX_WATCHES`] watch slots.
fn reserve() -> Result<Option<Slot>, Value> {
    if WATCHES.fetch_add(1, Ordering::AcqRel) >= MAX_WATCHES {
        WATCHES.fetch_sub(1, Ordering::AcqRel);
        return Err(rejected(
            "capacity",
            "Too many pending notices; retry with a new operation later.",
        ));
    }
    Ok(Some(Slot(())))
}

/// After an accepted `queue.submit`, start watching `prompt` (its queue id)
/// and name it in the receipt with the next step.
pub async fn after_command(
    state: &Arc<AppState>,
    slot: Option<Slot>,
    (sender, name, input): (&str, &str, &Value),
    prompt: &str,
    mut receipt: Value,
    wait: &mut Wait,
) -> Value {
    let Some(target) = input["session_id"].as_str() else {
        return receipt;
    };
    if name != "queue.submit" || receipt["status"] != "accepted" {
        return receipt;
    }
    receipt["prompt"] = json!(prompt);
    receipt["target"] = json!(target);
    receipt["next"] = json!(next_step(
        slot.is_some(),
        target == sender,
        &wait_command(target, prompt)
    ));
    if let Some(slot) = slot {
        receipt["notify"] = json!(true);
        receipt["watch"] = json!(*GENERATION);
        let owner = state
            .hub
            .session_info(sender)
            .and_then(|info| info.meta.owner_user_id);
        let watch = Watch::new(
            sender.to_owned(),
            owner,
            target.to_owned(),
            prompt.to_owned(),
            false,
        );
        return start_new_watch(state, slot, watch, wait, receipt).await;
    }
    receipt
}

/// After a `sessions.create` write, watch the created session's first prompt
/// when `notify` was admitted. A creation that failed releases the slot; a
/// created session without a first prompt cannot happen (admission requires
/// one). The receipt names the watched prompt like a `queue.submit` receipt,
/// so a replay reports its recovery state the same way.
pub async fn after_create(
    state: &Arc<AppState>,
    slot: Option<Slot>,
    sender: &str,
    mut receipt: Value,
    wait: &mut Wait,
) -> Value {
    let Some(slot) = slot else {
        return receipt;
    };
    let created = receipt["http_status"]
        .as_u64()
        .is_some_and(|status| (200..300).contains(&status));
    let Some(target) = receipt["result"]["session_id"]
        .as_str()
        .filter(|_| created)
        .map(str::to_owned)
    else {
        return receipt;
    };
    // The creation handler names the exact id it gave the first prompt; the
    // probe only covers a handler that predates `initial_prompt_id`.
    let prompt = receipt["result"]["initial_prompt_id"]
        .as_str()
        .map_or_else(|| initial_prompt_cmid(&state.hub, &target), str::to_owned);
    receipt["prompt"] = json!(prompt);
    receipt["target"] = json!(target);
    receipt["notify"] = json!(true);
    receipt["watch"] = json!(*GENERATION);
    receipt["next"] = json!(next_step(true, false, ""));
    let owner = state
        .hub
        .session_info(sender)
        .and_then(|info| info.meta.owner_user_id);
    let watch = Watch::new(sender.to_owned(), owner, target, prompt, true);
    start_new_watch(state, slot, watch, wait, receipt).await
}

/// The id the creation path gave the session's first prompt: the execution
/// path queues `execution-initial:<id>`, the same-Machine and local paths
/// `initial:<id>`.
fn initial_prompt_cmid(hub: &crate::core::Hub, session: &str) -> String {
    let execution = format!("execution-initial:{session}");
    if hub.prompt_progress(session, &execution) == PromptProgress::Unknown {
        format!("initial:{session}")
    } else {
        execution
    }
}

/// A replayed operation, or pending when its outcome was never recorded.
pub async fn replayed(
    store: Option<&Store>,
    sender: &str,
    receipt: Option<Value>,
    domain_operation: &str,
) -> Result<Value, &'static str> {
    let Some(mut receipt) = receipt else {
        return Ok(
            json!({"status":"pending","outcome":"unknown","domain_operation":domain_operation}),
        );
    };
    let generation = receipt["watch"].as_str();
    if receipt["notify"] != true || generation == Some(GENERATION.as_str()) {
        return Ok(receipt);
    }
    let target = receipt["target"].as_str();
    let prompt = receipt["prompt"].as_str();
    let recovering = if let (Some(store), Some(target), Some(prompt), Some(generation)) =
        (store, target, prompt, generation)
    {
        store
            .peer_watch_exists(sender, target, prompt, generation)
            .await
            .map_err(|_| "unavailable")?
    } else {
        false
    };
    let tracking = if recovering {
        "restart tracking remains"
    } else {
        "no restart tracking remains"
    };
    let next = if let (Some(target), Some(prompt)) = (target, prompt) {
        format!(
            "Cowboy restarted; {tracking}. Check with: {}",
            wait_command(target, prompt)
        )
    } else {
        format!("Cowboy restarted; {tracking}. Read the session.")
    };
    receipt["notify"] = json!(if recovering { "recovering" } else { "lost" });
    receipt["next"] = json!(next);
    Ok(receipt)
}

/// A blocking wait that works with any installed `cowboy` CLI: each request
/// waits up to 50 s on the Controller, and the loop stops once the prompt's
/// state is no longer queued or running.
fn wait_command(target: &str, prompt: &str) -> String {
    format!(
        "for i in $(seq 11); do r=$(cowboy api GET '/api/sessions/{target}/prompts/{prompt}?wait_ms=50000') || break; \
         case \"$r\" in *'\"state\":\"queued\"'*|*'\"state\":\"running\"'*) ;; *) break;; esac; done; echo \"$r\""
    )
}

/// What the sender should do next.
fn next_step(notify: bool, own: bool, wait: &str) -> String {
    if own {
        return "This prompt runs after you end this turn.".into();
    }
    if notify {
        "End your turn; Cowboy posts a notice into this session when that turn ends.".into()
    } else {
        format!("To act on its result, send with notify:true and end your turn, or run: {wait}")
    }
}

struct Watch {
    record: PeerWatch,
    /// A never-observed first prompt is still expected during this grace.
    grace: Option<Instant>,
}

impl Watch {
    fn new(
        sender: String,
        owner: Option<String>,
        target: String,
        prompt: String,
        create: bool,
    ) -> Self {
        Self {
            record: PeerWatch {
                sender,
                owner,
                target,
                prompt,
                kind: if create { "create" } else { "submit" }.into(),
                started_at_ms: chrono::Utc::now().timestamp_millis(),
                generation: GENERATION.clone(),
                sender_created_at_ms: None,
                target_created_at_ms: None,
                terminal: None,
                reminders: "[]".into(),
            },
            grace: create.then(|| Instant::now() + CREATED_PROMPT_GRACE),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Outcome {
    Finished {
        stop_reason: String,
        echo_seq: u64,
    },
    Stopped(Status),
    /// It ran, but its result left the bounded hot window.
    Ended,
    Withdrawn,
    Gone,
}

async fn start_new_watch(
    state: &Arc<AppState>,
    slot: Slot,
    watch: Watch,
    wait: &mut Wait,
    mut receipt: Value,
) -> Value {
    let deadline = DeadlineClock::now() + MAX_WATCH;
    let registration = registry::Registration::new(Arc::clone(state), slot, &watch);
    if let Some(store) = &state.store {
        recovery::persist(store, &watch.record).await;
    }
    let inline = wait.start(&mut receipt);
    spawn_watch(state, registration, watch, deadline, false, inline);
    receipt
}

fn spawn_watch(
    state: &Arc<AppState>,
    registration: registry::Registration,
    watch: Watch,
    deadline: DeadlineClock,
    ran: bool,
    mut inline: Option<inline::Window>,
) {
    let state = Arc::clone(state);
    tokio::spawn(async move {
        let terminal =
            watch_prompt(&state, &registration, &watch, deadline, ran, &mut inline).await;
        registration.hide();
        recovery::finish_live(&state, &watch.record, &terminal).await;
    });
}

async fn watch_prompt(
    state: &AppState,
    registration: &registry::Registration,
    watch: &Watch,
    deadline: DeadlineClock,
    mut ran: bool,
    inline: &mut Option<inline::Window>,
) -> Terminal {
    // Whether the prompt was ever observed (queued, running or echoed). Only
    // a never-observed first prompt of a created session gets the grace.
    let mut seen = false;
    let mut crashed_since: Option<Instant> = None;
    let mut saved: Vec<SavedReminder> =
        serde_json::from_str(&watch.record.reminders).unwrap_or_default();
    let mut reminders = Reminders::from_saved(&saved);
    let mut offline = advisories::Offline::default();
    while inline::poll(deadline, inline).await {
        if state.hub.status(&watch.record.sender).is_none() {
            return Terminal::Discard;
        }
        let now = Instant::now();
        let progress = state
            .hub
            .prompt_progress(&watch.record.target, &watch.record.prompt);
        seen |= matches!(
            progress,
            PromptProgress::Queued | PromptProgress::Running | PromptProgress::Finished { .. }
        );
        if progress == PromptProgress::Unknown
            && !seen
            && watch.grace.is_some_and(|until| now < until)
        {
            continue;
        }
        let machine_offline = offline.observe(state, &watch.record, now).await;
        let status = state.hub.status(&watch.record.target);
        // A session that crashed (for example a failed workspace preparation)
        // keeps its prompt queued for manual recovery: report it once the
        // crash has lasted, instead of holding the watch for a day.
        crashed_since = (progress == PromptProgress::Queued && status == Some(Status::Crashed))
            .then(|| crashed_since.unwrap_or(now));
        let outcome = match crashed_since {
            Some(since) if now.duration_since(since) >= CRASHED_QUEUED_AFTER => {
                Ok(Outcome::Stopped(Status::Crashed))
            }
            _ => settle(progress.clone(), ran, status),
        };
        match outcome {
            Ok(outcome) => {
                reminders.withdraw_all(&state.hub, &watch.record.sender);
                let (terminal, result) = completion(state, watch, &outcome).await;
                registration.hide();
                return match (inline.take(), result) {
                    (Some(window), Some(result)) => {
                        window
                            .finish(
                                inline::Delivery {
                                    hub: &state.hub,
                                    store: state.store.as_ref(),
                                    registry: &state.peer_watches,
                                    shutdown: &state.shutdown,
                                },
                                watch,
                                terminal,
                                result,
                            )
                            .await
                    }
                    _ => terminal,
                };
            }
            Err(now_ran) => ran = now_ran,
        }
        let mut observed = observe_executor(state, &watch.record.target);
        if machine_offline || progress != PromptProgress::Running {
            observed.idle = None;
        }
        cache_metrics_api::heartbeat::peer_progress(state, &watch.record, &progress);
        reminders.withdraw_resolved(&state.hub, &watch.record.sender, &observed);
        let last_reminder = match reminders.next(&observed, now) {
            Some((kind @ (Reminder::Approval | Reminder::Question), ids)) => {
                let mut notified = false;
                if watch.record.owner.is_some() {
                    for id in ids {
                        if advisories::request(state, &watch.record, &id).await {
                            notified = true;
                        } else {
                            reminders.reminded.remove(&id);
                        }
                    }
                }
                notified.then_some(kind)
            }
            Some((kind @ Reminder::Idle, ids)) => {
                if let Some(window) = inline.as_mut() {
                    if let Some(title) = deliverable_title(&state.hub, &watch.record) {
                        window.remind(reminder_text(
                            &watch.record.target,
                            &title,
                            &watch.record.prompt,
                            kind,
                        ));
                    }
                    continue;
                }
                match send_advisory(state, watch, &mut reminders, &mut saved, kind, ids).await {
                    Ok(reminder) => reminder,
                    Err(()) => return Terminal::Discard,
                }
            }
            None => None,
        };
        let attention = if machine_offline {
            Some(Attention::Offline)
        } else if !observed.approvals.is_empty() {
            Some(Attention::Approval)
        } else if !observed.questions.is_empty() {
            Some(Attention::Question)
        } else {
            None
        };
        registration.observe(
            Observation {
                state: if ran {
                    WatchState::Running
                } else {
                    WatchState::Queued
                },
                attention,
            },
            last_reminder,
        );
    }
    reminders.withdraw_all(&state.hub, &watch.record.sender);
    Terminal::Discard
}

fn observe_executor(state: &AppState, target: &str) -> Observed {
    state
        .hub
        .session_info(target)
        .map(|info| {
            let (approvals, questions) =
                state.hub.pending_attention_ids(target).unwrap_or_default();
            let idle = state
                .hub
                .session_last_activity(target)
                .map_or(Duration::ZERO, |at| at.elapsed());
            Observed::of(&info.meta, approvals, questions, idle)
        })
        .unwrap_or_default()
}

async fn send_advisory(
    state: &AppState,
    watch: &Watch,
    reminders: &mut Reminders,
    saved: &mut Vec<SavedReminder>,
    kind: Reminder,
    ids: Vec<String>,
) -> Result<Option<Reminder>, ()> {
    let Some(title) = deliverable_title(&state.hub, &watch.record) else {
        return Ok(None);
    };
    let key = format!(
        "{}:{}:r{}",
        watch.record.target, watch.record.prompt, reminders.sent
    );
    let text = reminder_text(&watch.record.target, &title, &watch.record.prompt, kind);
    let entry = SavedReminder::new(&key, kind, ids);
    let cmid = entry.cmid.clone();
    let ids = entry.ids.clone();
    saved.push(entry);
    if !recovery::save_reminders(state, &watch.record, saved).await {
        return Ok(None);
    }
    if let Some(store) = &state.store {
        match recovery::same_recovered_sessions(store, &state.hub, &watch.record).await {
            Ok(true) => {}
            Ok(false) => return Err(()),
            Err(error) => {
                tracing::warn!(sender = %watch.record.sender, %error, "peer reminder identity check unavailable");
                return Ok(None);
            }
        }
    }
    // Ownership may have changed while the durable write was pending.
    if deliverable_title(&state.hub, &watch.record).is_none() {
        return Ok(None);
    }
    cache_metrics_api::heartbeat::reminder(state, &watch.record, &cmid);
    let admitted = state
        .hub
        .submit_peer_notice(&watch.record.sender, &key, text);
    reminders.track(kind, ids, Some(cmid));
    Ok(admitted.then_some(kind))
}

async fn poll_before(deadline: DeadlineClock) -> bool {
    let wake = (DeadlineClock::now() + POLL).min(deadline);
    tokio::time::sleep_until(wake).await;
    DeadlineClock::now() < deadline
}

/// What one observation of a running watched turn shows. Not running is the
/// default: nothing pending and no idle clock.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Observed {
    /// Pending tool approvals (and requests whose kind is unknown) by id.
    approvals: Vec<String>,
    /// Pending in-session questions for the human by id.
    questions: Vec<String>,
    /// Time since the turn's last activity; `None` while held (paused,
    /// waiting on a resource or on the human) or not busy.
    idle: Option<Duration>,
}

impl Observed {
    fn of(
        meta: &crate::core::SessionMeta,
        approvals: Vec<String>,
        questions: Vec<String>,
        idle: Duration,
    ) -> Self {
        let held = meta.paused
            || meta.resource_wait.is_some()
            || !approvals.is_empty()
            || !questions.is_empty();
        Self {
            approvals,
            questions,
            idle: (meta.status == Status::Busy && !held).then_some(idle),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum Reminder {
    Approval,
    Question,
    Idle,
}

/// Bounded reminder state of one watch. Each pending request is reminded
/// once, timed from when the watch first saw that request id; the idle
/// reminder counts only unheld time and is sent once per watch; never more
/// than [`MAX_REMINDERS`]. A reminder still queued in the sender when its
/// condition clears (or the watch ends) is withdrawn, so a stale reminder
/// never starts a sender turn.
#[derive(Debug, Default)]
struct Reminders {
    sent: usize,
    first_seen: std::collections::HashMap<String, Instant>,
    reminded: std::collections::HashSet<String>,
    unheld_since: Option<Instant>,
    idle_sent: bool,
    /// Reminders that may still sit in the sender's queue.
    outstanding: Vec<(Reminder, Vec<String>, String)>,
}

impl Reminders {
    fn from_saved(saved: &[SavedReminder]) -> Self {
        Self {
            sent: saved
                .iter()
                .filter_map(SavedReminder::index)
                .max()
                .unwrap_or(0),
            reminded: saved
                .iter()
                .flat_map(|entry| entry.ids.iter().cloned())
                .collect(),
            idle_sent: saved.iter().any(|entry| entry.kind == Reminder::Idle),
            ..Self::default()
        }
    }

    fn next(&mut self, seen: &Observed, now: Instant) -> Option<(Reminder, Vec<String>)> {
        let pending: std::collections::HashSet<&String> =
            seen.approvals.iter().chain(&seen.questions).collect();
        self.first_seen.retain(|id, _| pending.contains(id));
        for id in &pending {
            self.first_seen.entry((*id).clone()).or_insert(now);
        }
        self.unheld_since = seen.idle.map(|_| self.unheld_since.unwrap_or(now));
        let due = |ids: &[String], this: &Self| -> Vec<String> {
            ids.iter()
                .filter(|id| !this.reminded.contains(*id))
                .filter(|id| {
                    this.first_seen
                        .get(*id)
                        .is_some_and(|at| now.duration_since(*at) >= ATTENTION_REMINDER_AFTER)
                })
                .cloned()
                .collect()
        };
        let (reminder, ids) = {
            let approvals = due(&seen.approvals, self);
            let questions = due(&seen.questions, self);
            if !approvals.is_empty() {
                (Reminder::Approval, approvals)
            } else if !questions.is_empty() {
                (Reminder::Question, questions)
            } else {
                // Idle counts only the current unheld stretch.
                let unheld = self.unheld_since.map(|at| now.duration_since(at));
                let idle = seen.idle.zip(unheld).map(|(idle, unheld)| idle.min(unheld));
                if self.sent >= MAX_REMINDERS
                    || self.idle_sent
                    || idle.is_none_or(|idle| idle < IDLE_REMINDER_AFTER)
                {
                    return None;
                }
                self.idle_sent = true;
                (Reminder::Idle, Vec::new())
            }
        };
        self.reminded.extend(ids.iter().cloned());
        self.sent += usize::from(reminder == Reminder::Idle);
        Some((reminder, ids))
    }

    fn track(&mut self, reminder: Reminder, ids: Vec<String>, cmid: Option<String>) {
        if let Some(cmid) = cmid {
            self.outstanding.push((reminder, ids, cmid));
        }
    }

    /// Withdraw queued reminders whose condition no longer holds: every
    /// request they named was answered, or the idle turn showed activity.
    fn withdraw_resolved(&mut self, hub: &crate::core::Hub, sender: &str, seen: &Observed) {
        self.outstanding.retain(|(reminder, ids, cmid)| {
            let holds = match reminder {
                Reminder::Approval => ids.iter().any(|id| seen.approvals.contains(id)),
                Reminder::Question => ids.iter().any(|id| seen.questions.contains(id)),
                Reminder::Idle => seen.idle.is_some_and(|idle| idle >= IDLE_REMINDER_AFTER),
            };
            if !holds {
                hub.remove_queued_by_cmid(sender, cmid);
            }
            holds
        });
    }

    fn withdraw_all(&mut self, hub: &crate::core::Hub, sender: &str) {
        for (_, _, cmid) in self.outstanding.drain(..) {
            hub.remove_queued_by_cmid(sender, &cmid);
        }
    }
}

fn reminder_text(target: &str, title: &str, prompt: &str, reminder: Reminder) -> String {
    let what = match reminder {
        Reminder::Approval => {
            "has been waiting over 2 minutes for a tool approval. Only the human can \
             approve it, in that session; tell them if they should"
        }
        Reminder::Question => {
            "has been waiting over 2 minutes for an answer to a question it asked the \
             human in that session. Only the human can answer it there"
        }
        Reminder::Idle => {
            "has shown no activity for 30 minutes while busy. It may be stuck; Cowboy \
             does not stop it"
        }
    };
    format!(
        "[Cowboy] Reminder: session {target}{title}, running your message {prompt}, {what}. \
         This is not the end of its turn: your completion notice still follows. Inspect it \
         with cowboy_read: cowboy.sessions.history(\"{target}\",{{limit:6,chars:2000}})."
    )
}

/// The watch's decision for one observation: an outcome, or keep waiting
/// (carrying whether the current dispatch attempt reached the worker). A
/// requeue starts a new attempt.
fn settle(progress: PromptProgress, ran: bool, status: Option<Status>) -> Result<Outcome, bool> {
    match progress {
        PromptProgress::Gone => Ok(Outcome::Gone),
        PromptProgress::Queued => Err(false),
        PromptProgress::Running => Err(true),
        PromptProgress::Finished {
            stop_reason,
            echo_seq,
        } => Ok(Outcome::Finished {
            stop_reason,
            echo_seq,
        }),
        PromptProgress::Stopped(status) => Ok(Outcome::Stopped(status)),
        // It ran, and its evidence left the hot window during a long turn:
        // the turn ends when the session stops being busy.
        PromptProgress::Unknown if ran => match status {
            Some(Status::Busy | Status::Starting) => Err(true),
            Some(_) => Ok(Outcome::Ended),
            None => Ok(Outcome::Gone),
        },
        // The watch saw it queued (it starts right after admission), so it
        // left the queue without reaching the worker.
        PromptProgress::Unknown => Ok(Outcome::Withdrawn),
    }
}

/// Capture the outcome before retrying notice delivery.
async fn completion(
    state: &AppState,
    watch: &Watch,
    outcome: &Outcome,
) -> (Terminal, Option<Value>) {
    let Some(title) = deliverable_title(&state.hub, &watch.record) else {
        return (Terminal::Discard, None);
    };
    let reply = match outcome {
        Outcome::Finished { echo_seq, .. } => state
            .hub
            .managed_turn(&watch.record.target, *echo_seq)
            .map(|turn| tail(&turn.final_text)),
        _ => None,
    };
    let mut text = notice_text(
        &watch.record.target,
        &title,
        &watch.record.prompt,
        outcome,
        reply.as_deref(),
    );
    let pending_work = if matches!(outcome, Outcome::Finished { .. }) {
        pending::line(state, &watch.record.target).await
    } else {
        None
    };
    if let Some(line) = &pending_work {
        text.push('\n');
        text.push_str(line);
    }
    let key = format!("{}:{}", watch.record.target, watch.record.prompt);
    let (code, reason) = match outcome {
        Outcome::Finished { stop_reason, .. } => ("finished", Some(stop_reason.as_str())),
        Outcome::Stopped(status) => ("stopped", Some(status_code(*status))),
        Outcome::Ended => ("ended", None),
        Outcome::Withdrawn => ("withdrawn", None),
        Outcome::Gone => ("gone", None),
    };
    let read = (!matches!(outcome, Outcome::Gone)).then(|| read_hint(&watch.record.target));
    (
        Terminal::Notice { key, text },
        Some(json!({
            "outcome": code, "stop_reason": reason, "reply_tail": reply, "read": read, "pending_work": pending_work,
        })),
    )
}

/// The target's title for a notice, or `None` when the notice must not be
/// delivered: the sender is gone, closing or no longer owned by the owner that
/// asked, or the target now belongs to another owner.
fn deliverable_title(hub: &Hub, record: &PeerWatch) -> Option<String> {
    let sender = hub.session_info(&record.sender)?;
    if sender.meta.closing || sender.meta.owner_user_id != record.owner {
        return None;
    }
    let target = hub.session_info(&record.target);
    if target
        .as_ref()
        .is_some_and(|info| info.meta.owner_user_id != record.owner)
    {
        return None;
    }
    Some(
        target
            .map(|info| format!(" ({})", info.meta.title.replace(['\n', '\r'], " ")))
            .unwrap_or_default(),
    )
}

fn read_hint(target: &str) -> String {
    format!(
        "Read it with cowboy_read: cowboy.sessions.history(\"{target}\",{{limit:6,chars:2000}})."
    )
}

fn notice_text(
    target: &str,
    title: &str,
    prompt: &str,
    outcome: &Outcome,
    reply: Option<&str>,
) -> String {
    let read = read_hint(target);
    match outcome {
        Outcome::Finished { stop_reason, .. } => {
            let excerpt = reply
                .filter(|text| !text.is_empty())
                .map(|text| format!(" Its last reply ends:\n\n{text}\n\n"))
                .unwrap_or_else(|| " ".to_owned());
            format!(
                "[Cowboy] Session {target}{title} finished the turn for your message {prompt}: \
                 {stop_reason}.{excerpt}{read}"
            )
        }
        Outcome::Stopped(status) => format!(
            "[Cowboy] Session {target}{title} stopped before finishing your message {prompt}: \
             {}. {read}",
            status_code(*status)
        ),
        Outcome::Ended => format!(
            "[Cowboy] Session {target}{title} ended the turn for your message {prompt}; its \
             result is no longer in memory. {read}"
        ),
        Outcome::Withdrawn => format!(
            "[Cowboy] Your message {prompt} to session {target}{title} left its queue without \
             running (removed or moved to drafts). {read}"
        ),
        Outcome::Gone => format!(
            "[Cowboy] Session {target}{title} was deleted before your message {prompt} finished."
        ),
    }
}

fn status_code(status: Status) -> &'static str {
    match status {
        Status::Starting => "starting",
        Status::Running => "idle",
        Status::Busy => "busy",
        Status::Exited => "exited",
        Status::Crashed => "crashed",
        Status::Interrupted => "interrupted",
    }
}

/// The last `EXCERPT_CHARS` characters, whole characters only.
fn tail(text: &str) -> String {
    let text = text.trim();
    let count = text.chars().count();
    if count <= EXCERPT_CHARS {
        return text.to_owned();
    }
    let tail: String = text.chars().skip(count - EXCERPT_CHARS).collect();
    format!("…{tail}")
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/sessions/{id}/prompts/{prompt}", get(progress))
        .route("/api/sessions/{id}/watches", get(registry::read))
}

#[derive(serde::Deserialize)]
struct ProgressQuery {
    #[serde(default)]
    wait_ms: u64,
}

/// `GET /api/sessions/{id}/prompts/{prompt}[?wait_ms=N]`: where one queued
/// prompt stands, bound to its own turn. With `wait_ms` (at most 50 s) it
/// answers as soon as the prompt is no longer queued or running. Read-only;
/// it never wakes a worker.
async fn progress(
    State(state): State<Arc<AppState>>,
    Path((session_id, prompt)): Path<(String, String)>,
    Query(query): Query<ProgressQuery>,
) -> Response {
    let deadline = Instant::now() + Duration::from_millis(query.wait_ms.min(MAX_LONG_POLL_MS));
    let mut progress = state.hub.prompt_progress(&session_id, &prompt);
    while progress.pending() && Instant::now() + POLL / 2 < deadline {
        tokio::time::sleep(POLL / 2).await;
        progress = state.hub.prompt_progress(&session_id, &prompt);
    }
    if progress == PromptProgress::Gone {
        return (StatusCode::NOT_FOUND, "unknown session").into_response();
    }
    let status = state.hub.status(&session_id).map(status_code);
    let mut body = json!({"session_id": session_id, "prompt": prompt,
        "state": progress.code(), "status": status});
    match progress {
        PromptProgress::Finished {
            stop_reason,
            echo_seq,
        } => {
            body["stop_reason"] = json!(stop_reason);
            if let Some(turn) = state.hub.managed_turn(&session_id, echo_seq) {
                body["reply_tail"] = json!(tail(&turn.final_text));
            }
        }
        PromptProgress::Stopped(status) => body["stopped"] = json!(status_code(status)),
        _ => {}
    }
    Json(body).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) fn hub() -> crate::core::Hub {
        let hub = crate::core::Hub::new();
        for (id, provider) in [("me", "codex"), ("peer", "codex"), ("agy", "antigravity")] {
            hub.create_local_session(
                id.to_owned(),
                provider.to_owned(),
                "/tmp".to_owned(),
                "t".to_owned(),
                crate::core::SessionOrigin::Web,
                false,
            );
        }
        hub
    }

    #[test]
    fn peer_watch_wait_requires_notify_and_an_integer() {
        let hub = hub();
        for name in ["queue.submit", "sessions.create"] {
            for mut input in [
                json!({"wait_ms_before_async":20}),
                json!({"notify":false,"wait_ms_before_async":20}),
                json!({"notify":true,"wait_ms_before_async":-1}),
                json!({"notify":true,"wait_ms_before_async":"20"}),
            ] {
                assert_eq!(
                    admit(&hub, name, &mut input, "me").err().unwrap()["error"],
                    "invalid_argument"
                );
            }
        }
    }

    #[test]
    fn notify_is_admitted_only_for_a_next_turn_prompt_to_another_session() {
        let hub = hub();
        let take = |name: &str, input: Value| {
            let mut input = input;
            admit(&hub, name, &mut input, "me")
                .map(|slot| (slot.is_some(), input))
                .map_err(|refusal| refusal["error"].as_str().unwrap().to_owned())
        };
        let (watched, input) = take(
            "queue.submit",
            json!({"session_id":"peer","text":"x","notify":true}),
        )
        .unwrap();
        assert!(watched);
        assert!(
            input.get("notify").is_none(),
            "the command never sees notify"
        );
        let plain = json!({"session_id":"peer","text":"x","notify":false});
        assert!(!take("queue.submit", plain).unwrap().0);
        assert!(
            !take("queue.submit", json!({"session_id":"peer","text":"x"}))
                .unwrap()
                .0
        );
        let refused = |name: &str, input: Value| take(name, input).err().unwrap();
        assert_eq!(
            refused(
                "queue.submit",
                json!({"session_id":"me","text":"x","notify":true})
            ),
            "notify_requires_another_session"
        );
        for input in [
            json!({"session_id":"peer","text":"x","notify":true,"force":true}),
            json!({"session_id":"peer","text":"x","notify":true,"delivery":"interrupt"}),
            json!({"session_id":"peer","text":"x","notify":true,"delivery":"current_turn"}),
        ] {
            assert_eq!(refused("queue.submit", input), "notify_requires_next_turn");
        }
        assert_eq!(
            refused(
                "queue.submit",
                json!({"session_id":"peer","text":" ","notify":true})
            ),
            "notify_unavailable"
        );
        assert_eq!(
            refused(
                "queue.submit",
                json!({"session_id":"peer","text":"x","notify":"yes"})
            ),
            "invalid_argument"
        );
        assert!(
            !take("drafts.add", json!({"session_id":"peer","notify":true}))
                .unwrap()
                .0
        );
    }

    #[test]
    fn a_created_session_is_watched_only_with_a_first_prompt() {
        let hub = hub();
        let mut input = json!({"body":{"provider":"codex","initial_prompt":"plan"},"notify":true});
        assert!(
            admit(&hub, "sessions.create", &mut input, "me")
                .unwrap()
                .is_some()
        );
        assert!(
            input.get("notify").is_none(),
            "the handler never sees notify"
        );
        for body in [json!({"provider":"codex"}), json!({"initial_prompt":"  "})] {
            let mut input = json!({"body": body, "notify": true});
            let refusal = admit(&hub, "sessions.create", &mut input, "me")
                .err()
                .unwrap();
            assert_eq!(refusal["error"], "notify_requires_initial_prompt");
        }
        let mut plain = json!({"body":{"initial_prompt":"plan"}});
        assert!(
            admit(&hub, "sessions.create", &mut plain, "me")
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn the_first_prompt_id_follows_the_creation_path() {
        let hub = hub();
        assert_eq!(initial_prompt_cmid(&hub, "peer"), "initial:peer");
        hub.set_status("peer", Status::Busy, None);
        hub.submit(
            "peer",
            "brief".into(),
            vec![],
            Some("execution-initial:peer".into()),
            &crate::prompt_origin::RequestCaller::Person,
        );
        assert_eq!(initial_prompt_cmid(&hub, "peer"), "execution-initial:peer");
    }

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|id| (*id).to_owned()).collect()
    }

    #[tokio::test(start_paused = true)]
    async fn peer_watch_does_not_poll_at_or_after_its_deadline() {
        assert!(poll_before(DeadlineClock::now() + POLL * 2).await);
        assert!(!poll_before(DeadlineClock::now() + POLL / 2).await);
    }

    #[test]
    fn peer_watch_resume_preserves_spent_reminders_but_drops_stale_queue_tracking() {
        let saved = vec![
            SavedReminder::new("peer:brief:r1", Reminder::Idle, vec![]),
            SavedReminder::new("peer:brief:r2", Reminder::Approval, ids(&["p1"])),
        ];
        let reminders = Reminders::from_saved(&saved);
        assert_eq!(reminders.sent, 2);
        assert!(reminders.idle_sent);
        assert!(reminders.reminded.contains("p1"));
        assert!(reminders.outstanding.is_empty());
    }

    #[test]
    fn each_request_is_reminded_once_from_when_it_appeared() {
        let start = Instant::now();
        let at = |secs: u64| start + Duration::from_secs(secs);
        let approval = |list: &[&str]| Observed {
            approvals: ids(list),
            ..Observed::default()
        };
        let mut r = Reminders::default();
        assert_eq!(
            r.next(&approval(&["p1"]), at(0)),
            None,
            "not yet two minutes"
        );
        assert_eq!(r.next(&approval(&["p1"]), at(119)), None);
        assert_eq!(
            r.next(&approval(&["p1"]), at(120)),
            Some((Reminder::Approval, ids(&["p1"])))
        );
        assert_eq!(
            r.next(&approval(&["p1"]), at(600)),
            None,
            "once per request"
        );
        // p1 is answered and p2 replaces it between polls: p2 gets its own
        // two minutes instead of inheriting p1's clock or its reminder.
        assert_eq!(r.next(&approval(&["p2"]), at(601)), None);
        assert_eq!(r.next(&approval(&["p2"]), at(700)), None);
        assert_eq!(
            r.next(&approval(&["p2"]), at(721)),
            Some((Reminder::Approval, ids(&["p2"])))
        );
        let question = Observed {
            questions: ids(&["q1"]),
            ..Observed::default()
        };
        assert_eq!(r.next(&question, at(800)), None);
        assert_eq!(
            r.next(&question, at(920)),
            Some((Reminder::Question, ids(&["q1"])))
        );
        assert_eq!(r.sent, 0);
        assert_eq!(r.next(&approval(&["p3"]), at(1000)), None);
        assert_eq!(
            r.next(&approval(&["p3"]), at(1200)),
            Some((Reminder::Approval, ids(&["p3"])))
        );
    }

    #[test]
    fn idle_counts_only_unheld_time_and_fires_once() {
        let start = Instant::now();
        let at = |secs: u64| start + Duration::from_secs(secs);
        let quiet = |secs: u64| Observed {
            idle: Some(Duration::from_secs(secs)),
            ..Observed::default()
        };
        let held = Observed::default();
        let mut r = Reminders::default();
        // Quiet for 40 minutes, but paused until minute 35: the unheld
        // stretch is what counts.
        assert_eq!(r.next(&held, at(0)), None);
        assert_eq!(r.next(&quiet(35 * 60), at(35 * 60)), None);
        assert_eq!(r.next(&quiet(40 * 60), at(40 * 60)), None);
        assert_eq!(
            r.next(&quiet(65 * 60), at(65 * 60)),
            Some((Reminder::Idle, Vec::new()))
        );
        assert_eq!(r.next(&quiet(90 * 60), at(90 * 60)), None, "once per watch");
    }

    #[tokio::test]
    async fn a_reminder_is_withdrawn_once_its_condition_clears() {
        let hub = hub();
        hub.set_status("me", Status::Busy, None);
        let mut r = Reminders::default();
        hub.submit_peer_notice("me", "peer:op:r1", "approve".into());
        r.track(
            Reminder::Approval,
            ids(&["p1"]),
            Some("session-notice:peer:op:r1".into()),
        );
        let still = Observed {
            approvals: ids(&["p1"]),
            ..Observed::default()
        };
        r.withdraw_resolved(&hub, "me", &still);
        assert_eq!(hub.queue_and_drafts("me", |_| true).unwrap().0.len(), 1);
        r.withdraw_resolved(&hub, "me", &Observed::default());
        assert!(hub.queue_and_drafts("me", |_| true).unwrap().0.is_empty());
        assert!(r.outstanding.is_empty());
    }

    #[test]
    fn a_held_turn_is_not_idle() {
        let hub = hub();
        hub.set_status("peer", Status::Busy, None);
        let mut meta = hub.session_info("peer").unwrap().meta;
        let busy = Observed::of(&meta, vec![], vec![], IDLE_REMINDER_AFTER);
        assert_eq!(busy.idle, Some(IDLE_REMINDER_AFTER));
        meta.paused = true;
        assert_eq!(
            Observed::of(&meta, vec![], vec![], IDLE_REMINDER_AFTER).idle,
            None
        );
        meta.paused = false;
        let waiting = Observed::of(&meta, ids(&["p1"]), vec![], IDLE_REMINDER_AFTER);
        assert_eq!(waiting.idle, None, "waiting on the human is not a stall");
    }

    #[test]
    fn a_reminder_says_it_is_not_the_end_of_the_turn() {
        let text = reminder_text("sess-2", " (Land it)", "op-1", Reminder::Approval);
        assert!(
            text.starts_with(
                "[Cowboy] Reminder: session sess-2 (Land it), running your message op-1"
            )
        );
        assert!(text.contains("Only the human can approve it"));
        assert!(text.contains("your completion notice still follows"));
    }

    #[test]
    fn the_next_step_fits_the_sender() {
        let wait = wait_command("sess-2", "op-1");
        assert!(wait.contains("cowboy api GET '/api/sessions/sess-2/prompts/op-1?wait_ms=50000'"));
        assert!(next_step(true, false, &wait).starts_with("End your turn"));
        assert!(next_step(false, false, &wait).contains(&wait));
        assert!(next_step(false, true, &wait).contains("after you end this turn"));
    }

    #[test]
    fn an_agent_dispatches_into_an_antigravity_session_like_any_other() {
        let hub = hub();
        for name in [
            "queue.submit",
            "queue.send",
            "drafts.activate",
            "sessions.retry",
        ] {
            let mut input = json!({"session_id":"agy","text":"x","id":"d"});
            assert!(admit(&hub, name, &mut input, "me").is_ok(), "{name}");
        }
    }

    #[tokio::test]
    async fn an_old_receipt_recovers_only_while_its_scoped_watch_exists() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let mut record = Watch::new(
            "me".into(),
            Some("owner".into()),
            "sess-9".into(),
            "execution-initial:sess-9".into(),
            true,
        )
        .record;
        record.generation = "old".into();
        let receipt = json!({"status":"accepted","notify":true,"watch":"old",
            "target":record.target,"prompt":record.prompt,"result":{"session_id":"sess-9"}});
        for id in [&record.sender, &record.target] {
            store
                .insert_session(&crate::store::fixtures::session(id))
                .await
                .unwrap();
        }
        store.insert_peer_watch(&record).await.unwrap();
        let recovering = replayed(Some(&store), "me", Some(receipt.clone()), "op")
            .await
            .unwrap();
        assert_eq!(recovering["notify"], "recovering");
        assert_eq!(
            recovering["next"],
            format!(
                "Cowboy restarted; restart tracking remains. Check with: {}",
                wait_command(&record.target, &record.prompt)
            )
        );
        let other = replayed(Some(&store), "other", Some(receipt.clone()), "op")
            .await
            .unwrap();
        assert_eq!(other["notify"], "lost");
        store.delete_peer_watch(&record).await.unwrap();
        let retired = replayed(Some(&store), "me", Some(receipt), "op")
            .await
            .unwrap();
        assert_eq!(retired["notify"], "lost");
        assert!(
            retired["next"]
                .as_str()
                .unwrap()
                .contains("prompts/execution-initial:sess-9")
        );
    }

    #[tokio::test]
    async fn a_current_or_pending_receipt_needs_no_watch_lookup() {
        let current = json!({"status":"accepted","notify":true,"watch":*GENERATION});
        assert_eq!(
            replayed(None, "me", Some(current.clone()), "d")
                .await
                .unwrap(),
            current
        );
        assert_eq!(
            replayed(None, "me", None, "d").await.unwrap()["status"],
            "pending"
        );
    }

    #[test]
    fn a_watch_follows_one_dispatch_attempt_and_its_own_turn() {
        use PromptProgress as P;
        let finished = || P::Finished {
            stop_reason: "end_turn".into(),
            echo_seq: 4,
        };
        assert_eq!(
            settle(P::Queued, true, Some(Status::Busy)),
            Err(false),
            "a requeue resets"
        );
        assert_eq!(settle(P::Running, false, Some(Status::Busy)), Err(true));
        assert_eq!(
            settle(finished(), true, Some(Status::Crashed)),
            Ok(Outcome::Finished {
                stop_reason: "end_turn".into(),
                echo_seq: 4
            })
        );
        assert_eq!(
            settle(P::Stopped(Status::Crashed), true, Some(Status::Crashed)),
            Ok(Outcome::Stopped(Status::Crashed))
        );
        assert_eq!(settle(P::Unknown, true, Some(Status::Busy)), Err(true));
        assert_eq!(
            settle(P::Unknown, true, Some(Status::Running)),
            Ok(Outcome::Ended)
        );
        assert_eq!(
            settle(P::Unknown, false, Some(Status::Running)),
            Ok(Outcome::Withdrawn)
        );
        assert_eq!(settle(P::Gone, true, None), Ok(Outcome::Gone));
    }

    #[test]
    fn the_notice_names_the_session_the_prompt_and_how_to_read_it() {
        let reply = tail(&"x".repeat(EXCERPT_CHARS + 10));
        let outcome = Outcome::Finished {
            stop_reason: "end_turn".into(),
            echo_seq: 3,
        };
        let text = notice_text("sess-2", " (Land it)", "op-1", &outcome, Some(&reply));
        assert!(text.starts_with(
            "[Cowboy] Session sess-2 (Land it) finished the turn for your message op-1: end_turn."
        ));
        assert!(text.contains(&format!("…{}", "x".repeat(EXCERPT_CHARS))));
        assert!(text.ends_with("cowboy.sessions.history(\"sess-2\",{limit:6,chars:2000})."));
        let crashed = notice_text(
            "sess-2",
            "",
            "op-1",
            &Outcome::Stopped(Status::Crashed),
            None,
        );
        assert!(crashed.contains("stopped before finishing your message op-1: crashed"));
    }
}
