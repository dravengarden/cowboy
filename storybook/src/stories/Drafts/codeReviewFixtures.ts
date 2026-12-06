// Code Review fixture world for the Desktop Cockpit v4 Review surface (P4).
// One coherent change set on `feat/cardea-v3-outbox` in the Cardea worktree:
// strict v3 CBOR decoding, terminal APNs 410 outbox handling, the edge
// registration route and their tests. Patches are real unified diffs decoded
// by the production decoder (`unifiedPatchDecoder.ts`), so line numbers,
// hunks and the split model match what Review shows in the app.

import {
  decodePatch,
  type DecodedPatch,
} from "@cowboy/web/desktop/review/unifiedPatchDecoder";
import type { FindingSeverity } from "@cowboy/web/desktop/review/reviewFindingsModel";
import {
  CODEC_FILE,
  COCKPIT_BRANCH,
  OUTBOX_FILE,
  REVIEW_CALL_ID,
  REVIEW_REVISION,
} from "../../runtime/cockpitWireFixtures";

export type ReviewFileStatus = "modified" | "added" | "deleted" | "renamed";
export type ReviewLanguage = "rust" | "typescript" | "sql" | "markdown";

export interface ReviewSymbol {
  readonly name: string;
  readonly kind: "fn" | "struct" | "enum" | "const" | "impl" | "test" | "type" | "heading" | "table";
  /** New-side line of the declaration in its file. */
  readonly line: number;
  readonly signature: string;
  readonly doc?: string | undefined;
}

export interface ReviewChangeFile {
  readonly path: string;
  readonly status: ReviewFileStatus;
  readonly language: ReviewLanguage;
  readonly additions: number;
  readonly deletions: number;
  readonly patch: DecodedPatch;
  readonly outline: readonly ReviewSymbol[];
}

export interface ReviewSourceFile {
  readonly path: string;
  readonly language: ReviewLanguage;
  readonly firstLine: number;
  readonly lines: readonly string[];
  readonly outline: readonly ReviewSymbol[];
}

export type ProblemSource = "check" | "language" | "review";

export interface ReviewProblem {
  readonly key: string;
  readonly source: ProblemSource;
  readonly severity: FindingSeverity | "error" | "warning" | "info";
  readonly title: string;
  readonly body: string;
  readonly path: string;
  readonly line: number;
  /** Who produced it: the check id, the language server or the review call. */
  readonly origin: string;
}

export interface ReviewReference {
  readonly path: string;
  readonly line: number;
  readonly preview: string;
}

/** Cross-file symbol index used by `gd gD gy gI gr K`. */
export interface ReviewSymbolIndexEntry {
  readonly name: string;
  readonly hover: string;
  readonly doc: string;
  readonly definition: { readonly path: string; readonly line: number };
  readonly typeDefinition?: { readonly path: string; readonly line: number } | undefined;
  readonly implementation?: { readonly path: string; readonly line: number } | undefined;
  readonly references: readonly ReviewReference[];
}

export interface ReviewCheckDecl {
  readonly id: string;
  readonly command: string;
  readonly lastRunAgo: string;
  readonly lastResult: "passed" | "failed";
  readonly summary: string;
}

export const REVIEW_CONTEXT = {
  root: "/srv/storage/fast0/agent/worktrees/columbus/cardea/feat/cardea-v3-outbox",
  branch: COCKPIT_BRANCH,
  base: "origin/main",
  comparison: "Uncommitted + branch vs origin/main",
  machine: "hawk",
  revision: REVIEW_REVISION,
  reviewCallId: REVIEW_CALL_ID,
} as const;

const patch = (path: string, body: string, status: ReviewFileStatus = "modified"): DecodedPatch =>
  decodePatch(
    [
      `diff --git a/${path} b/${path}`,
      status === "added" ? "new file mode 100644" : status === "deleted" ? "deleted file mode 100644" : "",
      `--- ${status === "added" ? "/dev/null" : `a/${path}`}`,
      `+++ ${status === "deleted" ? "/dev/null" : `b/${path}`}`,
      body,
    ]
      .filter(Boolean)
      .join("\n"),
  );

