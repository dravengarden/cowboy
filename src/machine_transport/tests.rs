use super::*;
use std::sync::{Arc, Mutex};
use tokio_tungstenite::tungstenite::Message as Ws;

async fn capture(features: impl Into<Features>, messages: Vec<Ws>) -> Vec<Ws> {
    let (tx, rx) = mpsc::unbounded_channel();
    for message in messages {
        tx.send(message).unwrap();
    }
    drop(tx);
    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold((), move |(), frame| {
        captured.lock().unwrap().push(frame);
        async { Ok::<_, std::io::Error>(()) }
    });
    write(Box::pin(sink), rx, features, None).await.unwrap();
    Arc::try_unwrap(output).unwrap().into_inner().unwrap()
}

#[tokio::test]
async fn compressed_transcript_unblocks_following_tool_reply_with_identical_application_bytes() {
    // Native JSONL copied by a hook is base64 inside the Machine envelope.
    // Unique records prevent a constant-byte-only compression benchmark.
    use base64::Engine;
    let transcript: String = (0..12000).map(|i| format!("{{\"id\":{i},\"role\":\"assistant\",\"text\":\"Read the target file; 中文; preserve bytes\\n\"}}\n")).collect();
    let bulk = serde_json::json!({"dataBase64": base64::engine::general_purpose::STANDARD.encode(transcript)}).to_string();
    let messages = vec![Ws::Text(bulk.clone().into()), Ws::Text("tool reply".into())];
    let plain = capture(true, messages.clone()).await;
    let compressed = capture((true, true), messages).await;
    let wire_bytes = |frames: &[Ws]| frames.iter().map(|frame| frame.len()).sum::<usize>();
    assert!(wire_bytes(&compressed) * 10 < wire_bytes(&plain));
    let mut decoder = Decoder::default();
    let mut decoded = Vec::new();
    for frame in compressed {
        match frame {
            Ws::Binary(bytes) => {
                if let Some(text) = decoder.chunk((true, true), &bytes).await.unwrap() {
                    decoded.push(text);
                }
            }
            Ws::Text(text) => {
                decoder.text(&text).unwrap();
                decoded.push(text.to_string());
            }
            _ => panic!("unexpected frame"),
        }
    }
    assert_eq!(decoded, [bulk, "tool reply".to_owned()]);
    assert!(
        plain
            .iter()
            .any(|frame| matches!(frame, Ws::Binary(bytes) if bytes[0] & 0x80 == 0))
    );
}

#[tokio::test]
async fn compression_refuses_unnegotiated_corrupt_truncated_trailing_and_inflated_frames() {
    let packed = compress(&vec![b'x'; CHUNK_BYTES * 2]).unwrap();
    let frame = |bytes: &[u8]| {
        [
            ((bytes.len() as u32) | COMPRESSED).to_be_bytes().as_slice(),
            &0_u32.to_be_bytes(),
            bytes,
        ]
        .concat()
    };
    assert!(
        Decoder::default()
            .chunk(true, &frame(&packed))
            .await
            .is_err()
    );
    assert!(
        Decoder::default()
            .chunk((false, true), &frame(&packed))
            .await
            .is_err()
    );
    assert!(
        Decoder::default()
            .chunk((true, true), &frame(b"invalid"))
            .await
            .is_err()
    );
    for cut in 1..=6 {
        assert!(
            Decoder::default()
                .chunk((true, true), &frame(&packed[..packed.len() - cut]))
                .await
                .is_err()
        );
    }
    let mut corrupt = packed.clone();
    *corrupt.last_mut().unwrap() ^= 1;
    assert!(
        Decoder::default()
            .chunk((true, true), &frame(&corrupt))
            .await
            .is_err()
    );
    let mut trailing = packed.clone();
    trailing.push(0);
    assert!(
        Decoder::default()
            .chunk((true, true), &frame(&trailing))
            .await
            .is_err()
    );
    let oversized = compress(&vec![b'x'; MAX_BYTES + 1]).unwrap();
    assert!(decompress(&oversized).is_err());
    let mut changed = Decoder::default();
    let half = packed.len() / 2;
    let mut first = frame(&packed);
    first.truncate(8 + half);
    assert!(changed.chunk((true, true), &first).await.unwrap().is_none());
    let mut next = frame(&packed[half..]);
    next[..4].copy_from_slice(&(packed.len() as u32).to_be_bytes());
    next[4..8].copy_from_slice(&(half as u32).to_be_bytes());
    assert!(changed.chunk((true, true), &next).await.is_err());
}

