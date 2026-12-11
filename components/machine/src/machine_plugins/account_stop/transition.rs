//! Prepared binding evidence only. Preparation never removes a stop fence.
#![allow(dead_code)] // Activated only with the complete broker readmission protocol.
use super::{Admission, MachinePluginStore, marker_name};
use crate::provider_account::{PreparedBinding, account_stop_command_id};
use anyhow::{Result, ensure};
use std::fs;

impl MachinePluginStore {
    pub fn readmit_native_session(
        &self,
        binding: &PreparedBinding,
        session: &crate::runtime_wire::StartSession,
    ) -> Result<()> {
        let target = &binding.target;
        ensure!(
            session.session_id == binding.stopped.request.session_id
                && session.agent_no.unwrap_or(1) == binding.stopped.request.agent_no.unwrap_or(1)
                && session.provider_account_id == target.account_id
                && session.provider == target.provider_id
                && session.provider_version == target.provider_version
                && session.provider_generation_digest == target.generation_digest
                && session.provider_auth_generation == Some(target.generation)
                // An account sandbox's persistent home keeps the native
                // conversation across sign-ins (R3-13); other homes do not.
                && (session.agent_session_id.is_none()
                    || crate::provider_account::named_only(&target.provider_id))
                && session.adopt_only,
            "readmission declaration mismatch"
        );
        let (package, _) =
            self.package_for_generation(&target.provider_id, &target.generation_digest)?;
        ensure!(
            session.provider_behavior.as_ref() == Some(&package.manifest.runtime.behavior),
            "readmission behavior mismatch"
        );
        self.readmit_account_binding(binding, &package)
    }
    pub fn prepare_native_binding(&self, binding: &PreparedBinding) -> Result<()> {
        let (package, _) = self.package_for_generation(
            &binding.target.provider_id,
            &binding.target.generation_digest,
        )?;
        self.prepare_account_binding(binding, &package)
    }
    /// Revalidate even identical retries: a historical preparation is not
    /// current admission. Serialize with stop, worker and login mutations.
    pub fn prepare_account_binding(
        &self,
        binding: &PreparedBinding,
        package: &super::super::ProviderPackage,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        self.prepare_account_binding_locked(binding, package)
    }

    fn prepare_account_binding_locked(
        &self,
        binding: &PreparedBinding,
        package: &super::super::ProviderPackage,
    ) -> Result<()> {
        let request = &binding.stopped.request;
        let key = self.current_agent_key(&request.session_id)?;
        ensure!(
            request.agent_no.unwrap_or(1) == key.agent_no(),
            "agent_identity_changed"
        );
        ensure!(
            self.account_id.is_default()
                && crate::managed_calls::valid_id(&binding.operation)
                && !request.account_id.is_default()
                && binding.target.account_id == request.account_id
                && package.manifest.id == binding.target.provider_id
                && package.manifest.authentication.native_accounts(),
            "invalid prepared account binding scope"
        );
        let command = account_stop_command_id(
            &format!("migration:{}", binding.operation),
            &key,
            &request.account_id,
        );
        ensure!(
            request.stop_command_id.as_ref() == Some(&command)
                && self.account_stop_command(&request.session_id, &request.account_id)?
                    == Some(command),
            "prepared binding stop command mismatch"
        );
        let exited = self.account_worker_exit(&key)?;
        ensure!(
            exited.is_some_and(|exit| exit.account == request.account_id
                && exit.tree_exited
                && exit.launch == binding.stopped.launch_id),
            "prepared binding worker exit mismatch"
        );
        let scoped = self.for_account(&request.account_id)?;
        let target = &binding.target;
        ensure!(
            package.manifest.id == target.provider_id
                && scoped.native_profile_receipt(
                    &target.provider_id,
                    target.generation,
                    &target.request_id
                )? == *target,
            "prepared binding native receipt mismatch"
        );
        scoped.ensure_native_release(package, target.generation, &target.generation_digest)?;
        scoped.native_profile_home(package, target.generation)?;
        let root = self.auth_base.join("session-account-preparations");
        let name = marker_name(&serde_json::to_string(&(
            &request.session_id,
            &binding.operation,
        ))?);
        let previous: Option<(u32, PreparedBinding)> =
            self.read_agent_record(&key, "preparations", root.clone(), &name, 16384)?;
        if let Some((schema, previous)) = previous {
            ensure!(
                schema == 1 && previous == *binding,
                "prepared binding conflict"
            );
            let path = self.agent_record_root(&key, "preparations", root);
            fs::File::open(path)?.sync_all()?;
        } else {
            self.write_agent_record(&key, "preparations", root, &name, &(1u32, binding), 16384)?;
        }
        Ok(())
    }

