//! Persist a sticky requirement before publishing the authenticated route.
use super::*;

pub(super) async fn latch_hello(
    handshake: &MachineHandshake,
) -> Option<crate::machine_protocol::account_admission::Capabilities> {
    let hello = &handshake.hello;
    let reported = if handshake.protocol
        >= crate::machine_protocol::SERIALIZED_ACCOUNT_ADMISSION_PROTOCOL_VERSION
    {
        hello.serialized_accounts.clone()
    } else {
        Vec::new()
    };
    let required = match handshake
        .store
        .latch_serialized_accounts(&hello.machine_id, &reported)
        .await
    {
        Ok(required) => required,
        Err(error) => {
            tracing::error!(%error, machine = %hello.machine_id, "serialized account requirements unavailable");
            return None;
        }
    };
    Some(crate::machine_protocol::account_admission::Capabilities::new(required, reported))
}