const ERROR_FILE = "crates/cardea-proto/src/error.rs";
const LEGACY_FILE = "crates/cardea-proto/src/compat/allow_legacy.rs";
const DRAIN_TEST = "crates/cardea-worker/tests/apns_outbox_drain.rs";
const MIGRATION = "crates/cardea-worker/migrations/0014_outbox_terminal_410.sql";
const REGISTER_TS = "workers/cardea-edge/src/routes/register.ts";
const DECODE_TS = "workers/cardea-edge/src/lib/cbor/decodeEnvelope.ts";
const MATRIX_MD = "docs/architecture/v3-cutover/legacy-compatibility-matrix.md";

function count(p: DecodedPatch): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of p.hunks)
    for (const line of hunk.lines) {
      if (line.kind === "add") additions += 1;
      else if (line.kind === "delete") deletions += 1;
    }
  return { additions, deletions };
}

function file(
  path: string,
  language: ReviewLanguage,
  status: ReviewFileStatus,
  body: string,
  outline: readonly ReviewSymbol[],
): ReviewChangeFile {
  const decoded = patch(path, body, status);
  return { path, status, language, patch: decoded, outline, ...count(decoded) };
}

export const REVIEW_CHANGES: readonly ReviewChangeFile[] = [
  file(
    CODEC_FILE,
    "rust",
    "modified",
    [
      "@@ -14,8 +14,15 @@ use crate::header::{EnvelopeHeader, HEADER_LEN};",
      " /// Decoder knobs shared by the worker and the edge.",
      " #[derive(Debug, Clone, Copy, Default)]",
      " pub struct CodecPolicy {",
      "-    /// Accept legacy v2 frames.",
      "-    pub allow_legacy: bool,",
      "+    /// Reject v2 frames once every client speaks canonical v3 CBOR.",
      "+    /// Off by default so legacy iOS 25 clients keep registering.",
      "+    pub require_v3_cbor: bool,",
      "+    /// Upper bound for one decoded envelope, in bytes.",
      "+    pub max_frame_bytes: usize,",
      " }",
      " ",
      "+impl CodecPolicy {",
      "+    pub const STRICT: Self = Self { require_v3_cbor: true, max_frame_bytes: 64 * 1024 };",
      "+}",
      "+",
      " /// Decode one envelope; v2 frames are upgraded unless the policy is strict.",
      "@@ -121,4 +128,12 @@ pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError> {",
      "     let header = EnvelopeHeader::parse(bytes)?;",
      "-    if header.version == 2 { return decode_legacy_v2(bytes); }",
      "+    if header.version < 3 {",
      "+        if policy.require_v3_cbor {",
      "+            return Err(CodecError::DowngradeRejected(header.version));",
      "+        }",
      "+        return decode_legacy_v2(bytes);",
      "+    }",
      "+    if bytes.len() > policy.max_frame_bytes {",
      "+        return Err(CodecError::FrameTooLarge(bytes.len()));",
      "+    }",
      "     decode_canonical_cbor(&bytes[HEADER_LEN..])",
      " }",
    ].join("\n"),
    [
      { name: "CodecPolicy", kind: "struct", line: 16, signature: "pub struct CodecPolicy", doc: "Decoder knobs shared by the worker and the edge." },
      { name: "STRICT", kind: "const", line: 25, signature: "pub const STRICT: CodecPolicy" },
      { name: "decode_envelope_v3", kind: "fn", line: 127, signature: "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError>" },
    ],
  ),
  file(
    ERROR_FILE,
    "rust",
    "modified",
    [
      "@@ -6,6 +6,10 @@ use thiserror::Error;",
      " pub enum CodecError {",
      "     #[error(\"truncated header: {0} bytes\")]",
      "     TruncatedHeader(usize),",
      "+    #[error(\"v{0} envelope rejected: strict v3 CBOR is required\")]",
      "+    DowngradeRejected(u8),",
      "+    #[error(\"frame of {0} bytes exceeds the policy limit\")]",
      "+    FrameTooLarge(usize),",
      "     #[error(\"non-canonical CBOR at offset {0}\")]",
      "     NonCanonical(usize),",
      " }",
    ].join("\n"),
    [{ name: "CodecError", kind: "enum", line: 6, signature: "pub enum CodecError" }],
  ),
  file(
    LEGACY_FILE,
    "rust",
    "deleted",
    [
      "@@ -1,9 +0,0 @@",
      "-//! Transitional switch for v2 frames; replaced by `CodecPolicy::require_v3_cbor`.",
      "-",
      "-use crate::v3::CodecPolicy;",
      "-",
      "-/// Old call sites flip this to keep v2 clients registering.",
      "-pub fn allow_legacy(policy: &mut CodecPolicy) {",
      "-    policy.allow_legacy = true;",
      "-}",
      "-",
    ].join("\n"),
    [],
  ),
  file(
    OUTBOX_FILE,
    "rust",
    "modified",
    [
      "@@ -113,11 +113,17 @@ impl OutboxDrainer {",
      "     async fn deliver(&self, row: &OutboxRow) -> Result<(), DrainError> {",
      "         let response = self.apns.send(&row.device_token, &row.payload).await?;",
      "         match response.status() {",
      "-            410 | 503 => self.retry_later(row.id).await?,",
      "+            410 => {",
      "+                // Unregistered: the token never comes back, so do not retry.",
      "+                self.mark_terminal_410(row.id).await?;",
      "+                metrics::counter!(\"cardea_outbox_terminal_410_total\").increment(1);",
      "+            }",
      "+            503 => self.retry_later(row.id).await?,",
      "+            429 => self.retry_after(row.id, response.retry_after()).await?,",
      "             _ => self.record_result(row.id, response.status()).await?,",
      "         }",
      "         Ok(())",
      "     }",
      " ",
      "-    async fn retry_later(&self, id: i64) -> Result<(), DrainError> {",
      "+    async fn retry_later(&self, id: OutboxId) -> Result<(), DrainError> {",
      "         let attempts = self.store.bump_attempts(id).await?;",
    ].join("\n"),
    [
      { name: "OutboxDrainer", kind: "impl", line: 98, signature: "impl OutboxDrainer" },
      { name: "deliver", kind: "fn", line: 113, signature: "async fn deliver(&self, row: &OutboxRow) -> Result<(), DrainError>" },
      { name: "retry_later", kind: "fn", line: 128, signature: "async fn retry_later(&self, id: OutboxId) -> Result<(), DrainError>" },
    ],
  ),
  file(
    DRAIN_TEST,
    "rust",
    "modified",
    [
      "@@ -160,6 +160,32 @@ async fn service_unavailable_backs_off() {",
      "     assert_eq!(row.state, OutboxState::Pending { attempts: 1 });",
      "     assert!(row.next_attempt_at > clock.now());",
      " }",
      "+",
      "+#[tokio::test]",
      "+async fn terminal_410_does_not_retry() {",
      "+    let (drainer, store, apns, clock) = harness().await;",
      "+    let id = store.enqueue(fixture::badge_sync(\"tok-410\")).await;",
      "+    apns.respond(\"tok-410\", 410, json!({ \"reason\": \"Unregistered\" }));",
      "+",
      "+    drainer.drain_once().await.unwrap();",
      "+    clock.advance(Duration::from_secs(3600));",
      "+    drainer.drain_once().await.unwrap();",
      "+",
      "+    let row = store.get(id).await;",
      "+    assert_eq!(apns.calls(\"tok-410\"), 1);",
      "+    assert_eq!(row.state, OutboxState::Terminal410);",
      "+}",
      "+",
      "+#[tokio::test]",
      "+async fn duplicate_delivery_is_idempotent() {",
      "+    let (drainer, store, apns, _clock) = harness().await;",
      "+    let id = store.enqueue(fixture::badge_sync(\"tok-dup\")).await;",
      "+    apns.respond(\"tok-dup\", 200, json!({}));",
      "+    drainer.drain_once().await.unwrap();",
      "+    drainer.replay(id).await.unwrap();",
      "+    assert_eq!(apns.calls(\"tok-dup\"), 1);",
      "+}",
      " ",
      " async fn harness() -> (OutboxDrainer, MemoryStore, FakeApns, TestClock) {",
      "     let clock = TestClock::at(\"2026-12-03T10:45:00Z\");",
    ].join("\n"),
    [
      { name: "service_unavailable_backs_off", kind: "test", line: 151, signature: "async fn service_unavailable_backs_off()" },
      { name: "terminal_410_does_not_retry", kind: "test", line: 165, signature: "async fn terminal_410_does_not_retry()" },
      { name: "duplicate_delivery_is_idempotent", kind: "test", line: 179, signature: "async fn duplicate_delivery_is_idempotent()" },
      { name: "harness", kind: "fn", line: 187, signature: "async fn harness() -> (OutboxDrainer, MemoryStore, FakeApns, TestClock)" },
    ],
  ),
  file(
    MIGRATION,
    "sql",
    "added",
    [
      "@@ -0,0 +1,11 @@",
      "+-- 0014: APNs 410 Unregistered is terminal; keep the row for audit.",
      "+ALTER TABLE cardea_apns_badge_sync_outbox",
      "+  ADD COLUMN terminal_reason TEXT;",
      "+",
      "+UPDATE cardea_apns_badge_sync_outbox",
      "+   SET state = 'terminal_410', terminal_reason = 'Unregistered'",
      "+ WHERE state = 'pending' AND last_status = 410;",
      "+",
      "+CREATE INDEX IF NOT EXISTS idx_outbox_pending_due",
      "+  ON cardea_apns_badge_sync_outbox (next_attempt_at)",
      "+  WHERE state = 'pending';",
    ].join("\n"),
    [
      { name: "cardea_apns_badge_sync_outbox", kind: "table", line: 2, signature: "ALTER TABLE cardea_apns_badge_sync_outbox" },
      { name: "idx_outbox_pending_due", kind: "table", line: 9, signature: "CREATE INDEX idx_outbox_pending_due" },
    ],
  ),
  file(
    REGISTER_TS,
    "typescript",
    "modified",
    [
      "@@ -38,10 +38,19 @@ export async function registerDevice(req: Request, env: Env): Promise<Response> {",
      "   const body = new Uint8Array(await req.arrayBuffer());",
      "-  const envelope = decodeEnvelope(body);",
      "+  const strict = env.CARDEA_REQUIRE_V3_CBOR === \"1\";",
      "+  const result = decodeEnvelope(body, { requireV3: strict });",
      "+  if (!result.ok) {",
      "+    if (result.error.kind === \"downgrade_rejected\") {",
      "+      metrics.increment(\"cardea.register.downgrade_rejected\", { platform: result.error.platform });",
      "+      return json({ error: \"unsupported_envelope\", minimum: 3 }, 400);",
      "+    }",
      "+    return json({ error: \"malformed_envelope\" }, 400);",
      "+  }",
      "+  const envelope = result.value;",
      "   const device = await upsertRegistration(env.DB, {",
      "     deviceId: envelope.deviceId,",
      "     platform: envelope.platform,",
      "     apnsToken: envelope.apnsToken,",
      "-    protocol: envelope.version === 3 ? \"v3\" : \"v2\",",
      "+    protocol: `v${String(envelope.version)}` as \"v2\" | \"v3\",",
      "   });",
      "   return json({ device_id: device.id, protocol: device.protocol }, 201);",
      " }",
    ].join("\n"),
    [
      { name: "registerDevice", kind: "fn", line: 31, signature: "export async function registerDevice(req: Request, env: Env): Promise<Response>" },
    ],
  ),
  file(
    DECODE_TS,
    "typescript",
    "modified",
    [
      "@@ -9,9 +9,18 @@ import { readHeader, HEADER_LEN } from \"./header\";",
      " export interface DecodeOptions {",
      "-  allowLegacy?: boolean;",
      "+  /** Mirrors `CodecPolicy::require_v3_cbor` in cardea-proto. */",
      "+  requireV3?: boolean;",
      " }",
      " ",
      "-export function decodeEnvelope(bytes: Uint8Array, options: DecodeOptions = {}): Envelope {",
      "+export type DecodeError =",
      "+  | { kind: \"downgrade_rejected\"; version: number; platform: Platform }",
      "+  | { kind: \"malformed\"; offset: number };",
      "+",
      "+export function decodeEnvelope(",
      "+  bytes: Uint8Array,",
      "+  options: DecodeOptions = {},",
      "+): Result<Envelope, DecodeError> {",
      "   const header = readHeader(bytes);",
      "   const payload = bytes.subarray(HEADER_LEN);",
    ].join("\n"),
    [
      { name: "DecodeOptions", kind: "type", line: 9, signature: "export interface DecodeOptions" },
      { name: "DecodeError", kind: "type", line: 15, signature: "export type DecodeError" },
      { name: "decodeEnvelope", kind: "fn", line: 19, signature: "export function decodeEnvelope(bytes, options): Result<Envelope, DecodeError>" },
    ],
  ),
  file(
    MATRIX_MD,
    "markdown",
    "modified",
    [
      "@@ -12,7 +12,9 @@ Clients that still send v2 frames, by platform and build.",
      " | Client | Build | Envelope | Strict v3 |",
      " | --- | --- | --- | --- |",
      " | iOS 26 | 2026.11.4 | v3 CBOR | accepted |",
      "-| iOS 25 | 2026.08.2 | v2 JSON | accepted |",
      "+| iOS 25 | 2026.08.2 | v2 JSON | rejected (400 `unsupported_envelope`) |",
      " | macOS | 2026.11.1 | v3 CBOR | accepted |",
      "+",
      "+Enable `CARDEA_REQUIRE_V3_CBOR=1` only after iOS 25 drops below 0.5 % of registrations.",
      " | iPadOS sim | dev | v3 CBOR | accepted |",
    ].join("\n"),
    [
      { name: "Legacy compatibility matrix", kind: "heading", line: 1, signature: "# Legacy compatibility matrix" },
      { name: "Clients by envelope", kind: "heading", line: 10, signature: "## Clients by envelope" },
    ],
  ),
];