    /// Caller must hold the broker lifecycle gate and verify current Controller
    /// authorization. This local step changes no processes or broker maps.
    pub fn readmit_account_binding(
        &self,
        binding: &PreparedBinding,
        package: &super::super::ProviderPackage,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        let request = &binding.stopped.request;
        let key = self.current_agent_key(&request.session_id)?;
        ensure!(
            request.agent_no.unwrap_or(1) == key.agent_no(),
            "agent_identity_changed"
        );
        let target = &binding.target;
        self.ensure_no_native_purge_active(&target.account_id)?;
        let admitted = Admission {
            operation: binding.operation.clone(),
            launch: binding.stopped.launch_id,
            binding: super::worker_exit::WorkerBinding {
                provider: target.provider_id.clone(),
                version: target.provider_version.clone(),
                digest: target.generation_digest.clone(),
                generation: target.generation,
            },
        };
        ensure!(
            self.account_id.is_default()
                && !target.account_id.is_default()
                && target.account_id == request.account_id
                && package.manifest.id == target.provider_id
                && package.manifest.authentication.native_accounts()
                && crate::managed_calls::valid_id(&binding.operation),
            "invalid readmission scope"
        );
        admitted.binding.validate()?;
        let scoped = self.for_account(&target.account_id)?;
        ensure!(
            scoped.native_profile_receipt(
                &target.provider_id,
                target.generation,
                &target.request_id
            )? == *target,
            "readmission target changed"
        );
        scoped.ensure_native_release(package, target.generation, &target.generation_digest)?;
        scoped.native_profile_home(package, target.generation)?;
        let bytes = self
            .read_account_stop_record(&key)?
            .ok_or_else(|| anyhow::anyhow!("readmission stop missing"))?;
        let (session, account, command) = super::decode_marker(&bytes, &key)?;
        ensure!(
            session == request.session_id
                && account == request.account_id
                && command == request.stop_command_id,
            "readmission stop mismatch"
        );
        if let Some((previous, stopped)) = super::managed_marker(&bytes)? {
            if !stopped {
                ensure!(previous == admitted, "readmission conflict");
                let root = self.agent_record_root(&key, "account-stops", self.account_stop_root());
                fs::File::open(root)?.sync_all()?;
                return Ok(());
            }
            ensure!(
                target.generation > previous.binding.generation,
                "readmission generation already consumed"
            );
        }
        self.prepare_account_binding_locked(binding, package)?;
        let mut worker = self
            .account_worker_exit(&key)?
            .ok_or_else(|| anyhow::anyhow!("worker exit missing"))?;
        let old = worker
            .binding
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("worker binding unknown"))?;
        ensure!(
            old.provider == target.provider_id
                && (old.generation < target.generation
                    || (old == &admitted.binding
                        && worker.readmission.as_ref() == Some(&binding.operation))),
            "readmission must advance the worker binding"
        );
        worker.binding = Some(admitted.binding.clone());
        worker.readmission = Some(binding.operation.clone());
        // Durable binding first, release second. A crash in between remains
        // fenced and can only retry this exact operation and target.
        self.persist_worker_exit(&key, &worker)?;
        self.write_account_stop_record(&key, &(3u32, session, account, command, admitted, false))?;
        Ok(())
    }
}
