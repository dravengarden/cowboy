//! Native stdio <-> Unix-socket MCP facade relay matching `facade-relay.mjs`.

use std::fs::OpenOptions;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const BUFFER_BYTES: usize = 64 * 1024;
const REMINDER_OPEN: &str = "<system-reminder>";
const REMINDER_CLOSE: &str = "</system-reminder>";

struct RelayArgs {
    socket_path: String,
    channel: String,
    canary_trace_file: Option<String>,
    canary_nonce: Option<String>,
}

fn valid_channel(channel: &str) -> bool {
    channel.len() == 36
        && channel
            .bytes()
            .all(|byte| matches!(byte, b'a'..=b'f' | b'0'..=b'9' | b'-'))
}

fn parse_args(args: &[String]) -> Option<RelayArgs> {
    let socket_path = args.first()?.clone();
    let channel = args.get(1)?.clone();
    let mut canary_trace_file = None;
    let mut canary_nonce = None;
    let mut i = 2;
    while i < args.len() {
        let flag = args[i].as_str();
        if flag == "--canary-trace-file"
            && let Some(val) = args.get(i + 1)
            && !val.is_empty()
            && !val.starts_with('-')
        {
            canary_trace_file = Some(val.clone());
            i += 2;
        } else if flag == "--canary-nonce"
            && let Some(val) = args.get(i + 1)
            && !val.is_empty()
            && !val.starts_with('-')
        {
            canary_nonce = Some(val.clone());
            i += 2;
        } else {
            i += 1;
        }
    }
    if socket_path.is_empty() || !valid_channel(&channel) {
        return None;
    }
    Some(RelayArgs {
        socket_path,
        channel,
        canary_trace_file,
        canary_nonce,
    })
}

fn extract_reminder(text: &str) -> Option<&str> {
    let start = text.find(REMINDER_OPEN)?;
    let rest = &text[start + REMINDER_OPEN.len()..];
    let end = rest.find(REMINDER_CLOSE)?;
    Some(&text[start..start + REMINDER_OPEN.len() + end + REMINDER_CLOSE.len()])
}

fn sha256_hex(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    let mut hex = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn verify_stdout_note(
    parsed: Option<&Value>,
    out_line: &str,
    canary_meta: &Value,
    canary_nonce: Option<&str>,
) -> (bool, Option<String>, bool) {
    let matched_note = parsed
        .and_then(|v| v.get("result"))
        .and_then(|r| r.get("content"))
        .and_then(Value::as_array)
        .and_then(|blocks| {
            blocks.iter().find_map(|block| {
                if block.get("type").and_then(Value::as_str) != Some("text") {
                    return None;
                }
                let text = block.get("text").and_then(Value::as_str)?;
                extract_reminder(text)
            })
        });
    let stdout_note_sha256 = matched_note.map(sha256_hex);
    let expected = canary_meta
        .get("expectedNoteDigest")
        .and_then(Value::as_str);
    let nonce_in_stdout = matches!(
        (canary_nonce, matched_note),
        (Some(nonce), Some(note)) if note.contains(nonce) && out_line.contains(nonce)
    );
    let stdout_note_matched = matches!(
        (matched_note, stdout_note_sha256.as_deref(), expected),
        (Some(_), Some(actual), Some(exp))
            if actual == exp && out_line.contains(REMINDER_OPEN) && nonce_in_stdout
    );
    (stdout_note_matched, stdout_note_sha256, nonce_in_stdout)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn append_canary_receipt(
    trace_file: &str,
    canary_meta: &Value,
    proof: (bool, Option<String>, bool),
    written: bool,
) {
    let (stdout_note_matched, stdout_note_sha256, nonce_in_stdout) = proof;
    let entry = json!({
        "inspectId": canary_meta.get("inspectId").cloned().unwrap_or(Value::Null),
        "noteAttached": canary_meta.get("noteAttached").and_then(Value::as_bool).unwrap_or(false),
        "stdoutNoteMatched": stdout_note_matched,
        "stdoutNoteSha256": stdout_note_sha256,
        "nonceInStdout": nonce_in_stdout,
        "written": written,
        "ts": now_millis(),
    });
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(trace_file)
    {
        let _ = writeln!(file, "{entry}");
    }
}

fn copy_socket_raw(mut reader: UnixStream) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    let mut buf = [0u8; BUFFER_BYTES];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                stdout.write_all(&buf[..n])?;
                stdout.flush()?;
            }
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
    Ok(())
}