/** Unchanged files the Files tab can open as source. */
export const REVIEW_SOURCES: readonly ReviewSourceFile[] = [
  {
    path: "crates/cardea-proto/src/header.rs",
    language: "rust",
    firstLine: 1,
    lines: [
      "//! Fixed 6-byte Cardea envelope header: magic, version, flags, length.",
      "",
      "pub const HEADER_LEN: usize = 6;",
      "const MAGIC: [u8; 2] = [0xCA, 0x03];",
      "",
      "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
      "pub struct EnvelopeHeader {",
      "    pub version: u8,",
      "    pub flags: u8,",
      "    pub length: u16,",
      "}",
      "",
      "impl EnvelopeHeader {",
      "    pub fn parse(bytes: &[u8]) -> Result<Self, CodecError> {",
      "        if bytes.len() < HEADER_LEN {",
      "            return Err(CodecError::TruncatedHeader(bytes.len()));",
      "        }",
      "        let version = if bytes[..2] == MAGIC { bytes[2] } else { 2 };",
      "        Ok(Self { version, flags: bytes[3], length: u16::from_be_bytes([bytes[4], bytes[5]]) })",
      "    }",
      "}",
    ],
    outline: [
      { name: "HEADER_LEN", kind: "const", line: 3, signature: "pub const HEADER_LEN: usize" },
      { name: "EnvelopeHeader", kind: "struct", line: 7, signature: "pub struct EnvelopeHeader" },
      { name: "parse", kind: "fn", line: 14, signature: "pub fn parse(bytes: &[u8]) -> Result<Self, CodecError>" },
    ],
  },
  {
    path: "crates/cardea-proto/src/lib.rs",
    language: "rust",
    firstLine: 1,
    lines: [
      "//! Cardea wire protocol: envelope header, v3 canonical CBOR and v2 compat.",
      "",
      "pub mod error;",
      "pub mod header;",
      "pub mod v3;",
      "",
      "pub use error::CodecError;",
      "pub use v3::{decode_envelope_v3, CodecPolicy, Envelope};",
    ],
    outline: [{ name: "cardea_proto", kind: "type", line: 1, signature: "crate cardea_proto" }],
  },
  {
    path: "crates/cardea-worker/src/lib.rs",
    language: "rust",
    firstLine: 1,
    lines: [
      "pub mod apns;",
      "pub mod outbox;",
      "pub mod store;",
      "",
      "pub use outbox::{OutboxDrainer, OutboxRow, OutboxState};",
    ],
    outline: [{ name: "cardea_worker", kind: "type", line: 1, signature: "crate cardea_worker" }],
  },
  {
    path: "workers/cardea-edge/src/lib/cbor/header.ts",
    language: "typescript",
    firstLine: 1,
    lines: [
      "export const HEADER_LEN = 6;",
      "",
      "export interface EnvelopeHeader {",
      "  version: number;",
      "  flags: number;",
      "  length: number;",
      "}",
      "",
      "export function readHeader(bytes: Uint8Array): EnvelopeHeader {",
      "  const v3 = bytes[0] === 0xca && bytes[1] === 0x03;",
      "  return { version: v3 ? bytes[2]! : 2, flags: bytes[3]!, length: (bytes[4]! << 8) | bytes[5]! };",
      "}",
    ],
    outline: [
      { name: "HEADER_LEN", kind: "const", line: 1, signature: "export const HEADER_LEN = 6" },
      { name: "readHeader", kind: "fn", line: 9, signature: "export function readHeader(bytes: Uint8Array): EnvelopeHeader" },
    ],
  },
];

