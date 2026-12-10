//! Inactive ordered ingress primitives. The legacy connection never constructs
//! this executor: the coupled cutover must supply a durable effect consumer.
use crate::runtime_wire::custody::{OrderedFrame, StreamScope};
use anyhow::{Result, ensure};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    future::Future,
};
use tokio::task::{AbortHandle, Id, JoinError, JoinSet};

const MAX_SCOPES_PER_LANE: usize = 128;

/// Reserved encoded-frame capacity, one independently progressing consumer per
/// Session. A lease owner must also bound decoded payload/response allocations.
pub struct OrderedIngress<T: Send + 'static> {
    lanes: HashMap<String, Lane>,
    running: JoinSet<T>,
    tasks: HashMap<Id, Task>,
    reserved_bytes: usize,
    reserved_items: usize,
    byte_limit: usize,
    item_limit: usize,
    lane_limit: usize,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Idle,
    Running(Id),
    Awaiting(u64),
    Fenced,
    Aborting(Id),
}
struct Task {
    session: String,
    position: u64,
    bytes: usize,
    abort: AbortHandle,
}
struct Lane {
    scopes: HashSet<StreamScope>,
    queued: VecDeque<(usize, OrderedFrame)>,
    state: State,
    last: u64,
    items: usize,
    bytes: usize,
    byte_limit: usize,
    item_limit: usize,
}

/// A task exit is not an effect receipt. A caller must explicitly resume after
/// verifying durable success; a failed or panicked lane remains fenced until
/// abort and re-admission from its durable cursor.
pub enum Completion<T> {
    Completed {
        session: String,
        position: u64,
        result: T,
    },
    Fenced {
        session: String,
        position: u64,
        error: JoinError,
    },
    Aborted {
        session: String,
    },
}

impl<T: Send + 'static> OrderedIngress<T> {
    pub fn new(byte_limit: usize, item_limit: usize, lane_limit: usize) -> Self {
        Self {
            lanes: HashMap::new(),
            running: JoinSet::new(),
            tasks: HashMap::new(),
            reserved_bytes: 0,
            reserved_items: 0,
            byte_limit,
            item_limit,
            lane_limit,
        }
    }

    /// `after` is the durable per-Session F cursor, supplied only by the
    /// admitted lease's receipt lookup. Never seed it from a peer frame.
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
                scopes: HashSet::from([scope]),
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

    /// Admit another already-authenticated epoch/launch on the same Session F
    /// lane, not a parallel writer. Historical and successor frames share F.
    /// This does not authorize the underlying event effects.
    pub fn admit_scope(&mut self, scope: StreamScope) -> Result<()> {
        ensure!(scope.valid(), "invalid ordered scope");
        let lane = self
            .lanes
            .get_mut(&scope.session)
            .ok_or_else(|| anyhow::anyhow!("missing lane"))?;
        ensure!(
            matches!(lane.state, State::Idle | State::Running(_)),
            "ordered lane fenced"
        );
        ensure!(
            lane.scopes.iter().all(|s| s.service == scope.service
                && s.machine == scope.machine
                && s.session == scope.session),
            "ordered lane owner changed"
        );
        ensure!(
            lane.scopes.iter().all(|s| s.agent_no != scope.agent_no
                || s.worker_epoch != scope.worker_epoch
                || s.launch == scope.launch),
            "conflicting ordered epoch launch"
        );
        if !lane.scopes.contains(&scope) {
            ensure!(
                lane.scopes.len() < MAX_SCOPES_PER_LANE,
                "ordered scope budget exhausted"
            );
            lane.scopes.insert(scope);
        }
        Ok(())
    }

    /// On refusal the caller retains custody and does not advance a grant.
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
            matches!(lane.state, State::Idle | State::Running(_)),
            "ordered lane fenced"
        );
        ensure!(
            Some(frame.position) == lane.last.checked_add(1),
            "ordered frame gap or replay"
        );
        ensure!(
            lane.scopes.contains(&frame.scope),
            "ordered lane scope not admitted"
        );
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

    pub fn start_ready<F, Fut>(&mut self, consume: F)
    where
        F: Fn(OrderedFrame) -> Fut + Clone + Send + 'static,
        Fut: Future<Output = T> + Send + 'static,
    {
        for (session, lane) in &mut self.lanes {
            if lane.state != State::Idle {
                continue;
            }
            if let Some((bytes, frame)) = lane.queued.pop_front() {
                let position = frame.position;
                let consume = consume.clone();
                // Invoke the constructor inside the task, so a panic during
                // consumer construction has the same exact task identity.
                let abort = self.running.spawn(async move { consume(frame).await });
                let id = abort.id();
                lane.state = State::Running(id);
                self.tasks.insert(
                    id,
                    Task {
                        session: session.clone(),
                        position,
                        bytes,
                        abort,
                    },
                );
            }
        }
    }

    pub async fn completed(&mut self) -> Result<Option<Completion<T>>> {
        let Some(joined) = self.running.join_next_with_id().await else {
            return Ok(None);
        };
        let id = match &joined {
            Ok((id, _)) => *id,
            Err(error) => error.id(),
        };
        let task = self
            .tasks
            .remove(&id)
            .ok_or_else(|| anyhow::anyhow!("untracked ordered ingress task"))?;
        let lane = self
            .lanes
            .get_mut(&task.session)
            .ok_or_else(|| anyhow::anyhow!("missing running ordered lane"))?;
        ensure!(
            matches!(lane.state, State::Running(current) | State::Aborting(current) if current == id),
            "ordered lane task mismatch"
        );
        lane.items -= 1;
        lane.bytes -= task.bytes;
        if lane.state == State::Aborting(id) {
            self.drop_lane(&task.session);
            return Ok(Some(Completion::Aborted {
                session: task.session,
            }));
        }
        match joined {
            Ok((_, result)) => {
                lane.state = State::Awaiting(task.position);
                Ok(Some(Completion::Completed {
                    session: task.session,
                    position: task.position,
                    result,
                }))
            }
            Err(error) => {
                lane.state = State::Fenced;
                Ok(Some(Completion::Fenced {
                    session: task.session,
                    position: task.position,
                    error,
                }))
            }
        }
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

    /// Abandon only volatile allocation, never F/D or spool custody. Running
    /// work is cancelled and its exact join must be drained by `completed`
    /// before capacity or a new lane can be granted. A successful task that
    /// raced cancellation is also discarded here: reopen from durable F.
    /// Returns true if retired immediately, false if its join is pending.
    pub fn abort_lane(&mut self, session: &str) -> Result<bool> {
        let lane = self
            .lanes
            .get_mut(session)
            .ok_or_else(|| anyhow::anyhow!("missing lane"))?;
        match lane.state {
            State::Running(id) => {
                let task = self
                    .tasks
                    .get(&id)
                    .ok_or_else(|| anyhow::anyhow!("missing ordered task"))?;
                lane.queued.clear();
                lane.items = 1;
                lane.bytes = task.bytes;
                lane.state = State::Aborting(id);
                task.abort.abort();
                Ok(false)
            }
            State::Aborting(_) => Ok(false),
            _ => {
                self.drop_lane(session);
                Ok(true)
            }
        }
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
        self.drop_lane(session);
        Ok(())
    }
    fn drop_lane(&mut self, session: &str) {
        let lane = self.lanes.remove(session).expect("retiring known lane");
        self.reserved_bytes -= lane.byte_limit;
        self.reserved_items -= lane.item_limit;
    }
}

#[cfg(test)]
mod tests;
