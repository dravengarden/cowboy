# SQLite observe, phase 1

This crate is the deliberately isolated FFI exception to Matrix's
`unsafe_code = "deny"` policy. It links the same bundled
`libsqlite3-sys = 0.30.1` as SQLx and keeps all raw handles and callbacks
inside the crate. Hook installation is done while SQLx's worker is paused
by its locked handle. No callback exports SQL parameter values, allocates
summary strings, takes a Rust mutex, or logs through tracing.

The main pool's observer has a separate holder slot and weak connection
registry. The holder seqlock also publishes the immutable cell index: the
SQL fingerprint remains the direct SQL hash, but identical templates can
carry different origin labels, so the index avoids attributing a holder to
the first label ever seen for that fingerprint. A bounded retired-connection queue preserves final observations
until the next drain, including close-time rollback, without keeping closed
connections alive indefinitely. A pool-scoped sampler ends when the owning
storage is dropped. The guard closes a fallback connection if restoration
is abandoned.

Store methods return anyhow errors using both bare `?` and per-query
contexts: there is no single common SQLx error-conversion path.
`query_origin` observes driver errors at the named provider registry and
machine status writes, and notice reconciliation observes its query result.
Handler timeouts are observed independently on all instrumented connections;
other driver errors outside these boundary calls are not yet comprehensive.
A SQLx busy error exposed at one of these boundaries may also be counted as
a busy timeout by the handler (the two instruments represent different
observations, not disjoint error categories).

The local histograms are delta observations, with approximate bucket-upper
percentiles. A global distribution includes detail distributions, so the
CLI aggregates global points without adding their detail points a second
time. Detail rows are available through logs query. Daily and minute admission reservations are atomically persisted in the
local evidence directory before emission; an interrupted reservation can
only reduce remaining allowance. Per-fingerprint and outlier traffic can be lost when
their bounded tables/queues fill or local logging rejects submissions.