fn copy_socket_canary(
    reader: UnixStream,
    trace_file: &str,
    canary_nonce: Option<&str>,
) -> io::Result<()> {
    let mut lines = BufReader::new(reader);
    let mut stdout = io::stdout().lock();
    let mut line = String::new();
    loop {
        line.clear();
        let n = lines.read_line(&mut line)?;
        if n == 0 {
            break;
        }
        let trimmed_nl = line.trim_end_matches(['\r', '\n']);
        if trimmed_nl.trim().is_empty() {
            continue;
        }
        let mut parsed = serde_json::from_str::<Value>(trimmed_nl).ok();
        let mut canary_meta = None;
        let out_line = if let Some(Value::Object(ref mut obj)) = parsed {
            if let Some(meta) = obj.remove("_cowboyCanary") {
                canary_meta = Some(meta);
                serde_json::to_string(&parsed).unwrap_or_else(|_| trimmed_nl.to_owned())
            } else {
                trimmed_nl.to_owned()
            }
        } else {
            trimmed_nl.to_owned()
        };
        let proof = canary_meta
            .as_ref()
            .map(|meta| verify_stdout_note(parsed.as_ref(), &out_line, meta, canary_nonce));
        let write_result = stdout
            .write_all(out_line.as_bytes())
            .and_then(|()| stdout.write_all(b"\n"))
            .and_then(|()| stdout.flush());
        if let (Some(meta), Some(proof_data)) = (canary_meta.as_ref(), proof) {
            append_canary_receipt(trace_file, meta, proof_data, write_result.is_ok());
        }
        write_result?;
    }
    Ok(())
}

pub fn run(raw_args: &[String]) -> i32 {
    let Some(args) = parse_args(raw_args) else {
        eprintln!("cowboy facade relay: invalid arguments");
        return 2;
    };
    let mut stream = match UnixStream::connect(&args.socket_path) {
        Ok(stream) => stream,
        Err(error) => {
            eprintln!("cowboy facade relay: {error}");
            return 1;
        }
    };
    let handshake = format!("{}\n", json!({ "cowboy_channel": args.channel }));
    if let Err(error) = stream
        .write_all(handshake.as_bytes())
        .and_then(|()| stream.flush())
    {
        eprintln!("cowboy facade relay: {error}");
        return 1;
    }
    let mut writer = match stream.try_clone() {
        Ok(clone) => clone,
        Err(error) => {
            eprintln!("cowboy facade relay: {error}");
            return 1;
        }
    };
    thread::spawn(move || {
        let mut stdin = io::stdin().lock();
        let mut buf = [0u8; BUFFER_BYTES];
        loop {
            match stdin.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if writer.write_all(&buf[..n]).is_err() {
                        break;
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        let _ = writer.flush();
        let _ = writer.shutdown(Shutdown::Write);
    });

    let result = match args.canary_trace_file.as_deref() {
        Some(trace_file) => copy_socket_canary(stream, trace_file, args.canary_nonce.as_deref()),
        None => copy_socket_raw(stream),
    };
    match result {
        Ok(()) => 0,
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => 0,
        Err(error) => {
            eprintln!("cowboy facade relay: {error}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channel_validation_matches_facade_relay_mjs() {
        assert!(valid_channel("12345678-1234-4abc-8def-0123456789ab"));
        assert!(!valid_channel("12345678-1234-4ABC-8def-0123456789ab"));
        assert!(!valid_channel("short"));
        assert!(!valid_channel("12345678-1234-4abc-8def-0123456789abX"));
    }

    #[test]
    fn canary_note_verification_requires_independent_nonce_and_digest() {
        let note = "<system-reminder>nonce-xyz-123\nhello</system-reminder>";
        let digest = sha256_hex(note);
        let parsed = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "result": { "content": [{ "type": "text", "text": format!("ok\n{note}") }] }
        });
        let out_line = serde_json::to_string(&parsed).unwrap();
        let meta = json!({ "inspectId": "i1", "noteAttached": true, "expectedNoteDigest": digest });

        let (matched, actual_sha, nonce_ok) =
            verify_stdout_note(Some(&parsed), &out_line, &meta, Some("nonce-xyz-123"));
        assert!(matched);
        assert!(nonce_ok);
        assert_eq!(actual_sha.as_deref(), Some(digest.as_str()));

        // Missing or wrong CLI nonce fails closed even when digest matches.
        let (matched_no_nonce, _, nonce_missing) =
            verify_stdout_note(Some(&parsed), &out_line, &meta, None);
        assert!(!matched_no_nonce);
        assert!(!nonce_missing);

        let (matched_wrong_nonce, _, nonce_wrong) =
            verify_stdout_note(Some(&parsed), &out_line, &meta, Some("other-nonce"));
        assert!(!matched_wrong_nonce);
        assert!(!nonce_wrong);
    }
}