export const REVIEW_FILE_PATHS: readonly string[] = [
  ...REVIEW_CHANGES.map((f) => f.path),
  ...REVIEW_SOURCES.map((f) => f.path),
  "crates/cardea-proto/Cargo.toml",
  "crates/cardea-worker/Cargo.toml",
  "workers/cardea-edge/wrangler.toml",
].sort();

export const REVIEW_SYMBOLS: readonly ReviewSymbolIndexEntry[] = [
  {
    name: "CodecPolicy",
    hover: "pub struct CodecPolicy {\n    pub require_v3_cbor: bool,\n    pub max_frame_bytes: usize,\n}",
    doc: "Decoder knobs shared by the worker and the edge. `Default` keeps v2 frames working.",
    definition: { path: CODEC_FILE, line: 16 },
    implementation: { path: CODEC_FILE, line: 25 },
    references: [
      { path: CODEC_FILE, line: 128, preview: "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy)" },
      { path: "crates/cardea-proto/src/lib.rs", line: 8, preview: "pub use v3::{decode_envelope_v3, CodecPolicy, Envelope};" },
      { path: OUTBOX_FILE, line: 101, preview: "let policy = CodecPolicy { require_v3_cbor: env.strict, ..Default::default() };" },
    ],
  },
  {
    name: "require_v3_cbor",
    hover: "pub require_v3_cbor: bool",
    doc: "Reject v2 frames once every client speaks canonical v3 CBOR. Off by default so legacy iOS 25 clients keep registering.",
    definition: { path: CODEC_FILE, line: 19 },
    typeDefinition: { path: CODEC_FILE, line: 16 },
    references: [
      { path: CODEC_FILE, line: 25, preview: "pub const STRICT: Self = Self { require_v3_cbor: true, … };" },
      { path: CODEC_FILE, line: 130, preview: "if policy.require_v3_cbor {" },
      { path: DECODE_TS, line: 11, preview: "/** Mirrors `CodecPolicy::require_v3_cbor` in cardea-proto. */" },
    ],
  },
  {
    name: "DowngradeRejected",
    hover: "CodecError::DowngradeRejected(u8)",
    doc: "`v{0} envelope rejected: strict v3 CBOR is required` — returned only when `require_v3_cbor` is set.",
    definition: { path: ERROR_FILE, line: 10 },
    typeDefinition: { path: ERROR_FILE, line: 6 },
    references: [
      { path: CODEC_FILE, line: 131, preview: "return Err(CodecError::DowngradeRejected(header.version));" },
      { path: REGISTER_TS, line: 42, preview: "if (result.error.kind === \"downgrade_rejected\") {" },
    ],
  },
  {
    name: "decode_envelope_v3",
    hover: "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError>",
    doc: "Decode one envelope; v2 frames are upgraded unless the policy is strict.",
    definition: { path: CODEC_FILE, line: 128 },
    references: [
      { path: "crates/cardea-proto/src/lib.rs", line: 8, preview: "pub use v3::{decode_envelope_v3, CodecPolicy, Envelope};" },
      { path: OUTBOX_FILE, line: 102, preview: "let envelope = decode_envelope_v3(&row.payload, policy)?;" },
    ],
  },
  {
    name: "EnvelopeHeader",
    hover: "pub struct EnvelopeHeader { pub version: u8, pub flags: u8, pub length: u16 }",
    doc: "Fixed 6-byte Cardea envelope header: magic, version, flags, length.",
    definition: { path: "crates/cardea-proto/src/header.rs", line: 7 },
    implementation: { path: "crates/cardea-proto/src/header.rs", line: 13 },
    references: [
      { path: CODEC_FILE, line: 128, preview: "let header = EnvelopeHeader::parse(bytes)?;" },
    ],
  },
  {
    name: "mark_terminal_410",
    hover: "async fn mark_terminal_410(&self, id: OutboxId) -> Result<(), DrainError>",
    doc: "Moves the row to `terminal_410`; the row is kept for audit (migration 0014).",
    definition: { path: OUTBOX_FILE, line: 141 },
    references: [
      { path: OUTBOX_FILE, line: 118, preview: "self.mark_terminal_410(row.id).await?;" },
      { path: DRAIN_TEST, line: 177, preview: "assert_eq!(row.state, OutboxState::Terminal410);" },
    ],
  },
  {
    name: "retry_later",
    hover: "async fn retry_later(&self, id: OutboxId) -> Result<(), DrainError>",
    doc: "Bumps attempts and schedules the next try with jittered exponential backoff.",
    definition: { path: OUTBOX_FILE, line: 128 },
    references: [{ path: OUTBOX_FILE, line: 121, preview: "503 => self.retry_later(row.id).await?," }],
  },
  {
    name: "decodeEnvelope",
    hover: "function decodeEnvelope(bytes: Uint8Array, options?: DecodeOptions): Result<Envelope, DecodeError>",
    doc: "Edge mirror of `decode_envelope_v3`; never throws on malformed input.",
    definition: { path: DECODE_TS, line: 19 },
    typeDefinition: { path: DECODE_TS, line: 15 },
    references: [{ path: REGISTER_TS, line: 40, preview: "const result = decodeEnvelope(body, { requireV3: strict });" }],
  },
  {
    name: "harness",
    hover: "async fn harness() -> (OutboxDrainer, MemoryStore, FakeApns, TestClock)",
    doc: "In-memory store, fake APNs and a frozen clock at 2026-12-03T10:45:00Z.",
    definition: { path: DRAIN_TEST, line: 187 },
    references: [
      { path: DRAIN_TEST, line: 165, preview: "let (drainer, store, apns, clock) = harness().await;" },
      { path: DRAIN_TEST, line: 180, preview: "let (drainer, store, apns, _clock) = harness().await;" },
    ],
  },
];

