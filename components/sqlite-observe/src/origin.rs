use std::cell::RefCell;
use std::future::Future;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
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

#[derive(Clone)]
struct ScopeEntry {
    label: [u8; 80],
    timeout: Option<Arc<AtomicBool>>,
}
pub(crate) fn current() -> [u8; 80] {
    ORIGINS.with(|s| s.borrow().last().map(|e| e.label).unwrap_or([0; 80]))
}
pub(crate) fn mark_timeout() {
    ORIGINS.with(|s| {
        if let Some(marker) = s.borrow().last().and_then(|e| e.timeout.as_ref()) {
            marker.store(true, Ordering::Release);
        }
    });
}

/// One SQLx execution, propagated to its worker with the existing tracing span.
/// No callback allocates or locks: the marker is obtained on span entry.
pub struct ErrorScope {
    span: tracing::Span,
    timeout: Option<Arc<AtomicBool>>,
    errors: Arc<crate::ErrorCounters>,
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
        let span = tracing::info_span!(target:"sqlite_observe","sqlite_error_scope",
            source_file = site.file(), source_line = site.line());
        let timeout = {
            let _entered = span.enter();
            ORIGINS.with(|s| s.borrow().last().and_then(|e| e.timeout.clone()))
        };
        Self {
            span,
            timeout,
            errors: crate::current_errors(),
        }
    }
    pub fn enter(&self) -> tracing::span::Entered<'_> {
        self.span.enter()
    }
    pub fn observe(&self, error: &sqlx::Error) {
        self.errors.observe(
            error,
            self.timeout.as_ref().map(|m| m.load(Ordering::Acquire)),
        );
    }
    pub async fn run_chain<T, E: std::error::Error + 'static>(
        &self,
        future: impl Future<Output = Result<T, E>>,
    ) -> Result<T, E> {
        future
            .instrument(self.span.clone())
            .await
            .inspect_err(|error| {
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
        future
            .instrument(self.span.clone())
            .await
            .inspect_err(|e| self.observe(e))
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
                span.extensions_mut()
                    .insert(Arc::new(AtomicBool::new(false)));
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
            let timeout = span
                .scope()
                .find_map(|s| s.extensions().get::<Arc<AtomicBool>>().cloned());
            // Each SQLx command enters its caller's execution span. A
            // prepare-only failure has no trace callback and must retain
            // SQLx's own slow log, even after a previous observed statement.
            if timeout.is_some() {
                crate::OBSERVED_WORKER.with(|v| v.set(false));
            }
            ORIGINS.with(|s| {
                let mut s = s.borrow_mut();
                let label = label
                    .or_else(|| s.last().map(|e| e.label))
                    .unwrap_or([0; 80]);
                let timeout = timeout.or_else(|| s.last().and_then(|e| e.timeout.clone()));
                s.push(ScopeEntry { label, timeout });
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
