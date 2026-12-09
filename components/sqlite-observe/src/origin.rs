use std::cell::RefCell;
use std::future::Future;
use tracing::{
    Instrument, Subscriber,
    field::{Field, Visit},
    span::{Attributes, Id},
};
use tracing_subscriber::{Layer, layer::Context, registry::LookupSpan};

thread_local! {
    static ORIGINS: RefCell<Vec<[u8; 80]>> = const { RefCell::new(Vec::new()) };
}

pub fn origin<T>(label: &'static str, future: impl Future<Output = T>) -> impl Future<Output = T> {
    future.instrument(tracing::info_span!(target: "sqlite_observe", "sqlite_origin", label))
}

pub(crate) fn current() -> [u8; 80] {
    ORIGINS.with(|s| s.borrow().last().copied().unwrap_or([0; 80]))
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
            ORIGINS.with(|s| {
                let mut s = s.borrow_mut();
                let label = label.or_else(|| s.last().copied()).unwrap_or([0; 80]);
                s.push(label);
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
    origin(label, future)
        .await
        .inspect_err(crate::observe_error)
}
