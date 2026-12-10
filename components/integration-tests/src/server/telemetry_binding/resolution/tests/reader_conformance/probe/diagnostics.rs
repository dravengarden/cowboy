//! The child has a closed environment, disposable data and no credentials.
//! Keep useful startup errors while omitting sensitive-looking lines and
//! variable fields (paths, URLs, structured values and long opaque strings).
const RECEIPT_BYTES: usize = 8192;

pub(super) fn redact(bytes: &[u8]) -> String {
    let raw = String::from_utf8_lossy(bytes);
    let mut result = String::new();
    for line in raw.lines() {
        let lower = line.to_ascii_lowercase();
        let sensitive = [
            "password",
            "passwd",
            "secret",
            "credential",
            "token",
            "authorization",
            "cookie",
            "bearer",
            "private key",
            "private_key",
            "api_key",
            "api-key",
        ]
        .iter()
        .any(|word| lower.contains(word));
        let sanitized = if sensitive {
            "[redacted sensitive line]".to_owned()
        } else {
            line.split_whitespace()
                .map(|word| {
                    if word.contains('/')
                        || word.contains('=')
                        || word.contains('@')
                        || word.contains('"')
                        || word.contains('\'')
                        || word.len() > 80
                        || word.chars().any(char::is_control)
                    {
                        "[redacted]"
                    } else {
                        word
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        };
        if result.len() + sanitized.len() + 1 > RECEIPT_BYTES {
            result.truncate(result.floor_char_boundary(RECEIPT_BYTES - 32));
            result.push_str("[stderr truncated]\n");
            break;
        }
        result.push_str(&sanitized);
        result.push('\n');
    }
    result
}

#[test]
fn diagnostics_keep_startup_reason_but_not_sensitive_fields() {
    let error = b"Error: Option 1 requires MATRIX_PUBLIC_ORIGIN (or COWBOY_PUBLIC_ORIGIN) with HTTPS origins and a local TLS proxy\npassword: fixture-secret\npath=/tmp/private https://user:pass@host some@email\n";
    let output = redact(error);
    assert!(output.contains("Option 1 requires MATRIX_PUBLIC_ORIGIN"));
    for private in ["fixture-secret", "/tmp/private", "user:pass", "some@email"] {
        assert!(!output.contains(private));
    }
    assert!(redact(&b"some diagnostic\n".repeat(2000)).len() <= RECEIPT_BYTES);
}