#[tokio::test]
async fn small_frame_replay_yields_to_the_heartbeat_producer() {
    let (tx, rx) = mpsc::unbounded_channel();
    for index in 0..32 {
        tx.send(Ws::Text(format!("application-{index}").into()))
            .unwrap();
    }
    let (first_write, written) = tokio::sync::oneshot::channel();
    let producer = tokio::spawn(async move {
        written.await.unwrap();
        tx.send(Ws::Text("{\"type\":\"heartbeat\",\"sent_at_ms\":1}".into()))
            .unwrap();
    });
    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold(Some(first_write), move |signal, message: Ws| {
        let captured = Arc::clone(&captured);
        async move {
            captured.lock().unwrap().push(message);
            if let Some(signal) = signal {
                signal.send(()).unwrap();
            }
            Ok::<_, std::io::Error>(None)
        }
    });
    write(Box::pin(sink), rx, true, None).await.unwrap();
    producer.await.unwrap();
    let output = output.lock().unwrap();
    assert!(output[1].urgent(), "writer starved the heartbeat producer");
    assert_eq!(output.len(), 33);
}

#[tokio::test]
async fn heartbeats_overtake_a_backlog_of_small_application_frames() {
    let (tx, rx) = mpsc::unbounded_channel();
    for index in 0..32 {
        tx.send(Ws::Text(format!("application-{index}").into()))
            .unwrap();
    }
    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold(Some(tx), move |sender, message: Ws| {
        let captured = Arc::clone(&captured);
        async move {
            captured.lock().unwrap().push(message);
            if let Some(sender) = sender {
                sender
                    .send(Ws::Text("{\"type\":\"heartbeat\",\"sent_at_ms\":1}".into()))
                    .unwrap();
            }
            Ok::<_, std::io::Error>(None)
        }
    });
    write(Box::pin(sink), rx, true, None).await.unwrap();
    let output = output.lock().unwrap();
    assert!(output[1].urgent(), "heartbeat waited behind the replay");
    let application: Vec<_> = output
        .iter()
        .filter(|message| !message.urgent())
        .map(|message| message.text().unwrap().to_owned())
        .collect();
    assert_eq!(
        application,
        (0..32)
            .map(|index| format!("application-{index}"))
            .collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn real_websocket_backpressure_preserves_heartbeat_during_bulk_transfer() {
    for features in [Features::from(true), Features::from((true, true))] {
        websocket_backpressure(features).await;
    }
}

async fn websocket_backpressure(features: Features) {
    use futures::StreamExt;
    use tokio_tungstenite::{WebSocketStream, tungstenite::protocol::Role};

    // A tiny duplex capacity gives actual WebSocket writes sustained
    // backpressure without relying on TCP buffer sizes or a real network.
    let (client, server) = tokio::io::duplex(1024);
    let client = WebSocketStream::from_raw_socket(client, Role::Client, None).await;
    let mut server = WebSocketStream::from_raw_socket(server, Role::Server, None).await;
    let (tx, rx) = mpsc::unbounded_channel();
    let bulk: String = (0_u64..10000)
        .map(|i| format!("{:016x}abcdef", i.wrapping_mul(6364136223846793005)))
        .collect();
    tx.send(Ws::Text(bulk.clone().into())).unwrap();
    let writer = tokio::spawn(write(client, rx, features, None));
    let first = server.next().await.unwrap().unwrap();
    let Ws::Binary(first) = first else {
        panic!("chunk")
    };
    let mut decoder = Decoder::default();
    assert!(decoder.chunk(features, &first).await.unwrap().is_none());
    tx.send(Ws::Text("{\"type\":\"heartbeat\",\"sent_at_ms\":1}".into()))
        .unwrap();
    drop(tx);
    let mut saw_heartbeat = false;
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match server.next().await.unwrap().unwrap() {
                Ws::Text(text) => {
                    decoder.text(&text).unwrap();
                    assert!(heartbeat(&text));
                    saw_heartbeat = true;
                }
                Ws::Binary(bytes) => {
                    if let Some(text) = decoder.chunk(features, &bytes).await.unwrap() {
                        assert!(saw_heartbeat);
                        assert_eq!(text, bulk);
                        break;
                    }
                }
                _ => panic!("unexpected frame"),
            }
        }
    })
    .await
    .unwrap();
    writer.await.unwrap().unwrap();
}

