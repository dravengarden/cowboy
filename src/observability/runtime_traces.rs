use super::*;

impl Observability {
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
}
