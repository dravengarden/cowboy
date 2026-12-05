//! Shared error detail used by worker and Machine account-operation replies.
use crate::provider_account::ProviderAccountId;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HolderKind {
    Worker,
    Usage,
    Login,
    Logout,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountBusy {
    pub provider: String,
    pub account_id: ProviderAccountId,
    pub holder_kind: HolderKind,
    pub operation_id: String,
}

impl std::fmt::Display for AccountBusy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("account_busy")
    }
}

impl std::error::Error for AccountBusy {}
