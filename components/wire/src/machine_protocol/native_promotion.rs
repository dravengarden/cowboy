//! A correlated, read-only export of an existing admitted native login.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub profile: crate::provider_account::NativeProfileReceipt,
    /// Active signed release with the credential probe. The retained login
    /// may have been completed with an older, auth-compatible release.
    pub provider_version: String,
    pub generation_digest: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bundle {
    pub credential: super::PortableCredentialBundle,
}

impl std::fmt::Debug for Bundle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NativeLoginBundle").finish_non_exhaustive()
    }
}