#[tokio::test]
async fn slow_bulk_transfer_passes_heartbeats_without_reordering_application_data() {
    let (tx, rx) = mpsc::unbounded_channel();
    let observed = Arc::new(Mutex::new(Vec::new()));
    let output = Arc::clone(&observed);
    let heartbeat_tx = tx.clone();
    let sink = futures::sink::unfold(false, move |sent_first, message: Ws| {
        let output = Arc::clone(&output);
        let tx = heartbeat_tx.clone();
        async move {
            if !sent_first {
                // A heartbeat arrives while the first chunk is backpressured.
                tx.send(Ws::Text("{\"type\":\"heartbeat\",\"sent_at_ms\":1}".into()))
                    .unwrap();
                tx.send(Ws::Text(
                    "{\"type\":\"runtime\",\"frame\":{\"type\":\"heartbeat\"}}".into(),
                ))
                .unwrap();
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
            output.lock().unwrap().push(message);
            Ok::<_, std::io::Error>(true)
        }
    });
    let text = format!("{{\"data\":\"{}中文\"}}", "x".repeat(CHUNK_BYTES * 3));
    tx.send(Ws::Text(text.clone().into())).unwrap();
    tx.send(Ws::Text("second".into())).unwrap();
    let writer = tokio::spawn(write(Box::pin(sink), rx, true, None));
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if observed.lock().unwrap().last() == Some(&Ws::Text("second".into())) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap();
    writer.abort();
    let observed = observed.lock().unwrap().clone();
    assert!(matches!(&observed[0], Ws::Binary(_)));
    assert!(observed[1].urgent());
    assert!(observed[2].urgent());
    let mut decoder = Decoder::default();
    let mut decoded = Vec::new();
    for message in observed.iter() {
        match message {
            Ws::Binary(bytes) => {
                if let Some(text) = decoder.chunk(true, bytes).await.unwrap() {
                    decoded.push(text);
                }
            }
            Ws::Text(text) => {
                decoder.text(text).unwrap();
                if !heartbeat(text) {
                    decoded.push(text.to_string());
                }
            }
            _ => panic!("unexpected message"),
        }
    }
    assert_eq!(decoded, [text, "second".to_owned()]);
}

#[tokio::test]
async fn old_peers_receive_original_text_frames() {
    let (tx, rx) = mpsc::unbounded_channel();
    let text = "x".repeat(CHUNK_BYTES * 2);
    tx.send(Ws::Text(text.clone().into())).unwrap();
    drop(tx);
    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold((), move |(), frame| {
        captured.lock().unwrap().push(frame);
        async { Ok::<_, std::io::Error>(()) }
    });
    write(Box::pin(sink), rx, false, None).await.unwrap();
    assert_eq!(*output.lock().unwrap(), [Ws::Text(text.into())]);
}

#[tokio::test]
async fn corrupt_unnegotiated_oversized_and_interleaved_chunks_fail_closed() {
    let chunk = |total: u32, offset: u32, data: &[u8]| {
        [
            total.to_be_bytes().as_slice(),
            offset.to_be_bytes().as_slice(),
            data,
        ]
        .concat()
    };
    let first = chunk((CHUNK_BYTES + 1) as u32, 0, b"x");
    assert!(Decoder::default().chunk(false, &first).await.is_err());
    assert!(Decoder::default().chunk(true, &[0; 8]).await.is_err());
    assert!(
        Decoder::default()
            .chunk(true, &chunk(u32::MAX, 0, b"x"))
            .await
            .is_err()
    );
    assert!(
        Decoder::default()
            .chunk(true, &chunk((CHUNK_BYTES + 1) as u32, 1, b"x"))
            .await
            .is_err()
    );
    let mut decoder = Decoder::default();
    assert!(decoder.chunk(true, &first).await.unwrap().is_none());
    assert!(decoder.text("application data").is_err());
    assert!(decoder.chunk(true, &first).await.is_err());
    assert!(
        decoder
            .chunk(true, &chunk((CHUNK_BYTES + 2) as u32, 1, b"x"))
            .await
            .is_err()
    );
}

fn incompressible(bytes: usize) -> String {
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    (0..bytes / 16)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            format!("{state:016x}")
        })
        .collect()
}

const REPLY: &str = "{\"type\":\"runtime\",\"frame\":{\"type\":\"execution_reply\",\"reply\":{}}}";
const EVENT: &str =
    "{\"type\":\"runtime\",\"frame\":{\"type\":\"worker_event\",\"runtime_seq\":2}}";