/** Problems known before the reviewer acts. `␣VK` re-runs the check and
 *  `␣VR` adds a managed review's findings. */
export const REVIEW_INITIAL_PROBLEMS: readonly ReviewProblem[] = [
  {
    key: "check-410",
    source: "check",
    severity: "error",
    title: "terminal_410_does_not_retry panicked",
    body: "assertion `left == right` failed\n  left: Pending { attempts: 1 }\n right: Terminal410",
    path: DRAIN_TEST,
    line: 177,
    origin: "cargo test -p cardea-worker",
  },
  {
    key: "lsp-cast",
    source: "language",
    severity: "warning",
    title: "Protocol value narrowed with `as`",
    body: "cardea/no-protocol-cast: derive `protocol` from the decoded header instead of asserting the union.",
    path: REGISTER_TS,
    line: 53,
    origin: "eslint · typescript-language-server",
  },
  {
    key: "review-metric",
    source: "review",
    severity: "low",
    title: "Assert the terminal-state metric",
    body: "The state transition is covered, but verify the terminal_410 counter increments exactly once on replay.",
    path: OUTBOX_FILE,
    line: 119,
    origin: `Codex Astra Max · ${REVIEW_CALL_ID}`,
  },
];

/** The finding a fresh `␣VR` review adds after its call completes. */
export const REVIEW_FORK_FINDING: ReviewProblem = {
  key: "review-leak",
  source: "review",
  severity: "medium",
  title: "Client version leaks into the 400 body",
  body: "`DowngradeRejected(header.version)` reaches `unsupported_envelope` verbatim at the edge; clients only need `minimum: 3`.",
  path: CODEC_FILE,
  line: 131,
  origin: "Opus High · call-fixture-0002 (fork)",
};

export const REVIEW_CHECK: ReviewCheckDecl = {
  id: "worker-tests",
  command: "nix develop -c cargo test --locked -p cardea-worker",
  lastRunAgo: "4m ago",
  lastResult: "failed",
  summary: "11 passed · 1 failed",
};
