//! Read-only capture behind the admitted worker epoch and session binding.
use crate::core::Hub;
use crate::runtime_wire::RuntimeEvent;
use crate::store::cache_events::{Attempt, Binding, Capture, UPDATE, enqueue};
use serde_json::Value;

pub(super) fn is_observation(update: &Value) -> bool {
    update["sessionUpdate"] == UPDATE
}

pub(super) fn observe(hub: &Hub, session: &str, epoch: &str, event: &RuntimeEvent) {
    if !matches!(
        event,
        RuntimeEvent::TurnStarted { .. } | RuntimeEvent::TurnEnded { .. }
    ) && !matches!(event, RuntimeEvent::Update { update, .. } if is_observation(update))
    {
        return;
    }
    let Some(meta) = hub.session_info(session).map(|info| info.meta) else {
        return;
    };
    let generation = meta.provider_generation_digest.clone();
    let Some(binding) = Binding::from_meta(meta) else {
        return;
    };
    let at_ms = crate::logs::now_ms();
    match event {
        RuntimeEvent::TurnStarted { turn_id, .. } => enqueue(Capture::Start {
            binding,
            turn: turn_id.clone(),
            at_ms,
        }),
        RuntimeEvent::TurnEnded { turn_id, usage, .. } => enqueue(Capture::End {
            binding,
            turn: turn_id.clone(),
            at_ms,
            usage: *usage,
        }),
        RuntimeEvent::Update { update, .. } if binding.provider == "claude-code" => {
            if let Ok(attempt) = serde_json::from_value::<Attempt>(update["evidence"].clone())
                && attempt.epoch == epoch
                && attempt.account == binding.account
                && attempt.generation == generation
            {
                enqueue(Capture::Request {
                    binding,
                    attempt: Box::new(attempt),
                });
            }
        }
        _ => {}
    }
}
