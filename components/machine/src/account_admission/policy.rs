use super::*;
use sha2::{Digest as _, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdmissionPolicy {
    Concurrent,
    Serialized,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PolicyFile {
    schema: u32,
    provider: String,
    account_id: ProviderAccountId,
    serialized: bool,
}

pub(super) fn key(account: &SerializedAccount) -> String {
    let mut hash = Sha256::new();
    hash.update(account.provider.as_bytes());
    hash.update(b"\0");
    hash.update(account.account_id.as_str().as_bytes());
    format!("{:x}", hash.finalize())
}

fn valid(account: &SerializedAccount) -> bool {
    !account.provider.is_empty()
        && account.provider.len() <= 128
        && account
            .provider
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn policy(root: &Path, account: &SerializedAccount) -> Result<AdmissionPolicy> {
    let path = root.join("policy").join(format!("{}.json", key(account)));
    let Some(policy): Option<PolicyFile> = store::read(&path)? else {
        return Ok(AdmissionPolicy::Concurrent);
    };
    ensure!(
        policy.schema == 1
            && policy.provider == account.provider
            && policy.account_id == account.account_id
            && valid(account),
        "invalid account admission policy"
    );
    Ok(if policy.serialized {
        AdmissionPolicy::Serialized
    } else {
        AdmissionPolicy::Concurrent
    })
}

#[cfg(test)]
impl Admissions {
    pub(crate) fn mark_serialized_for_test(&self, provider: &str, account_id: &ProviderAccountId) {
        let account = SerializedAccount::new(provider, account_id);
        let root = self.0.root.join("policy");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(format!("{}.json", key(&account))),
            serde_json::to_vec(&PolicyFile {
                schema: 1,
                provider: account.provider,
                account_id: account.account_id,
                serialized: true,
            })
            .unwrap(),
        )
        .unwrap();
    }
}

pub(super) fn accounts(root: &Path) -> Result<Vec<SerializedAccount>> {
    let path = root.join("policy");
    let Some(entries) = store::entries(&path)? else {
        return Ok(Vec::new());
    };
    let mut accounts = Vec::new();
    for entry in entries {
        let entry = entry?;
        if entry
            .path()
            .extension()
            .and_then(|extension| extension.to_str())
            != Some("json")
        {
            continue;
        }
        let p: PolicyFile =
            store::read(&entry.path())?.context("policy disappeared during read")?;
        let account = SerializedAccount {
            provider: p.provider,
            account_id: p.account_id,
        };
        ensure!(
            p.schema == 1
                && valid(&account)
                && entry.file_name().to_str() == Some(format!("{}.json", key(&account)).as_str()),
            "invalid account admission policy"
        );
        if p.serialized {
            accounts.push(account);
        }
    }
    accounts.sort();
    Ok(accounts)
}
