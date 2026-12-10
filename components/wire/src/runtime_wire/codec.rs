//! Runtime IPC framing and strict diagnostic decoding.
use super::{Deserialize, Frame, MAX_FRAME_BYTES, PostEditInspectReply, PostEditInspectRequest};
use std::io;
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _};

#[must_use]
pub fn negotiate(local_min: u16, local_max: u16, peer_min: u16, peer_max: u16) -> Option<u16> {
    let low = local_min.max(peer_min);
    let high = local_max.min(peer_max);
    (low <= high).then_some(high)
}

/// Write one length-prefixed JSON frame.
///
/// # Errors
///
/// Returns an error when serialization, frame-size validation, or writing to
/// the transport fails.
#[derive(Deserialize)]
struct FrameTypePeek {
    #[serde(rename = "type")]
    kind: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StrictPostEditRequestFrame {
    #[serde(rename = "type")]
    _kind: String,
    request: Box<PostEditInspectRequest>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StrictPostEditReplyFrame {
    #[serde(rename = "type")]
    _kind: String,
    reply: Box<PostEditInspectReply>,
}

fn max_encoded_bytes_for_frame(frame: &Frame) -> usize {
    match frame {
        Frame::PostEditInspectRequest { .. } => {
            crate::post_edit_inspect::MAX_POST_EDIT_REQUEST_BYTES
        }
        Frame::PostEditInspectReply { .. } => crate::post_edit_inspect::MAX_POST_EDIT_REPLY_BYTES,
        _ => MAX_FRAME_BYTES,
    }
}

/// Decode one length-prefixed runtime frame payload using strict
/// `deny_unknown_fields` and raw-byte caps for post-edit diagnostic frames.
///
/// # Errors
///
/// Returns `InvalidData` when the payload exceeds its variant cap, contains
/// unknown diagnostic envelope fields, or is invalid JSON.
pub fn decode_runtime_frame(payload: &[u8]) -> io::Result<Frame> {
    if let Ok(peek) = serde_json::from_slice::<FrameTypePeek>(payload) {
        match peek.kind.as_deref() {
            Some("post_edit_inspect_request") => {
                if payload.len() > crate::post_edit_inspect::MAX_POST_EDIT_REQUEST_BYTES {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        format!(
                            "post_edit_inspect_request frame too large: {} bytes",
                            payload.len()
                        ),
                    ));
                }
                let strict: StrictPostEditRequestFrame = serde_json::from_slice(payload)
                    .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
                return Ok(Frame::PostEditInspectRequest {
                    request: strict.request,
                });
            }
            Some("post_edit_inspect_reply") => {
                if payload.len() > crate::post_edit_inspect::MAX_POST_EDIT_REPLY_BYTES {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        format!(
                            "post_edit_inspect_reply frame too large: {} bytes",
                            payload.len()
                        ),
                    ));
                }
                let strict: StrictPostEditReplyFrame = serde_json::from_slice(payload)
                    .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
                return Ok(Frame::PostEditInspectReply {
                    reply: strict.reply,
                });
            }
            _ => {}
        }
    }
    let frame: Frame = serde_json::from_slice(payload)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    if matches!(
        frame,
        Frame::PostEditInspectRequest { .. } | Frame::PostEditInspectReply { .. }
    ) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "post-edit diagnostic frame bypassed strict envelope decoder",
        ));
    }
    if let Frame::Custody { message } = &frame
        && (!message.valid() || payload.len() > MAX_FRAME_BYTES)
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid custody envelope",
        ));
    }
    Ok(frame)
}

pub async fn write_frame<W: AsyncWrite + Unpin>(writer: &mut W, frame: &Frame) -> io::Result<()> {
    let payload = serde_json::to_vec(frame)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let limit = max_encoded_bytes_for_frame(frame);
    if payload.len() > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "runtime frame too large: {} bytes (limit {limit})",
                payload.len()
            ),
        ));
    }
    let len = u32::try_from(payload.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "runtime frame length overflow"))?;
    writer.write_all(&len.to_be_bytes()).await?;
    writer.write_all(&payload).await?;
    writer.flush().await
}

/// Read one length-prefixed JSON frame. EOF before a new header is a clean
/// disconnect; EOF inside a frame is reported as corruption.
///
/// # Errors
///
/// Returns an error when the frame is truncated, oversized, invalid JSON, or
/// the transport read fails.
pub async fn read_frame<R: AsyncRead + Unpin>(reader: &mut R) -> io::Result<Option<Frame>> {
    let mut header = [0_u8; 4];
    match reader.read_exact(&mut header).await {
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error),
    }
    let len = u32::from_be_bytes(header) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("runtime frame too large: {len} bytes"),
        ));
    }
    let mut payload = vec![0; len];
    reader.read_exact(&mut payload).await?;
    decode_runtime_frame(&payload).map(Some)
}

/// Stateful frame decoder for reads that participate in `tokio::select!` or a
/// timeout. `read_exact` is not cancellation-safe: dropping it after it consumed
/// part of a frame loses that progress and makes the next header start inside the
/// JSON payload. This decoder retains every completed partial read in the struct,
/// so cancelling `next()` and polling it again resumes at the exact byte offset.
pub struct FrameReader<R> {
    reader: R,
    header: [u8; 4],
    header_read: usize,
    payload: Vec<u8>,
    payload_read: usize,
}

impl<R> FrameReader<R> {
    #[must_use]
    pub fn new(reader: R) -> Self {
        Self {
            reader,
            header: [0; 4],
            header_read: 0,
            payload: Vec::new(),
            payload_read: 0,
        }
    }
}

impl<R: AsyncRead + Unpin> FrameReader<R> {
    /// Reads the next frame while preserving partial input between calls.
    ///
    /// # Errors
    ///
    /// Returns an error when the stream contains a truncated, oversized, or
    /// invalid frame, or when the transport read fails.
    pub async fn next(&mut self) -> io::Result<Option<Frame>> {
        while self.header_read < self.header.len() {
            let read = self
                .reader
                .read(&mut self.header[self.header_read..])
                .await?;
            if read == 0 {
                if self.header_read == 0 {
                    return Ok(None);
                }
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "runtime frame ended inside header",
                ));
            }
            self.header_read += read;
        }

        if self.payload.is_empty() {
            let len = u32::from_be_bytes(self.header) as usize;
            if len > MAX_FRAME_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("runtime frame too large: {len} bytes"),
                ));
            }
            self.payload.resize(len, 0);
        }
        while self.payload_read < self.payload.len() {
            let read = self
                .reader
                .read(&mut self.payload[self.payload_read..])
                .await?;
            if read == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "runtime frame ended inside payload",
                ));
            }
            self.payload_read += read;
        }

        let payload = std::mem::take(&mut self.payload);
        self.header_read = 0;
        self.payload_read = 0;
        decode_runtime_frame(&payload).map(Some)
    }
}
