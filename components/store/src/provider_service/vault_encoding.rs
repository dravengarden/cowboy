//! Classify the original decoding failure before any caller maps it to a
//! quarantined lineage. No credential bytes, labels or paths are recorded.
use super::decode_fixed;
use anyhow::{Context as _, Result};
use base64::Engine as _;
use signal_codes::{SignalCode, record_failure};

fn cause(error: &base64::DecodeError) -> &'static str {
    match error {
        base64::DecodeError::InvalidByte(..) => "base64_invalid_byte",
        base64::DecodeError::InvalidLength(..) => "base64_invalid_length",
        base64::DecodeError::InvalidLastSymbol(..) => "base64_invalid_last_symbol",
        base64::DecodeError::InvalidPadding => "base64_invalid_padding",
    }
}

pub(super) fn nonce(value: &str) -> Result<[u8; 24]> {
    decode_fixed::<24>(value, "vault nonce").inspect_err(|error| {
        record_failure(
            SignalCode::CowboyProviderVaultFailed,
            "decode_nonce",
            error
                .downcast_ref::<base64::DecodeError>()
                .map_or("invalid_length", cause),
        );
    })
}
pub(super) fn ciphertext(value: &str, context: &'static str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(value)
        .inspect_err(|error| {
            record_failure(
                SignalCode::CowboyProviderVaultFailed,
                "decode_ciphertext",
                cause(error),
            );
        })
        .context(context)
}
