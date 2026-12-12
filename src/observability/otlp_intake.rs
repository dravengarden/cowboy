use super::*;

enum OtlpProjection<'a> {
    Browser(&'a str),
    Runtime {
        scope: Option<crate::trace_evidence::LocalTraceScope>,
        legacy_export: bool,
    },
}

impl Observability {
    /// Authentication is supplied by the route, never by an OTLP resource.
    /// Reserve before aggregation: a rejected/retried request cannot increment
    /// a counter until its complete sanitized batch has entered the writer.
    pub fn submit_otlp(
        &self,
        principal: &str,
        signal: crate::otlp::Signal,
        batch_id: &str,
        body: &[u8],
    ) -> Result<(), &'static str> {
        self.submit_browser_otlp(principal, signal, batch_id, body, "off")
    }

    pub fn submit_browser_otlp(
        &self,
        principal: &str,
        signal: crate::otlp::Signal,
        batch_id: &str,
        body: &[u8],
        performance_scope: &str,
    ) -> Result<(), &'static str> {
        if !valid_token(batch_id, 128) {
            return Err("invalid OTLP batch identity");
        }
        let mut request =
            crate::otlp::Request::decode(signal, body).map_err(|_| "invalid OTLP request")?;
        let local_performance = request.local_only().unwrap_or(false);
        let result = request
            .sanitize(principal)
            .map_err(|_| "invalid OTLP data")
            .and_then(|()| {
                self.admit_otlp(
                    principal,
                    signal,
                    batch_id,
                    body,
                    request,
                    OtlpProjection::Browser(performance_scope),
                )
            });
        if local_performance {
            let counter = match result {
                Ok(()) => &self.health.frontend_performance_accepted,
                Err("frontend performance pilot disabled") => {
                    &self.health.frontend_performance_refused
                }
                Err("observability queue full") => {
                    self.health
                        .frontend_performance_dropped
                        .fetch_add(1, Ordering::Relaxed);
                    &self.health.frontend_performance_errors
                }
                Err(_) => &self.health.frontend_performance_errors,
            };
            counter.fetch_add(1, Ordering::Relaxed);
        } else {
            self.health.controller_admission(&result);
        }
        result
    }

    pub fn begin_command_trace(text: &str) -> Option<crate::runtime_trace::SpanTimer> {
        // Deserialize only propagation metadata, never copy a prompt/content
        // object into the telemetry representation.
        #[derive(Deserialize)]
        struct Carrier {
            traceparent: Option<String>,
        }
        if !text.contains("\"traceparent\"") {
            return None;
        }
        let parent = serde_json::from_str::<Carrier>(text)
            .ok()
            .and_then(|v| v.traceparent)?;
        let context = crate::runtime_trace::TraceContext::from_browser(&parent)?;
        crate::runtime_trace::SpanTimer::start(
            &context,
            crate::runtime_trace::Stage::ControllerDispatch,
        )
    }

    pub fn finish_command_trace(
        &self,
        principal: &str,
        span: crate::runtime_trace::SpanTimer,
        accepted: bool,
    ) {
        if let Some(record) = span.finish(if accepted {
            crate::runtime_trace::Outcome::Ok
        } else {
            crate::runtime_trace::Outcome::Error
        }) {
            self.record_span(&crate::trace_evidence::owner_hash(principal), &record, None);
        }
    }

    pub fn bind_runtime_trace(
        &self,
        principal: &str,
        machine: &str,
        session: &str,
        cmid: &str,
        span: &crate::runtime_trace::SpanTimer,
    ) {
        self.runtime
            .lock()
            .bind(principal, machine, session, cmid, &span.record.context);
    }

    pub fn bind_scoped_runtime_trace(
        &self,
        principal: &str,
        session: crate::trace_evidence::TraceSession,
        cmid: &str,
        span: &crate::runtime_trace::SpanTimer,
    ) {
        self.runtime
            .lock()
            .bind_scoped(principal, session, cmid, &span.record.context);
    }

    pub fn dispatch_trace(
        &self,
        session: &str,
        cmid: Option<&str>,
    ) -> Option<crate::runtime_trace::TraceCarrier> {
        let (owner, queue, carrier) = self.runtime.lock().dispatch(session, cmid?)?;
        if let Some(record) = queue {
            self.record_span(&owner, &record, None);
        }
        Some(carrier)
    }

    pub fn finish_delivery_trace(
        &self,
        carrier: &crate::runtime_trace::TraceCarrier,
        accepted: bool,
    ) {
        let result = self.runtime.lock().delivery(
            &carrier.context,
            if accepted {
                crate::runtime_trace::Outcome::Ok
            } else {
                crate::runtime_trace::Outcome::Error
            },
        );
        if let Some((owner, record)) = result {
            self.record_span(&owner, &record, None);
        }
    }

    pub fn record_runtime_spans(
        &self,
        machine: &str,
        session: &str,
        records: &[crate::runtime_trace::SpanRecord],
    ) {
        for record in records
            .iter()
            .take(crate::runtime_trace::MAX_SPANS_PER_FRAME)
        {
            let owner = self.runtime.lock().accept(machine, session, record);
            if let Some(owner) = owner {
                self.record_span(&owner, record, Some(machine));
            }
        }
    }

    fn record_span(
        &self,
        owner: &str,
        record: &crate::runtime_trace::SpanRecord,
        emitter_machine: Option<&str>,
    ) {
        let request = crate::otlp::runtime_span(owner, record);
        let export = request.export();
        let scope = self.runtime.lock().local_scope(record, emitter_machine);
        let legacy_export = emitter_machine.is_none()
            || crate::trace_evidence::legacy_export_allows_time(
                record.started_ns,
                record.duration_ns,
                crate::runtime_trace::now_ns(),
            );
        let result = self.admit_otlp(
            owner,
            crate::otlp::Signal::Traces,
            record.context.span_id(),
            export.protobuf.as_bytes(),
            request,
            OtlpProjection::Runtime {
                scope,
                legacy_export,
            },
        );
        self.health.controller_admission(&result);
    }

    fn admit_otlp(
        &self,
        principal: &str,
        signal: crate::otlp::Signal,
        batch_id: &str,
        body: &[u8],
        mut request: crate::otlp::Request,
        projection: OtlpProjection<'_>,
    ) -> Result<(), &'static str> {
        let local_only = request
            .local_only()
            .map_err(|_| "mixed OTLP destinations")?;
        if local_only
            && !matches!(&projection, OtlpProjection::Browser(scope) if request.allows_frontend_performance(scope))
        {
            return Err("frontend performance pilot disabled");
        }
        if local_only && self.frontend_performance_store.is_none() {
            return Err("observability unavailable");
        }
        let key = scoped_identity(principal, &format!("otlp:{signal:?}"), batch_id);
        let digest = format!("{:x}", Sha256::digest(body));
        let mut admission = self.admission.lock();
        if let Some(previous) = admission.seen.get(&key) {
            if previous != &digest {
                return Err("batch identity reused with different content");
            }
            self.health
                .duplicate_batches
                .fetch_add(1, Ordering::Relaxed);
            return Ok(());
        }
        if *self.shutdown.borrow() {
            return Err("observability unavailable");
        }
        let permit = self.tx.try_reserve().map_err(|_| {
            self.health.dropped_batches.fetch_add(1, Ordering::Relaxed);
            "observability queue full"
        })?;
        // Local analysis sums delta buckets by window. It does not consume
        // the exporter’s process-lifetime cumulative series.
        let candidate = if signal == crate::otlp::Signal::Metrics && !local_only {
            let mut candidate = admission.metrics.clone();
            candidate
                .aggregate(&mut request)
                .map_err(|_| "invalid OTLP metric streams")?;
            Some(candidate)
        } else {
            None
        };
        let export = match &projection {
            OtlpProjection::Browser(_) if !local_only => request.legacy_browser_export(),
            OtlpProjection::Runtime {
                legacy_export: true,
                ..
            } => Some(request.export()),
            _ => None,
        };
        if let OtlpProjection::Runtime {
            scope: Some(scope), ..
        } = projection
        {
            // Private correlation is attached after preparing the independent
            // legacy export. The shared admission still accounts for both.
            crate::otlp::stamp_local_runtime_trace(&mut request, &scope);
        }
        let records = request.records();
        // Protobuf -> JSON can expand; account for actual retained bytes and
        // enforce an individual-record ceiling below the smallest file segment.
        let bytes = records
            .len()
            .saturating_add(export.as_ref().map_or(0, |export| export.protobuf.len()));
        if bytes > 1024 * 1024 || records.lines().any(|line| line.len() > 32 * 1024) {
            return Err("OTLP records too large");
        }
        if self.health.pending_bytes().saturating_add(bytes) > MAX_PENDING_BYTES {
            self.health.dropped_batches.fetch_add(1, Ordering::Relaxed);
            return Err("observability queue full");
        }
        if let Some(candidate) = candidate {
            admission.metrics = candidate;
        }
        if admission.order.len() == DEDUP_CAPACITY
            && let Some(oldest) = admission.order.pop_front()
        {
            admission.seen.remove(&oldest);
        }
        admission.order.push_back(key.clone());
        admission.seen.insert(key, digest);
        self.health.pending.fetch_add(1, Ordering::Relaxed);
        self.health
            .pending_bytes
            .fetch_add(bytes, Ordering::Relaxed);
        self.health.accepted_batches.fetch_add(1, Ordering::Relaxed);
        permit.send(PendingBatch {
            batch: PendingData::Otlp {
                records,
                export,
                frontend_performance: local_only,
            },
            bytes,
        });
        Ok(())
    }
}
