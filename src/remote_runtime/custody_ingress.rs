//! Inactive ordered ingress primitives. The legacy connection never constructs
//! this executor: the coupled cutover must supply a durable effect consumer.
use crate::runtime_wire::custody::{OrderedFrame, StreamScope};
use anyhow::{Result, ensure};
use std::{
    collections::{HashMap, VecDeque},
    future::Future,
};
use tokio::task::JoinSet;

/// All retained allocations are charged until the consumer finishes. One
/// independently progressing consumer per Session; input never waits on it.
pub struct OrderedIngress<T: Send + 'static> {
    lanes: HashMap<String, Lane>,
    running: JoinSet<(String, usize, u64, T)>,
    reserved_bytes: usize,
    reserved_items: usize,
    byte_limit: usize,
    item_limit: usize,
    lane_limit: usize,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Idle,
    Running,
    Awaiting(u64),
}
struct Lane {
    scope: StreamScope,
    queued: VecDeque<(usize, OrderedFrame)>,
    state: State,
    last: u64,
    items: usize,
    bytes: usize,
    byte_limit: usize,
    item_limit: usize,
}
impl<T: Send + 'static> OrderedIngress<T> {
    pub fn new(byte_limit: usize, item_limit: usize, lane_limit: usize) -> Self {
        Self {
            lanes: HashMap::new(),
            running: JoinSet::new(),
            reserved_bytes: 0,
            reserved_items: 0,
            byte_limit,
            item_limit,
            lane_limit,
        }
    }

    /// `after` is the durable F cursor, supplied only by the future admitted
    /// lease's receipt lookup. Never seed a replay position from a peer frame.
    pub fn admit_lane(
        &mut self,
        scope: StreamScope,
        after: u64,
        bytes: usize,
        items: usize,
    ) -> Result<()> {
        ensure!(
            scope.valid() && bytes > 0 && items > 0,
            "invalid lane reservation"
        );
        ensure!(
            self.lanes.len() < self.lane_limit,
            "ordered ingress lane budget exhausted"
        );
        ensure!(
            !self.lanes.contains_key(&scope.session),
            "ordered ingress lane already exists"
        );
        ensure!(
            bytes <= self.byte_limit.saturating_sub(self.reserved_bytes)
                && items <= self.item_limit.saturating_sub(self.reserved_items),
            "ordered ingress reservation budget exhausted"
        );
        self.reserved_bytes += bytes;
        self.reserved_items += items;
        self.lanes.insert(
            scope.session.clone(),
            Lane {
                scope,
                queued: VecDeque::new(),
                state: State::Idle,
                last: after,
                items: 0,
                bytes: 0,
                byte_limit: bytes,
                item_limit: items,
            },
        );
        Ok(())
    }

    /// On refusal the caller retains custody and does not advance a grant.
    /// Charge actual serialized envelope bytes, not the claimed on-wire size.
    pub fn enqueue(&mut self, frame: OrderedFrame) -> Result<()> {
        ensure!(frame.valid(), "invalid ordered frame scope");
        let bytes = serde_json::to_vec(&frame)?.len();
        ensure!(
            bytes <= crate::runtime_wire::MAX_FRAME_BYTES,
            "ordered frame exceeds wire bound"
        );
        let lane = self
            .lanes
            .get_mut(&frame.scope.session)
            .ok_or_else(|| anyhow::anyhow!("unadmitted ordered lane"))?;
        ensure!(
            Some(frame.position) == lane.last.checked_add(1),
            "ordered frame gap or replay"
        );
        ensure!(lane.scope == frame.scope, "ordered lane scope changed");
        ensure!(
            lane.items < lane.item_limit && bytes <= lane.byte_limit.saturating_sub(lane.bytes),
            "ordered ingress per-lane allocation exhausted"
        );
        lane.last = frame.position;
        lane.items += 1;
        lane.bytes += bytes;
        lane.queued.push_back((bytes, frame));
        Ok(())
    }

    /// Start at most one frame per lane. A consumer must return a durable
    /// outcome before the caller advances F/D; this type never emits ACKs.
    pub fn start_ready<F, Fut>(&mut self, consume: F)
    where
        F: Fn(OrderedFrame) -> Fut,
        Fut: Future<Output = T> + Send + 'static,
    {
        for (session, lane) in &mut self.lanes {
            if lane.state != State::Idle {
                continue;
            }
            if let Some((bytes, frame)) = lane.queued.pop_front() {
                lane.state = State::Running;
                let session = session.clone();
                let position = frame.position;
                let future = consume(frame);
                self.running
                    .spawn(async move { (session, bytes, position, future.await) });
            }
        }
    }

    /// Completion releases allocated memory, not custody. A failed result
    /// must fence this lane/lease before starting another frame.
    pub async fn completed(&mut self) -> Result<Option<(String, u64, T)>> {
        let Some(result) = self.running.join_next().await else {
            return Ok(None);
        };
        let (session, bytes, position, result) = result?;
        let lane = self.lanes.get_mut(&session).expect("running lane retained");
        lane.items -= 1;
        lane.bytes -= bytes;
        lane.state = State::Awaiting(position);
        // The consumer proof is external; leave the lane fenced until the
        // caller explicitly resumes it after examining the result.
        Ok(Some((session, position, result)))
    }

    pub fn resume(&mut self, session: &str, position: u64) -> Result<()> {
        let lane = self
            .lanes
            .get_mut(session)
            .ok_or_else(|| anyhow::anyhow!("missing lane"))?;
        ensure!(
            lane.state == State::Awaiting(position),
            "lane not awaiting this completion decision"
        );
        lane.state = State::Idle;
        Ok(())
    }
    pub fn retire_lane(&mut self, session: &str) -> Result<()> {
        let lane = self
            .lanes
            .get(session)
            .ok_or_else(|| anyhow::anyhow!("missing lane"))?;
        ensure!(
            lane.state == State::Idle && lane.items == 0 && lane.queued.is_empty(),
            "ordered lane still owns work"
        );
        self.reserved_bytes -= lane.byte_limit;
        self.reserved_items -= lane.item_limit;
        self.lanes.remove(session);
        Ok(())
    }
}
