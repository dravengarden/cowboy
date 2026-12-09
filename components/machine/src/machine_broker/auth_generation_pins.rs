//! Account-scoped auth generation references from the resident launch registry.
use super::*;

impl Broker {
    pub(super) fn resident_provider_auth_generations(
        &self,
        account: &crate::provider_account::ProviderAccountId,
    ) -> BTreeMap<String, BTreeSet<u64>> {
        let mut resident: BTreeMap<String, BTreeSet<u64>> = BTreeMap::new();
        let mut keep = |launch: &StartSession| {
            if let Some(generation) = launch.provider_auth_generation
                && &launch.provider_account_id == account
            {
                resident.entry(launch.provider.clone()).or_default().extend(
                    std::iter::once(generation).chain(launch.provider_credential_auth_generation),
                );
            }
        };
        for launch in self.sessions.lock().values() {
            keep(launch);
        }
        for worker in self.workers.lock().values() {
            if let Some(launch) = worker.snapshot.launch.as_ref() {
                keep(launch);
            }
        }
        resident
    }
}
