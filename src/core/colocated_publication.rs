use super::{Hub, code_scope::CodeIncarnation};
use crate::execution_environment::{ColocatedBindingV1, ExecutionBinding};

impl Hub {
    /// Publish the committed compare-and-set as one metadata change. The caller
    /// holds the same execution closure fence as permanent deletion.
    pub fn publish_colocated_workspace(&self, binding: &ColocatedBindingV1) -> Result<(), String> {
        let id = &binding.pending.session_id;
        let record = ExecutionBinding::from_record(
            serde_json::to_value(binding).map_err(|error| error.to_string())?,
        );
        {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions.get_mut(id).ok_or("session no longer exists")?;
            if session.meta.closing || session.meta.trashed_at_ms.is_some() {
                return Err("session is closing or trashed".into());
            }
            let current = session.meta.execution_binding.as_ref();
            if current == Some(&record) && session.meta.cwd == binding.workspace.cwd {
                return Ok(());
            }
            if current
                .and_then(ExecutionBinding::colocated_pending)
                .as_ref()
                != Some(&binding.pending)
                || session.meta.cwd != binding.pending.source_path
            {
                return Err("colocated preparation changed".into());
            }
            if session.meta.title == format!("antigravity · {}", session.meta.cwd) {
                session.meta.title = format!("antigravity · {}", binding.workspace.cwd);
            }
            session.meta.cwd.clone_from(&binding.workspace.cwd);
            session.meta.execution_binding = Some(record);
            session.code_incarnation = CodeIncarnation::default();
        }
        self.broadcast_session(id);
        Ok(())
    }
}
