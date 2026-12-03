use std::collections::{HashMap, HashSet};

use crate::runtime_wire::worker_task::{EntityType, Report, Source, TerminalTarget};
use agent_client_protocol::v2::schema;

use super::super::observed_at_ms;
use super::updates::background_entry;

#[derive(Default)]
pub(super) struct Assignments {
    next: u64,
    owners: HashMap<String, Owner>,
}

#[derive(Default)]
struct Owner {
    assignments: HashMap<String, Assignment>,
    snapshot: Option<Report>,
}

struct Assignment {
    generation: u64,
    cancel: bool,
}

impl Assignment {
    fn new(next: &mut u64) -> Self {
        *next += 1;
        Self {
            generation: *next,
            cancel: false,
        }
    }
}

impl Assignments {
    pub(super) fn announce(
        &mut self,
        owner: &str,
        update: &schema::TerminalUpdate,
    ) -> Option<Report> {
        let terminal = update.terminal_id.0.as_ref();
        if terminal.is_empty() || terminal.len() > 256 {
            return None;
        }
        let cancel = if update.exit_status.as_opt_ref().flatten().is_some() {
            false
        } else {
            update
                .capabilities
                .as_opt_ref()?
                .is_some_and(|caps| caps.cancel.is_some())
        };
        let owner = self.owners.entry(owner.into()).or_default();
        if owner.assignments.len() >= 512 && !owner.assignments.contains_key(terminal) {
            return None;
        }
        owner
            .assignments
            .entry(terminal.into())
            .or_insert_with(|| Assignment::new(&mut self.next))
            .cancel = cancel;
        owner.revise(terminal)
    }

    pub(super) fn observe(
        &mut self,
        owner_id: &str,
        background: Option<&[schema::BackgroundWork]>,
    ) -> Option<Report> {
        let owner = self.owners.entry(owner_id.into()).or_default();
        let Some(background) = background else {
            return owner.invalidate();
        };
        let mut tasks: Vec<_> = background
            .iter()
            .filter_map(background_entry)
            .take(256)
            .collect();
        let active: HashSet<_> = tasks
            .iter()
            .filter(|task| task.entity_type == EntityType::Terminal)
            .map(|task| task.task_id.as_str())
            .collect();
        if let Some(previous) = &owner.snapshot {
            for task in &previous.tasks {
                if task.entity_type == EntityType::Terminal
                    && !active.contains(task.task_id.as_str())
                {
                    owner.assignments.remove(&task.task_id);
                }
            }
        }
        for task in &mut tasks {
            if task.entity_type == EntityType::Terminal {
                let assignment = owner
                    .assignments
                    .entry(task.task_id.clone())
                    .or_insert_with(|| Assignment::new(&mut self.next));
                task.assignment_generation = Some(assignment.generation);
                task.can_cancel_terminal = assignment.cancel;
            }
        }
        let report = Report {
            source: Source::NativeAcp,
            owner: owner_id.into(),
            tasks,
            observed_at_ms: observed_at_ms(),
            fresh: true,
        };
        owner.snapshot = Some(report.clone());
        Some(report)
    }

    pub(super) fn reset_connection(&mut self) -> impl Iterator<Item = Report> + '_ {
        self.owners.values_mut().filter_map(|owner| {
            owner.assignments.clear();
            owner.invalidate()
        })
    }

    pub(super) fn take(&mut self, target: &TerminalTarget) -> Option<Report> {
        let owner = self.owners.get_mut(&target.owner)?;
        let report = owner.snapshot.as_ref().filter(|report| report.fresh)?;
        let current = report.tasks.iter().any(|task| {
            task.entity_type == EntityType::Terminal
                && task.can_cancel_terminal
                && task.task_id == target.terminal_id
                && task.assignment_generation == Some(target.assignment_generation)
        });
        let assignment = owner.assignments.get_mut(&target.terminal_id)?;
        if !current || !assignment.cancel || assignment.generation != target.assignment_generation {
            return None;
        }
        assignment.cancel = false;
        owner.revise(&target.terminal_id)
    }
}

impl Owner {
    fn invalidate(&mut self) -> Option<Report> {
        let report = self.snapshot.as_mut().filter(|report| report.fresh)?;
        report.fresh = false;
        Some(report.clone())
    }

    fn revise(&mut self, terminal: &str) -> Option<Report> {
        let report = self.snapshot.as_mut()?;
        let task = report
            .tasks
            .iter_mut()
            .find(|task| task.entity_type == EntityType::Terminal && task.task_id == terminal)?;
        let assignment = self.assignments.get(terminal)?;
        task.assignment_generation = Some(assignment.generation);
        task.can_cancel_terminal = assignment.cancel;
        report.observed_at_ms = observed_at_ms();
        Some(report.clone())
    }
}
