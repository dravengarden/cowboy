use crate::completion::CompletionSlot;
use std::cell::RefCell;
use std::future::Future;
use std::sync::{
    Arc, OnceLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use tracing::{
    Instrument, Subscriber,
    field::{Field, Visit},
    span::{Attributes, Id},
};
use tracing_subscriber::{Layer, layer::Context, registry::LookupSpan};

thread_local! {
    static ORIGINS: RefCell<Vec<ScopeEntry>> = const { RefCell::new(Vec::new()) };
}

pub fn origin<T>(label: &'static str, future: impl Future<Output = T>) -> impl Future<Output = T> {
    future.instrument(tracing::info_span!(target: "sqlite_observe", "sqlite_origin", label))
}

// Fixed-size compile-time coordinates. No SQL text or bound values, and no
// allocation/locking on the SQLite callback path.
#[derive(Clone, Copy)]
pub(crate) struct SourceSite {
    file: [u8; 112],
    line: u32,
}
impl Default for SourceSite {
    fn default() -> Self {
        Self {
            file: [0; 112],
            line: 0,
        }
    }
}
impl Visit for SourceSite {
    fn record_debug(&mut self, _: &Field, _: &dyn std::fmt::Debug) {}
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "source_file" {
            let n = value.len().min(self.file.len());
            self.file[..n].copy_from_slice(&value.as_bytes()[..n]);
        }
    }
    fn record_u64(&mut self, field: &Field, value: u64) {
        if field.name() == "source_line" {
            self.line = u32::try_from(value).unwrap_or_default();
        }
    }
}
impl SourceSite {
    pub(crate) fn display(self) -> Option<String> {
        (self.line != 0 && self.file[0] != 0)
            .then(|| format!("{}:{}", crate::stats::label(&self.file), self.line))
    }
}

struct ExecutionMarker {
    timeout: AtomicBool,
    first_poll: AtomicU64,
    site: SourceSite,
    completion_claimed: AtomicBool,
    completion_ambiguous: AtomicBool,
    completion: OnceLock<(Arc<CompletionSlot>, u64)>,
}

#[derive(Clone)]
struct ScopeEntry {
    label: [u8; 80],
    execution: Option<Arc<ExecutionMarker>>,
}

pub(crate) fn current_statement() -> ([u8; 80], SourceSite, u64) {
    ORIGINS.with(|s| {
        let s = s.borrow();
        let Some(entry) = s.last() else {
            return ([0; 80], SourceSite::default(), 0);
        };
        let (site, poll) = entry
            .execution
            .as_ref()
            .map_or((SourceSite::default(), 0), |marker| {
                (marker.site, marker.first_poll.load(Ordering::Acquire))
            });
        (entry.label, site, poll)
    })
}

pub(crate) fn mark_timeout() {
    ORIGINS.with(|s| {
        if let Some(marker) = s.borrow().last().and_then(|e| e.execution.as_ref()) {
            marker.timeout.store(true, Ordering::Release);
        }
    });
}

/// Attach a statement to the caller's existing execution marker at STMT,
/// before it can return a row. A scope used for multiple statements cannot
/// supply a reliable individual return boundary. Only the first claimant
/// writes the OnceLock, so the callback never waits for its initialization.
pub(crate) fn bind_statement_completion(slot: &Arc<CompletionSlot>, token: u64) -> bool {
    ORIGINS.with(|s| {
        let entries = s.borrow();
        let Some(marker) = entries.last().and_then(|e| e.execution.as_ref()) else {
            return false;
        };
        if marker.completion_claimed.swap(true, Ordering::AcqRel) {
            marker.completion_ambiguous.store(true, Ordering::Release);
            return false;
        }
        slot.prepare(token) && marker.completion.set((Arc::clone(slot), token)).is_ok()
    })
}

/// One SQLx execution, propagated to its worker with the existing tracing span.
/// No callback allocates or locks: the marker is obtained on span entry.
pub struct ErrorScope {
    span: tracing::Span,
    execution: Option<Arc<ExecutionMarker>>,
    errors: Arc<crate::ErrorCounters>,
    lane: crate::PoolLane,
    site: &'static std::panic::Location<'static>,
}
impl ErrorScope {
    #[track_caller]
    pub fn new() -> Self {
        Self::at(std::panic::Location::caller())
    }

    /// Source coordinates are compile-time evidence, never SQL text or bound
    /// values. SQLx's slow-acquire warning inherits this span even when there
    /// was no statement-level origin label and SQLite has not started a query.
    pub fn at(site: &'static std::panic::Location<'static>) -> Self {
        Self::for_lane(site, crate::PoolLane::Unknown)
    }

    pub fn for_store(site: &'static std::panic::Location<'static>) -> Self {
        Self::for_lane(site, crate::PoolLane::current_or_main())
    }