#[tokio::test]
async fn small_frame_drain_does_not_hide_execution_replies_behind_bulk() {
    for (paced, stream) in [(false, false), (false, true), (true, false), (true, true)] {
        let features = (true, false, paced, stream);
        let (tx, rx) = mpsc::unbounded_channel();
        let bulk = "x".repeat(CHUNK_BYTES * 3);
        for text in [EVENT, &bulk, REPLY] {
            tx.send(Ws::Text(text.to_owned().into())).unwrap();
        }
        drop(tx);
        let output = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&output);
        let sink = futures::sink::unfold((), move |(), frame: Ws| {
            captured.lock().unwrap().push(frame);
            async { Ok::<_, std::io::Error>(()) }
        });
        write(
            Box::pin(sink),
            rx,
            features,
            Some(Arc::new(Credit::default())),
        )
        .await
        .unwrap();
        let frames = std::mem::take(&mut *output.lock().unwrap());
        if stream {
            assert!(
                frames.iter().all(|frame| matches!(frame, Ws::Binary(_))),
                "priority replies must use the negotiated compression stream"
            );
        }
        let mut decoder = Decoder::new(features);
        let mut decoded = Vec::new();
        for frame in frames {
            match frame {
                Ws::Binary(bytes) => {
                    if let Some(text) = decoder.chunk(features, &bytes).await.unwrap() {
                        decoded.push(text);
                    }
                }
                Ws::Text(text) => {
                    decoder.text(&text).unwrap();
                    decoded.push(text.to_string());
                }
                _ => panic!("unexpected frame"),
            }
        }
        let expected = if paced {
            [REPLY.to_owned(), EVENT.to_owned(), bulk]
        } else {
            [EVENT.to_owned(), bulk, REPLY.to_owned()]
        };
        assert_eq!(
            decoded, expected,
            "RPC priority must survive the small-frame drain; ordered events and legacy peers retain FIFO"
        );
    }
}

#[tokio::test]
async fn paced_bulk_waits_for_credit_while_execution_replies_overtake() {
    let (tx, rx) = mpsc::unbounded_channel();
    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold((), move |(), frame: Ws| {
        captured.lock().unwrap().push(frame);
        async { Ok::<_, std::io::Error>(()) }
    });
    let credit = Arc::new(Credit::default());
    let bulk = incompressible(1024 * 1024);
    tx.send(Ws::Text(bulk.clone().into())).unwrap();
    tx.send(Ws::Text(EVENT.into())).unwrap();
    let writer = tokio::spawn(write(
        Box::pin(sink),
        rx,
        (true, true, true),
        Some(Arc::clone(&credit)),
    ));
    let chunk_bytes = |frames: &[Ws]| {
        frames
            .iter()
            .filter_map(|frame| match frame {
                Ws::Binary(bytes) => Some(bytes.len() as u64 - 8),
                _ => None,
            })
            .sum::<u64>()
    };
    let settle = || tokio::time::sleep(Duration::from_millis(50));
    // Compression runs off the executor first; then, without credit, only
    // one window of chunks leaves the writer.
    tokio::time::timeout(Duration::from_secs(10), async {
        while chunk_bytes(&output.lock().unwrap()) < CREDIT_WINDOW {
            settle().await;
        }
    })
    .await
    .unwrap();
    settle().await;
    let sent = chunk_bytes(&output.lock().unwrap());
    assert!(
        sent >= CREDIT_WINDOW && sent < CREDIT_WINDOW + CHUNK_BYTES as u64,
        "{sent}"
    );
    // An execution reply is not held behind the waiting bulk; a worker event
    // (ordered by runtime sequence) is.
    tx.send(Ws::Text(REPLY.into())).unwrap();
    settle().await;
    {
        let frames = output.lock().unwrap();
        assert_eq!(
            frames.last().and_then(|frame| frame.to_text().ok()),
            Some(REPLY)
        );
        assert!(
            !frames
                .iter()
                .any(|frame| frame.to_text().ok() == Some(EVENT))
        );
    }
    // Credits release the rest; the event follows the complete bulk frame.
    let mut acknowledged;
    loop {
        acknowledged = chunk_bytes(&output.lock().unwrap());
        assert!(credit.observe(format!("cowboy-credit-v1:{acknowledged}").as_bytes()));
        settle().await;
        if output
            .lock()
            .unwrap()
            .last()
            .and_then(|frame| frame.to_text().ok())
            == Some(EVENT)
        {
            break;
        }
        assert!(chunk_bytes(&output.lock().unwrap()) > acknowledged);
    }
    drop(tx);
    writer.await.unwrap().unwrap();
    let frames = Arc::try_unwrap(output).unwrap().into_inner().unwrap();
    let mut decoder = Decoder::new((true, true, true));
    let mut decoded = Vec::new();
    for frame in frames {
        match frame {
            Ws::Binary(bytes) => {
                if let Some(text) = decoder.chunk((true, true), &bytes).await.unwrap() {
                    decoded.push(text);
                }
                let Some(Ws::Pong(payload)) = decoder.credit::<Ws>() else {
                    panic!("paced decoder returns credit")
                };
                assert!(Credit::default().observe(&payload));
            }
            Ws::Text(text) => {
                decoder.text(&text).unwrap();
                decoded.push(text.to_string());
            }
            _ => panic!("unexpected frame"),
        }
    }
    assert!(acknowledged > 0);
    assert_eq!(decoded, [REPLY.to_owned(), bulk, EVENT.to_owned()]);
}

