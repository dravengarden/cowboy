use super::request::{Kind, ResolvedQuery};
use crate::logs::storage::diagnostics::ScanCoverage;
use crate::trace_evidence::TraceSession;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::VecDeque,
    sync::Arc,
    time::{Duration, Instant},
};

const MAX_PAGE_BYTES: usize = 12 * 1024;
const MAX_CHAIN_BYTES: usize = 64 * 1024;
const MAX_STATES: usize = 32;
const MAX_REGISTRY_BYTES: usize = 2 * 1024 * 1024;
const MAX_CALLER_CHAINS: usize = 2;
const CURSOR_TTL: Duration = Duration::from_secs(5 * 60);
const SIZING_CURSOR: &str = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Availability {
    Available,
    Offline,
    Unsupported,
    Unavailable,
}

#[derive(Clone, Debug, Serialize)]
pub struct Target {
    pub id: String,
    pub availability: Availability,
    pub scan: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Coverage {
    pub scan: &'static str,
    pub population: &'static str,
    pub clock: &'static str,
    pub retained_from_ms: Option<i64>,
    pub retained_to_ms: Option<i64>,
    pub issues: Vec<&'static str>,
}

impl Coverage {
    pub(crate) fn unavailable(reason: &'static str) -> Self {
        Self::new("unavailable", "unavailable", "unknown", [reason])
    }

    pub(crate) fn new(
        scan: &'static str,
        population: &'static str,
        clock: &'static str,
        issues: impl IntoIterator<Item = &'static str>,
    ) -> Self {
        Self {
            scan,
            population,
            clock,
            retained_from_ms: None,
            retained_to_ms: None,
            issues: issues.into_iter().collect(),
        }
    }

    pub(crate) fn from_scan(
        scan: &ScanCoverage,
        population: &'static str,
        clock: &'static str,
    ) -> Self {
        let mut coverage = Self::new(
            if scan.complete {
                "complete"
            } else if scan.opened {
                "partial"
            } else {
                "unavailable"
            },
            population,
            clock,
            scan.issues.iter().copied(),
        );
        coverage.retained_from_ms = scan.oldest;
        coverage.retained_to_ms = scan.newest;
        coverage
    }