    fn for_lane(site: &'static std::panic::Location<'static>, lane: crate::PoolLane) -> Self {
        let span = tracing::info_span!(target:"sqlite_observe","sqlite_error_scope",
            source_file = site.file(), source_line = site.line(), pool_lane = lane.as_str());
        let execution = {
            let _entered = span.enter();
            ORIGINS.with(|s| s.borrow().last().and_then(|e| e.execution.clone()))
        };
        Self {
            span,
            execution,
            errors: crate::current_errors(),
            lane,
            site,
        }
    }
    pub fn enter(&self) -> tracing::span::Entered<'_> {
        self.span.enter()
    }

    /// Mark the actual first poll, not construction or tracing span lookup.
    /// A later STMT can bound dispatch/prepare time only when this mark lies
    /// after the preceding PROFILE (not a multi-statement execution).
    pub fn mark_polled(&self) {
        if let Some(marker) = &self.execution
            && marker.first_poll.load(Ordering::Relaxed) == 0
        {
            let _ = marker.first_poll.compare_exchange(
                0,
                crate::now().max(1),
                Ordering::Release,
                Ordering::Relaxed,
            );
        }
    }
    /// The observed execution boundary, not a SQLite worker timestamp.
    /// Dropped futures and incomplete streams have no return measurement.
    pub fn mark_ready(&self) {
        if let Some(marker) = &self.execution
            && !marker.completion_ambiguous.load(Ordering::Acquire)
            && let Some((slot, token)) = marker.completion.get()
        {
            slot.complete(*token, crate::now());
        }
    }
    pub fn observe(&self, error: &sqlx::Error) {
        self.errors.observe(
            error,
            self.execution
                .as_ref()
                .map(|m| m.timeout.load(Ordering::Acquire)),
            self.lane,
        );
        if matches!(error, sqlx::Error::PoolTimedOut) {
            tracing::warn!(target: "sqlite_observe", source_file = self.site.file(),
                source_line = self.site.line(), pool_lane = self.lane.as_str(),
                "SQLite pool acquisition timed out");
        }
    }
    pub async fn run_chain<T, E: std::error::Error + 'static>(
        &self,
        future: impl Future<Output = Result<T, E>>,
    ) -> Result<T, E> {
        self.mark_polled();
        let result = future.instrument(self.span.clone()).await;
        self.mark_ready();
        result.inspect_err(|error| {
            let mut cause: Option<&(dyn std::error::Error + 'static)> = Some(error);
            while let Some(err) = cause {
                if let Some(sql) = err.downcast_ref::<sqlx::Error>() {
                    self.observe(sql);
                    break;
                }
                cause = err.source();
            }
        })
    }
    pub async fn run<T>(
        &self,
        future: impl Future<Output = Result<T, sqlx::Error>>,
    ) -> Result<T, sqlx::Error> {
        self.mark_polled();
        let result = future.instrument(self.span.clone()).await;
        self.mark_ready();
        result.inspect_err(|e| self.observe(e))
    }
}
impl Default for ErrorScope {
    fn default() -> Self {
        Self::new()
    }
}

struct Label([u8; 80]);
impl Visit for Label {
    fn record_debug(&mut self, _: &Field, _: &dyn std::fmt::Debug) {}
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "label" {
            let n = value.len().min(self.0.len());
            self.0[..n].copy_from_slice(&value.as_bytes()[..n]);
        }
    }
}

pub struct OriginLayer;
impl<S: Subscriber + for<'a> LookupSpan<'a>> Layer<S> for OriginLayer {
    fn on_new_span(&self, attrs: &Attributes<'_>, id: &Id, ctx: Context<'_, S>) {
        if attrs.metadata().target() == "sqlite_observe"
            && let Some(span) = ctx.span(id)
        {
            if attrs.metadata().name() == "sqlite_error_scope" {
                let mut site = SourceSite::default();
                attrs.record(&mut site);
                span.extensions_mut().insert(Arc::new(ExecutionMarker {
                    timeout: AtomicBool::new(false),
                    first_poll: AtomicU64::new(0),
                    site,
                    completion_claimed: AtomicBool::new(false),
                    completion_ambiguous: AtomicBool::new(false),
                    completion: OnceLock::new(),
                }));
                return;
            }
            let mut label = Label([0; 80]);
            attrs.record(&mut label);
            span.extensions_mut().insert(label);
        }
    }
    fn on_enter(&self, id: &Id, ctx: Context<'_, S>) {
        if let Some(span) = ctx.span(id) {
            // SQLx enters the caller's current span, which may be nested.
            let label = span
                .scope()
                .find_map(|s| s.extensions().get::<Label>().map(|l| l.0));
            let execution = span
                .scope()
                .find_map(|s| s.extensions().get::<Arc<ExecutionMarker>>().cloned());
            // Each SQLx command enters its caller's execution span. A
            // prepare-only failure has no trace callback and must retain
            // SQLx's own slow log, even after a previous observed statement.
            if execution.is_some() {
                crate::OBSERVED_WORKER.with(|v| v.set(false));
            }
            ORIGINS.with(|s| {
                let mut s = s.borrow_mut();
                let label = label
                    .or_else(|| s.last().map(|e| e.label))
                    .unwrap_or([0; 80]);
                let execution = execution.or_else(|| s.last().and_then(|e| e.execution.clone()));
                s.push(ScopeEntry { label, execution });
            });
        }
    }
    fn on_exit(&self, _: &Id, _: Context<'_, S>) {
        ORIGINS.with(|s| {
            s.borrow_mut().pop();
        });
    }
}

pub async fn query_origin<T>(
    label: &'static str,
    future: impl Future<Output = Result<T, sqlx::Error>>,
) -> Result<T, sqlx::Error> {
    origin(label, future).await
}