#[tokio::test]
async fn only_negotiated_pacing_interleaves_or_returns_credit() {
    let bulk = incompressible(64 * 1024);
    let frames = capture((true, false), vec![Ws::Text(bulk.into())]).await;
    let Ws::Binary(first) = &frames[0] else {
        panic!("chunk")
    };
    let mut unpaced = Decoder::default();
    assert!(unpaced.chunk(true, first).await.unwrap().is_none());
    assert!(unpaced.credit::<Ws>().is_none());
    assert!(unpaced.text(REPLY).is_err());
    assert!(
        unpaced
            .text("{\"type\":\"heartbeat\",\"sent_at_ms\":1}")
            .is_ok()
    );
    let mut paced = Decoder::new((true, false, true));
    assert!(paced.chunk(true, first).await.unwrap().is_none());
    assert_eq!(
        paced.credit::<Ws>(),
        Some(Ws::Pong(
            format!("cowboy-credit-v1:{}", first.len() - 8)
                .into_bytes()
                .into()
        ))
    );
    assert!(paced.text(REPLY).is_ok());
    assert!(paced.text(EVENT).is_err());
    // Pacing requires chunking.
    assert!(!Features::from((false, true, true)).paced);
    let credit = Credit::default();
    assert!(!credit.observe(b"ordinary pong"));
    assert!(!credit.observe(b"cowboy-credit-v1:-1"));
    assert!(credit.observe(b"cowboy-credit-v1:7"));
    assert!(credit.observe(b"cowboy-credit-v1:3"));
    assert_eq!(credit.acknowledged(), 7);
}

#[tokio::test(start_paused = true)]
async fn paced_bulk_without_credit_progress_fails_the_connection() {
    let (tx, rx) = mpsc::unbounded_channel();
    let sink = futures::sink::unfold((), |(), _frame: Ws| async { Ok::<_, std::io::Error>(()) });
    tx.send(Ws::Text(incompressible(512 * 1024).into()))
        .unwrap();
    let error = write(
        Box::pin(sink),
        rx,
        (true, false, true),
        Some(Arc::new(Credit::default())),
    )
    .await
    .unwrap_err();
    assert!(error.to_string().contains("credit stalled"));
    drop(tx);
}