    pub(crate) fn add_issue(&mut self, issue: &'static str) {
        if !self.issues.contains(&issue) {
            self.issues.push(issue);
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ProviderAvailability {
    population: &'static str,
    acquisition: &'static str,
    generation: Option<String>,
}

pub(crate) fn local_resource_availability() -> [ProviderAvailability; 2] {
    ["client_resource", "server_resource"].map(|population| ProviderAvailability {
        population,
        acquisition: "not_installed",
        generation: None,
    })
}

#[derive(Clone, Debug, Serialize)]
pub struct Payload {
    pub kind: &'static str,
    pub rows: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub facts: Option<Value>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Page {
    pub schema: &'static str,
    pub resolved_query: ResolvedQuery,
    pub observed_at_ms: i64,
    pub targets: Vec<Target>,
    pub omitted_targets: usize,
    pub coverage: Coverage,
    pub providers: [ProviderAvailability; 2],
    pub result: Payload,
    pub omitted_rows: usize,
    pub next_cursor: Option<String>,
}

fn encoded_len<T: Serialize>(value: &T) -> usize {
    serde_json::to_vec(value).map_or(usize::MAX, |bytes| bytes.len())
}

impl Page {
    fn take_rows(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.result.rows)
    }

    fn fits(&self) -> bool {
        encoded_len(self) <= MAX_PAGE_BYTES
    }
}

struct CursorPage {
    handle: String,
    page: Arc<Page>,
}

struct Chain {
    caller: String,
    kind: Kind,
    expires: Instant,
    size: usize,
    pages: Vec<CursorPage>,
    proofs: Arc<Vec<TraceSession>>,
}

#[derive(Default)]
pub(crate) struct Cursors {
    chains: Mutex<VecDeque<Chain>>,
}

impl Cursors {
    pub(crate) fn replay(
        &self,
        caller: &str,
        kind: Kind,
        handle: &str,
    ) -> Option<(Arc<Page>, Arc<Vec<TraceSession>>)> {
        let mut chains = self.chains.lock();
        chains.retain(|chain| Instant::now() < chain.expires);
        chains.iter().find_map(|chain| {
            if chain.caller != caller || chain.kind != kind {
                return None;
            }
            let page = chain.pages.iter().find(|page| page.handle == handle)?;
            Some((Arc::clone(&page.page), Arc::clone(&chain.proofs)))
        })
    }

    pub(crate) fn fit(
        &self,
        mut page: Page,
        caller: &str,
        proofs: Arc<Vec<TraceSession>>,
        allow_cursor: bool,
        started: Instant,
    ) -> Option<Page> {
        if page.targets.iter().any(|target| encoded_len(target) > 512) {
            return None;
        }
        let mut rows = page.take_rows();
        let continuation = allow_cursor && page.omitted_rows == 0;
        let candidates = rows.len();
        // Reserve the cursor and omission metadata before admitting the
        // first row. Issued pages keep their exact encoded projection.
        page.next_cursor = continuation.then(|| SIZING_CURSOR.into());
        page.omitted_rows = page.omitted_rows.saturating_add(candidates);
        if !page.fits() {
            return None;
        }
        let output_limit = page.resolved_query.limit;
        let mut split = split_rows(&page, &mut rows, output_limit);
        if split.is_empty() {
            if candidates > 0 {
                page.coverage.add_issue("response_row_exceeds_budget");
            }
            page.next_cursor = None;
            return page.fits().then_some(page);
        }
        page.result.rows = split.remove(0);
        page.omitted_rows = page.omitted_rows.saturating_sub(page.result.rows.len());
        page.next_cursor = None;
        if !split.is_empty()
            && continuation
            && rows.is_empty()
            && let Some(next) = self.register(caller, &page, split, proofs, started)
        {
            page.omitted_rows = 0;
            page.next_cursor = Some(next);
        }
        if page.omitted_rows > 0 && page.next_cursor.is_none() {
            page.coverage.add_issue("output_omitted");
        }
        page.fits().then_some(page)
    }

    fn register(
        &self,
        caller: &str,
        base: &Page,
        split: Vec<Vec<Value>>,
        proofs: Arc<Vec<TraceSession>>,
        started: Instant,
    ) -> Option<String> {
        let ids: Vec<_> = (0..split.len())
            .map(|_| uuid::Uuid::new_v4().simple().to_string())
            .collect();
        let first = ids.first()?.clone();
        let mut size = encoded_len(&*proofs).checked_add(caller.len())?;
        let mut pages = Vec::with_capacity(ids.len());
        for (index, rows) in split.into_iter().enumerate() {
            let mut page = base.clone();
            page.result.rows = rows;
            page.omitted_rows = 0;
            page.next_cursor = ids.get(index + 1).cloned();
            if !page.fits() {
                return None;
            }
            size = size.checked_add(encoded_len(&page) + ids[index].len())?;
            if size > MAX_CHAIN_BYTES || pages.len() == MAX_STATES {
                return None;
            }
            pages.push(CursorPage {
                handle: ids[index].clone(),
                page: Arc::new(page),
            });
        }
        let expires = started + CURSOR_TTL;
        if Instant::now() >= expires {
            return None;
        }
        let mut chains = self.chains.lock();
        chains.retain(|chain| Instant::now() < chain.expires);
        while chains.iter().filter(|chain| chain.caller == caller).count() >= MAX_CALLER_CHAINS {
            let index = chains.iter().position(|chain| chain.caller == caller)?;
            chains.remove(index);
        }
        while chains.iter().map(|chain| chain.size).sum::<usize>() + size > MAX_REGISTRY_BYTES
            || chains.iter().map(|chain| chain.pages.len()).sum::<usize>() + pages.len()
                > MAX_STATES
        {
            chains.pop_front()?;
        }
        chains.push_back(Chain {
            caller: caller.into(),
            kind: base.resolved_query.kind,
            expires,
            size,
            pages,
            proofs,
        });
        Some(first)
    }
}

fn split_rows(base: &Page, rows: &mut Vec<Value>, limit: usize) -> Vec<Vec<Value>> {
    let metadata = encoded_len(base);
    let mut total = metadata;
    let mut slices = Vec::new();
    let mut current = Vec::new();
    let mut accepted = 0;
    for row in rows.iter() {
        let cost = encoded_len(row).saturating_add(1);
        if metadata.saturating_add(cost) > MAX_PAGE_BYTES {
            break;
        }
        if current.len() >= limit || total.saturating_add(cost) > MAX_PAGE_BYTES {
            slices.push(std::mem::take(&mut current));
            total = metadata;
            if slices.len() > MAX_STATES {
                break;
            }
        }
        current.push(row.clone());
        total += cost;
        accepted += 1;
    }
    if !current.is_empty() {
        slices.push(current);
    }
    rows.drain(..accepted);
    slices
}