#[tokio::test]
async fn paced_websocket_credits_flow_back_over_the_same_connection() {
    use futures::StreamExt;
    use tokio_tungstenite::{WebSocketStream, tungstenite::protocol::Role};

    let (client, server) = tokio::io::duplex(64 * 1024);
    let client = WebSocketStream::from_raw_socket(client, Role::Client, None).await;
    let server = WebSocketStream::from_raw_socket(server, Role::Server, None).await;
    let (client_sink, mut client_stream) = client.split();
    let (mut server_sink, mut server_stream) = server.split();
    let credit = Arc::new(Credit::default());
    let (tx, rx) = mpsc::unbounded_channel();
    let bulk = incompressible(2 * 1024 * 1024);
    tx.send(Ws::Text(bulk.clone().into())).unwrap();
    tx.send(Ws::Text(REPLY.into())).unwrap();
    drop(tx);
    let writer = tokio::spawn(write(
        client_sink,
        rx,
        (true, true, true),
        Some(Arc::clone(&credit)),
    ));
    // The writer's own read side records the receiver's credits.
    let observed = Arc::clone(&credit);
    let reader = tokio::spawn(async move {
        while let Some(Ok(message)) = client_stream.next().await {
            if let Ws::Pong(payload) = message {
                assert!(observed.observe(&payload));
            }
        }
    });
    let mut decoder = Decoder::new((true, true, true));
    let mut decoded = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), async {
        while decoded.len() < 2 {
            match server_stream.next().await.unwrap().unwrap() {
                Ws::Binary(bytes) => {
                    if let Some(text) = decoder.chunk((true, true), &bytes).await.unwrap() {
                        decoded.push(text);
                    }
                    server_sink.send(decoder.credit().unwrap()).await.unwrap();
                }
                Ws::Text(text) => {
                    decoder.text(&text).unwrap();
                    decoded.push(text.to_string());
                }
                _ => panic!("unexpected frame"),
            }
        }
    })
    .await
    .unwrap();
    writer.await.unwrap().unwrap();
    // Queued before any chunk, the reply overtakes the whole transfer.
    assert_eq!(decoded, [REPLY.to_owned(), bulk]);
    drop(server_sink);
    reader.abort();
}

/// Bytes written on one side reach the other after a delay, at most `rate`
/// bytes/s, with an unbounded queue in between: the overlay proxy's buffers.
async fn link<R, W>(mut from: R, mut to: W, rate: u64, delay: Duration)
where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
    W: tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (tx, mut rx) = mpsc::unbounded_channel::<(tokio::time::Instant, Vec<u8>)>();
    tokio::spawn(async move {
        let mut buffer = vec![0; 4096];
        while let Ok(read) = from.read(&mut buffer).await {
            if read == 0
                || tx
                    .send((tokio::time::Instant::now(), buffer[..read].to_vec()))
                    .is_err()
            {
                break;
            }
        }
    });
    let mut free_at = tokio::time::Instant::now();
    while let Some((sent, bytes)) = rx.recv().await {
        free_at = free_at.max(sent) + Duration::from_secs_f64(bytes.len() as f64 / rate as f64);
        tokio::time::sleep_until(free_at.max(sent + delay)).await;
        if to.write_all(&bytes).await.is_err() {
            break;
        }
    }
}

async fn small_request_delays(paced: bool) -> Vec<Duration> {
    use futures::StreamExt;
    use tokio_tungstenite::{WebSocketStream, tungstenite::protocol::Role};

    let (machine, machine_link) = tokio::io::duplex(64 * 1024);
    let (controller, controller_link) = tokio::io::duplex(64 * 1024);
    let (machine_read, machine_write) = tokio::io::split(machine_link);
    let (controller_read, controller_write) = tokio::io::split(controller_link);
    // The measured OVH overlay: ~100 KiB/s upstream, ~200 ms round trip.
    tokio::spawn(link(
        machine_read,
        controller_write,
        100 * 1024,
        Duration::from_millis(100),
    ));
    tokio::spawn(link(
        controller_read,
        machine_write,
        200 * 1024,
        Duration::from_millis(100),
    ));
    let machine = WebSocketStream::from_raw_socket(machine, Role::Client, None).await;
    let controller = WebSocketStream::from_raw_socket(controller, Role::Server, None).await;
    let (machine_sink, mut machine_stream) = machine.split();
    let (mut controller_sink, mut controller_stream) = controller.split();
    let features = (true, false, paced);
    let credit = Arc::new(Credit::default());
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(write(machine_sink, rx, features, Some(Arc::clone(&credit))));
    tokio::spawn(async move {
        while let Some(Ok(message)) = machine_stream.next().await {
            if let Ws::Pong(payload) = message {
                credit.observe(&payload);
            }
        }
    });
    let started = tokio::time::Instant::now();
    // A full hook transcript copy (1.4 MiB), then one small execution request
    // every 200 ms while other sessions keep working.
    tx.send(Ws::Text(incompressible(1400 * 1024).into()))
        .unwrap();
    let producer = tokio::spawn(async move {
        for index in 0..40_u32 {
            tokio::time::sleep_until(started + Duration::from_millis(200) * index).await;
            let request = format!(
                "{{\"type\":\"runtime\",\"frame\":{{\"type\":\"execution_request\",\"index\":{index}}}}}"
            );
            tx.send(Ws::Text(request.into())).unwrap();
        }
        tx
    });
    let mut decoder = Decoder::new(features);
    let mut delays = Vec::new();
    while delays.len() < 40 {
        match controller_stream.next().await.unwrap().unwrap() {
            Ws::Binary(bytes) => {
                decoder.chunk(features, &bytes).await.unwrap();
                if let Some(credit) = decoder.credit() {
                    controller_sink.send(credit).await.unwrap();
                }
            }
            Ws::Text(text) => {
                decoder.text(&text).unwrap();
                let index: u32 = text
                    .rsplit_once(':')
                    .unwrap()
                    .1
                    .trim_end_matches('}')
                    .parse()
                    .unwrap();
                delays.push(started.elapsed() - Duration::from_millis(200) * index);
            }
            _ => {}
        }
    }
    drop(producer.await.unwrap());
    delays
}

#[tokio::test(start_paused = true)]
async fn pacing_bounds_small_request_delay_behind_bulk_on_a_slow_link() {
    let percentile = |delays: &mut Vec<Duration>, p: usize| {
        delays.sort();
        delays[(delays.len() - 1) * p / 100]
    };
    let mut fifo = small_request_delays(false).await;
    let mut paced = small_request_delays(true).await;
    eprintln!(
        "small request delay behind 1.4 MiB at 100 KiB/s: unpaced p50 {:?} max {:?}; paced p50 {:?} max {:?}",
        percentile(&mut fifo, 50),
        percentile(&mut fifo, 100),
        percentile(&mut paced, 50),
        percentile(&mut paced, 100),
    );
    assert!(percentile(&mut fifo, 50) > Duration::from_secs(5));
    assert!(percentile(&mut paced, 100) < Duration::from_secs(3));
}

fn decode_all(decoder: &mut Decoder, features: Features, frames: Vec<Ws>) -> Vec<String> {
    let runtime = tokio::runtime::Handle::current();
    let mut decoded = Vec::new();
    for frame in frames {
        match frame {
            Ws::Binary(bytes) => {
                if let Some(text) = tokio::task::block_in_place(|| {
                    runtime.block_on(decoder.chunk(features, &bytes))
                })
                .unwrap()
                {
                    decoded.push(text);
                }
            }
            Ws::Text(text) => {
                decoder.text(&text).unwrap();
                decoded.push(text.to_string());
            }
            _ => {}
        }
    }
    decoded
}

#[tokio::test(flavor = "multi_thread")]
async fn streamed_small_frames_share_one_context_and_decode_in_order() {
    let features = Features::from((true, true, true, true));
    // RPCs repeat their binding and envelope; only ids and payloads change.
    let frames: Vec<String> = (0..200)
        .map(|i| format!(
            "{{\"type\":\"runtime\",\"frame\":{{\"type\":\"execution_request\",\"request\":{{\"session_id\":\"sess-1\",\"binding\":{{\"runtime\":{{\"cwd\":\"/home/ubuntu/.local/state/cowboy-machine/execution/abc/runtime/sess-1\"}},\"environment\":{{\"executor_digest\":\"sha256:8bf204b36a2f6dd0dab73aa2f639892e67ef9ac8befccb4a05b1496ebf25c479\"}}}},\"request_id\":\"{i:032x}\",\"method\":\"process/read\"}}}}}}"
        ))
        .collect();
    let mut messages: Vec<Ws> = frames
        .iter()
        .map(|text| Ws::Text(text.clone().into()))
        .collect();
    let heartbeat = "{\"type\":\"runtime\",\"frame\":{\"type\":\"heartbeat\"}}";
    messages.insert(50, Ws::Text(heartbeat.into()));
    let plain = capture((true, true, true), messages.clone()).await;
    let streamed = capture(features, messages).await;
    let bytes = |frames: &[Ws]| frames.iter().map(Ws::len).sum::<usize>();
    assert!(
        bytes(&streamed) * 5 < bytes(&plain),
        "{} vs {}",
        bytes(&streamed),
        bytes(&plain)
    );
    // Heartbeats stay plain text; application frames become streamed binaries.
    assert!(
        streamed
            .iter()
            .any(|frame| matches!(frame, Ws::Text(text) if text.as_str() == heartbeat))
    );
    let mut decoder = Decoder::new(features);
    let decoded = decode_all(&mut decoder, features, streamed);
    // The heartbeat may overtake queued data; application order is kept.
    assert_eq!(decoded.iter().filter(|text| *text == heartbeat).count(), 1);
    let application: Vec<String> = decoded
        .into_iter()
        .filter(|text| text != heartbeat)
        .collect();
    assert_eq!(application, frames);
    // Streamed frames earn no credit; only chunk bytes do.
    assert!(decoder.credit::<Ws>().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn streamed_frames_interleave_with_a_chunked_frame_and_refuse_without_negotiation() {
    let features = Features::from((true, true, true, true));
    let bulk = incompressible(200 * 1024);
    let streamed = capture(
        features,
        vec![
            Ws::Text(bulk.clone().into()),
            Ws::Text(REPLY.into()),
            Ws::Text(REPLY.into()),
        ],
    )
    .await;
    let mut decoder = Decoder::new(features);
    assert_eq!(
        decode_all(&mut decoder, features, streamed.clone()),
        [bulk, REPLY.to_owned(), REPLY.to_owned()]
    );
    // A peer that did not negotiate streaming refuses streamed frames.
    let old = Features::from((true, true, true));
    let mut legacy = Decoder::new(old);
    let first_streamed = streamed
        .into_iter()
        .find_map(|frame| match frame {
            Ws::Binary(bytes)
                if u32::from_be_bytes(bytes[..4].try_into().unwrap()) & STREAMED != 0 =>
            {
                Some(bytes)
            }
            _ => None,
        })
        .unwrap();
    assert!(legacy.chunk(old, &first_streamed).await.is_err());
    // A corrupted stream fails closed instead of yielding garbage.
    let mut corrupt = first_streamed.to_vec();
    let last = corrupt.len() - 1;
    corrupt[10] ^= 0xff;
    corrupt[last] ^= 0xff;
    assert!(
        Decoder::new(features)
            .chunk(features, &corrupt)
            .await
            .is_err()
    );
}

#[cfg(feature = "full")]
#[tokio::test]
async fn retired_connection_token_blocks_queued_frames_from_sending() {
    let control = crate::machine_control::MachineControl::default();
    let (cmd_tx1, _cmd_rx1) = mpsc::unbounded_channel();
    let token1 = control.install("ovh".into(), "epoch-1".into(), false, 1, cmd_tx1);
    let retired1 = token1.subscribe_retired();

    // Buffer an ApplyProviderAuth-shaped frame before the connection retires.
    let (ws_tx, ws_rx) = mpsc::unbounded_channel();
    ws_tx
        .send(Ws::Text(
            r#"{"type":"command","command":{"type":"applyProviderAuth","secret":"top-secret"}}"#
                .into(),
        ))
        .unwrap();

    // 1. Replacement via MachineControl::install retires token1 atomically.
    let (cmd_tx2, _cmd_rx2) = mpsc::unbounded_channel();
    let token2 = control.install("ovh".into(), "epoch-2".into(), false, 1, cmd_tx2);
    assert!(token1.is_retired());
    assert!(!token2.is_retired());

    let output = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&output);
    let sink = futures::sink::unfold((), move |(), frame| {
        captured.lock().unwrap().push(frame);
        async { Ok::<_, std::io::Error>(()) }
    });
    write_with_hints_until_retired(Box::pin(sink), ws_rx, None, false, None, retired1)
        .await
        .unwrap();
    assert!(
        output.lock().unwrap().is_empty(),
        "buffered credential frame must never begin sending on a replaced socket"
    );

    // 2. Administrative revocation via MachineControl::disconnect retires token2
    // and cancels an already-waiting writer without sending buffered frames.
    let retired2 = token2.subscribe_retired();
    let (ws_tx2, ws_rx2) = mpsc::unbounded_channel();
    ws_tx2
        .send(Ws::Text(
            r#"{"type":"command","command":{"type":"applyProviderAuth","secret":"revoked"}}"#
                .into(),
        ))
        .unwrap();
    control.disconnect("ovh");
    assert!(token2.is_retired());

    let output2 = Arc::new(Mutex::new(Vec::new()));
    let captured2 = Arc::clone(&output2);
    let sink2 = futures::sink::unfold((), move |(), frame| {
        captured2.lock().unwrap().push(frame);
        async { Ok::<_, std::io::Error>(()) }
    });
    write_with_hints_until_retired(Box::pin(sink2), ws_rx2, None, false, None, retired2)
        .await
        .unwrap();
    assert!(
        output2.lock().unwrap().is_empty(),
        "buffered credential frame must never begin sending on a revoked socket"
    );
}
