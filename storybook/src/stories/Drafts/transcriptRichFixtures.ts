import type { ProviderUiManifest } from "@cowboy/provider-ui";
import type {
  ContentChunk,
  ConversationEmptyContext,
  RenderItem,
} from "@cowboy/web/components";
import { PROVIDER_MANIFESTS } from "../../fixtures/providers";

export type TranscriptCaseId =
  | "full"
  | "tools"
  | "recovery"
  | "empty"
  | "loading";

export type TranscriptProviderId =
  | "antigravity"
  | "claude-code"
  | "codex"
  | "deepseek-harness"
  | "grok";

export interface ProviderPresetInfo {
  readonly id: TranscriptProviderId;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly manifest: ProviderUiManifest;
  readonly model: string;
  readonly host: string;
  readonly userPrompt: string;
  readonly settledSections: string[];
  readonly streamingSections: string[];
  readonly assistantSummary: string;
}

export const TRANSCRIPT_PROVIDER_PRESETS: readonly ProviderPresetInfo[] = [
  {
    id: "antigravity",
    shortLabel: "Antigravity",
    fullLabel: "Antigravity · Gemini 4 Neon",
    manifest: PROVIDER_MANIFESTS.antigravity,
    model: "Gemini 4 Neon",
    host: "hawk",
    userPrompt:
      "Enforce strict v3 CBOR envelope decoding in `crates/cardea-proto/src/v3.rs` so downgrade frames fail closed, and make `cardea_apns_badge_sync_outbox` mark HTTP 410 Unregistered tokens terminal without retrying.",
    settledSections: [
      "Inspected `crates/cardea-proto/src/v3.rs` and `crates/cardea-worker/src/outbox.rs`: `decode_envelope` still fell back to legacy JSON v2 when `require_v3_cbor` was active.",
      "Confirmed APNs `410 Unregistered` responses were classified alongside transient `503` failures, causing dead device tokens to churn in the badge sync outbox.",
    ],
    streamingSections: [
      "Running `cardea-worker` outbox drain integration tests against mocked APNs `410 Unregistered` and `503 ServiceUnavailable` responses…",
      "Verifying zero D1 schema drift between `cardea-prod` and `cardea-stg` migrations before staging rollout.",
    ],
    assistantSummary:
      "Strict v3 CBOR envelope enforcement is live in `cardea-proto`, and all 128 workspace unit tests pass on `hawk`.",
  },
  {
    id: "claude-code",
    shortLabel: "Claude",
    fullLabel: "Claude Code · Opus 4.6",
    manifest: PROVIDER_MANIFESTS.claudeCode,
    model: "Opus 4.6",
    host: "hawk",
    userPrompt:
      "Audit Passkey step-up registration quotas for macOS clients (max 2 pending per account, 1 per request_source) and verify neutral device-added push outbox writes.",
    settledSections: [
      "Verified `mac_pending_quota` enforcement in `crates/cardea-api/src/registration.rs`: Mac registrations use an isolated bucket that never consumes iOS slots.",
      "Confirmed successful registration enqueues a neutral `device_added` alert in `cardea_apns_badge_sync_outbox` with transactional rollback on D1 write error.",
    ],
    streamingSections: [
      "Checking Passkey WebAuthn challenge expiry and 6-digit confirmation code rate limiting across concurrent browser sessions…",
    ],
    assistantSummary:
      "Passkey step-up approval and isolated Mac pending-registration quotas match the security boundary in `docs/macos-desktop-design.md`.",
  },
  {
    id: "codex",
    shortLabel: "Codex",
    fullLabel: "Codex · 6.2 Sol Max",
    manifest: PROVIDER_MANIFESTS.codex,
    model: "6.2 Sol",
    host: "hawk",
    userPrompt:
      "Verify canonical `builtin_v1` CBOR field ordering in `cardea-proto` and confirm zero schema delta between `cardea-prod` and `cardea-stg` D1 instances.",
    settledSections: [
      "Ran property tests across 10,000 randomized envelopes in `cardea-proto`: canonical CBOR sorting is deterministic and rejects trailing unparsed bytes.",
    ],
    streamingSections: [
      "Comparing `cardea-prod` vs `cardea-stg` SQLite index plans on `cardea_apns_badge_sync_outbox(state, next_attempt_at)`…",
    ],
    assistantSummary:
      "Canonical CBOR framing passes round-trip property checks and D1 `prod` vs `stg` schema delta is `0`.",
  },
  {
    id: "deepseek-harness",
    shortLabel: "DeepSeek",
    fullLabel: "DeepSeek · R2 Reasoner",
    manifest: PROVIDER_MANIFESTS.deepseek,
    model: "DeepSeek R2",
    host: "falcon",
    userPrompt:
      "Profile Stormbird WireGuard overlay MTU fragmentation between `hawk` and `ovh` under sustained 10 Gbps iperf3 bursts.",
    settledSections: [
      "Captured eBPF `xdp_drop` counters on `hawk` NIC queue 0–7 and correlated TCP MSS clamping at `1360` bytes.",
    ],
    streamingSections: [
      "Analyzing tail p99 RTT histogram after bumping WireGuard `persistent_keepalive` and GRO coalescing timers…",
    ],
    assistantSummary:
      "Clamping MSS to `1360` eliminates PMTU blackholes on the `hawk ↔ ovh` tunnel and reduces p99 jitter by 34%.",
  },
  {
    id: "grok",
    shortLabel: "Grok",
    fullLabel: "Grok · 3.5 Fast",
    manifest: PROVIDER_MANIFESTS.grok,
    model: "Grok 3.5",
    host: "hawk",
    userPrompt:
      "Query VictoriaLogs on `hawk` for any `cardea-worker` APNs 5xx spikes over the last 24h and verify automatic outbox recovery.",
    settledSections: [
      "Queried VictoriaLogs (`_time:24h unit:cardea-worker level:error`): 2 transient APNs `503` bursts at 03:14 UTC, both drained within 18s.",
    ],
    streamingSections: [
      "Cross-checking Prometheus `cardea_outbox_pending_rows` against Cloudflare D1 row counts…",
    ],
    assistantSummary:
      "Zero stuck outbox rows in the last 24h; both transient APNs `503` bursts recovered automatically within one backoff window.",
  },
];

export const TRANSCRIPT_CASES: readonly {
  readonly id: TranscriptCaseId;
  readonly label: string;
  readonly badge?: string;
}[] = [
  { id: "full", label: "Full Session", badge: "Live" },
  { id: "tools", label: "Tools & Widgets" },
  { id: "recovery", label: "Recovery & Compact" },
  { id: "empty", label: "Empty States" },
  { id: "loading", label: "Skeletons" },
];

export const TRANSCRIPT_FIXED_NOW = Date.UTC(2026, 11, 3, 10, 45, 0);

// Inline CSP-safe SVG architecture diagram attachment (no external network requests)
const INLINE_PREVIEW_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="96" viewBox="0 0 340 96">
      <rect width="340" height="96" rx="8" fill="#181820"/>
      <rect x="10" y="12" width="96" height="32" rx="5" fill="#232332" stroke="#b99af3" stroke-opacity="0.7"/>
      <rect x="122" y="12" width="96" height="32" rx="5" fill="#232332" stroke="#3b82f6" stroke-opacity="0.7"/>
      <rect x="234" y="12" width="96" height="32" rx="5" fill="#232332" stroke="#22c55e" stroke-opacity="0.65"/>
      <text x="20" y="32" fill="#e5dcfb" font-family="monospace" font-size="9.5">v3 CBOR Frame</text>
      <text x="131" y="32" fill="#bfdbfe" font-family="monospace" font-size="9.5">Passkey Step-Up</text>
      <text x="244" y="32" fill="#bbf7d0" font-family="monospace" font-size="9.5">D1 Outbox Drain</text>
      <line x1="106" y1="28" x2="122" y2="28" stroke="#7c7c94" stroke-width="1.4"/>
      <line x1="218" y1="28" x2="234" y2="28" stroke="#7c7c94" stroke-width="1.4"/>
      <rect x="10" y="54" width="154" height="30" rx="5" fill="#20202b" stroke="#2f2f3f"/>
      <rect x="176" y="54" width="154" height="30" rx="5" fill="#20202b" stroke="#2f2f3f"/>
      <text x="20" y="73" fill="#fca5a5" font-family="monospace" font-size="9.5">v2 downgrade → Err(400)</text>
      <text x="186" y="73" fill="#a8a8ba" font-family="monospace" font-size="9.5">APNs 410 → terminal_410</text>
    </svg>`,
  );

export const TURN1_USER_CHUNKS: ContentChunk[] = [
  { type: "file", name: "crates/cardea-proto/src/v3.rs", mimeType: "text/x-rust" },
  {
    type: "image",
    src: INLINE_PREVIEW_SVG,
    alt: "Cardea v3 CBOR envelope & APNs outbox flow",
  },
  {
    type: "text",
    text: "Enforce strict v3 CBOR envelope decoding in `crates/cardea-proto/src/v3.rs` so downgrade frames fail closed, and make `cardea_apns_badge_sync_outbox` mark HTTP 410 Unregistered tokens terminal without retrying.",
  },
];

export const TURN1_TOOLS: readonly Extract<RenderItem, { kind: "tool" }>[] = [
  {
    kind: "tool",
    key: "t-read-v3",
    id: "tc-read-1",
    toolName: "Read",
    toolKind: "read",
    title: "crates/cardea-proto/src/v3.rs",
    status: "completed",
    rawInput: { path: "crates/cardea-proto/src/v3.rs", start_line: 1, end_line: 240 },
    content: [
      {
        type: "text",
        text: "Lines 118–146: decode_envelope_v3() checked `header.magic == 0xCA03` but silently fell through to `decode_legacy_v2()` even when `CodecPolicy::StrictV3` was set.",
      },
    ],
  },
  {
    kind: "tool",
    key: "t-search-outbox",
    id: "tc-search-1",
    toolName: "Search",
    toolKind: "search",
    title: "rg cardea_apns_badge_sync_outbox crates/",
    status: "completed",
    rawInput: {
      pattern: "cardea_apns_badge_sync_outbox",
      path: "crates/",
    },
    content: [
      {
        type: "text",
        text: [
          "crates/cardea-worker/src/outbox.rs:42:  SELECT id, device_id, payload, attempts FROM cardea_apns_badge_sync_outbox WHERE state = 'pending'",
          "crates/cardea-worker/src/apns.rs:118:   // TODO: classify 410 Unregistered separately from 503 retryable",
          "crates/cardea-api/src/registration.rs:219: INSERT INTO cardea_apns_badge_sync_outbox (id, account_id, kind, state) VALUES (?1, ?2, 'device_added', 'pending')",
          "migrations/0014_apns_outbox.sql:3:      CREATE TABLE IF NOT EXISTS cardea_apns_badge_sync_outbox (",
        ].join("\n"),
      },
    ],
  },
  {
    kind: "tool",
    key: "t-edit-v3",
    id: "tc-edit-1",
    toolName: "Edit",
    toolKind: "edit",
    title: "crates/cardea-proto/src/v3.rs",
    status: "completed",
    rawInput: {
      path: "crates/cardea-proto/src/v3.rs",
      old_string: "if header.version == 2 { return decode_legacy_v2(bytes); }",
      new_string:
        "if header.version < 3 {\n  if policy.require_v3_cbor { return Err(CodecError::DowngradeRejected(header.version)); }\n  return decode_legacy_v2(bytes);\n}",
    },
    content: [
      {
        type: "text",
        text: "Updated decode_envelope_v3 to fail closed with CodecError::DowngradeRejected when policy.require_v3_cbor is enabled, and added trailing-byte verification.",
      },
    ],
  },
  {
    kind: "tool",
    key: "t-bash-fail",
    id: "tc-bash-fail-1",
    toolName: "Bash",
    toolKind: "execute",
    title: "cargo test -p cardea-proto --test v3_roundtrip",
    status: "failed",
    rawInput: {
      command: "set -euo pipefail\ncargo test -p cardea-proto --test v3_roundtrip -- --nocapture",
    },
    content: [
      {
        type: "text",
        text: [
          "running 6 tests",
          "test cbor_canonical_ordering ... ok",
          "test reject_trailing_bytes ... ok",
          "test strict_v3_rejects_v2_downgrade ... FAILED",
          "",
          "thread 'strict_v3_rejects_v2_downgrade' panicked at crates/cardea-proto/tests/v3_roundtrip.rs:184:9:",
          "assertion `left == right` failed",
          "  left: Ok(Envelope::V2Compat { seq: 14 })",
          " right: Err(CodecError::DowngradeRejected(2))",
          "note: test fixture passed legacy magic 0xCA02 before version dispatch",
        ].join("\n"),
      },
    ],
  },
  {
    kind: "tool",
    key: "t-bash-pass",
    id: "tc-bash-pass-1",
    toolName: "Bash",
    toolKind: "execute",
    title: "cargo test --workspace --locked",
    status: "completed",
    rawInput: {
      command:
        "set -euo pipefail\ncd /srv/storage/nvme0/cardea/worktrees/v3-cutover\nnix develop -c cargo test --workspace --locked",
    },
    content: [
      {
        type: "text",
        text: [
          "   Compiling cardea-proto v0.9.4",
          "   Compiling cardea-worker v0.9.4",
          "    Finished `test` profile [unoptimized + debuginfo] target(s) in 1.84s",
          "     Running unittests src/lib.rs (target/debug/deps/cardea_proto-9f4e2a)",
          "test result: ok. 128 passed; 0 failed; 0 ignored; 0 measured; finished in 2.41s",
        ].join("\n"),
      },
    ],
  },
];

export const RUNNING_TOOL_ITEM: Extract<RenderItem, { kind: "tool" }> = {
  kind: "tool",
  key: "t-bash-running",
  id: "tc-bash-run-1",
  toolName: "Bash",
  toolKind: "execute",
  title: "cargo test -p cardea-worker --test apns_outbox_drain -- --nocapture",
  status: "in_progress",
  rawInput: {
    command:
      "nix develop -c cargo test -p cardea-worker --test apns_outbox_drain -- --nocapture",
  },
};

export const TURN1_ASSISTANT_MARKDOWN = [
  "Strict `v3` CBOR validation now rejects `0xCA02` magic bytes and legacy version tags before JSON fallback whenever `CodecPolicy::StrictV3` is enabled.",
  "",
  "### Cardea v3 CBOR Wire Benchmark (`hawk`, Release)",
  "",
  "| Envelope Kind | v2 JSON Size | v3 CBOR Size | Decode p50 | Downgrade Guard |",
  "| --- | ---: | ---: | ---: | :---: |",
  "| `DeviceRegistration` | `612 B` | `284 B` (`-54%`) | `1.8 µs` | `Err(DowngradeRejected)` |",
  "| `ApprovalRequest` | `488 B` | `219 B` (`-55%`) | `1.4 µs` | `Err(DowngradeRejected)` |",
  "| `BadgeSyncOutbox` | `246 B` | `108 B` (`-56%`) | `0.9 µs` | `Err(DowngradeRejected)` |",
  "| `DeviceRevoke` | `314 B` | `142 B` (`-55%`) | `1.1 µs` | `Err(DowngradeRejected)` |",
  "",
  "> **Security invariant:** Never downgrade an authenticated v3 session to v2 JSON silently; fail closed and require explicit client upgrade.",
  "",
  "```rust",
  "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError> {",
  "    let header = EnvelopeHeader::parse(bytes)?;",
  "    if header.magic != MAGIC_V3 || header.version < 3 {",
  "        if policy.require_v3_cbor {",
  "            return Err(CodecError::DowngradeRejected(header.version));",
  "        }",
  "        return decode_legacy_v2(bytes);",
  "    }",
  "    decode_canonical_cbor(&bytes[HEADER_LEN..])",
  "}",
  "```",
].join("\n");

export const STREAMING_ASSISTANT_MARKDOWN = [
  "Executing the `apns_outbox_drain` suite to confirm HTTP `410 Unregistered` tokens transition straight to `terminal_410` while transient `503` responses back off exponentially.",
].join("\n");

export const RESOLVED_PERMISSION_ALLOW: Extract<RenderItem, { kind: "permission" }> = {
  kind: "permission",
  key: "perm-resolved-allow",
  requestId: "req-allow-1",
  requestKind: "permission",
  title: "Edit crates/cardea-proto/src/v3.rs · enforce strict v3 CBOR version tag",
  resolved: true,
  chosen: "allow_once",
  options: [
    { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
    { optionId: "reject_once", name: "Deny", kind: "reject_once" },
  ],
};

export const RESOLVED_PERMISSION_REJECT: Extract<RenderItem, { kind: "permission" }> = {
  kind: "permission",
  key: "perm-resolved-reject",
  requestId: "req-reject-1",
  requestKind: "permission",
  title: "wrangler d1 execute cardea-prod --remote --command \"DELETE FROM cardea_apns_badge_sync_outbox\"",
  resolved: true,
  chosen: "reject_once",
  options: [
    { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
    { optionId: "reject_once", name: "Deny", kind: "reject_once" },
  ],
};

export const PENDING_PERMISSION_EXEC: Extract<RenderItem, { kind: "permission" }> = {
  kind: "permission",
  key: "perm-pending-1",
  requestId: "req-pending-1",
  requestKind: "permission",
  title: "wrangler deploy --env staging --dry-run",
  resolved: false,
  chosen: null,
  options: [
    { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
    { optionId: "allow_always", name: "Always allow", kind: "allow_always" },
    { optionId: "reject_once", name: "Deny", kind: "reject_once" },
  ],
};

export const PENDING_QUESTION_SUBAGENT: Extract<RenderItem, { kind: "permission" }> = {
  kind: "permission",
  key: "perm-question-1",
  requestId: "req-q-1",
  requestKind: "question",
  subagent: "Protocol Auditor",
  title: "Mark HTTP 410 Unregistered APNs tokens terminal immediately or retry once after 60s?",
  resolved: false,
  chosen: null,
  options: [
    { optionId: "yes", name: "Mark terminal immediately", kind: "allow_once" },
    { optionId: "no", name: "Retry once after 60s", kind: "reject_once" },
  ],
};

export const EMPTY_STATE_CONTEXT: ConversationEmptyContext = {
  provider: "antigravity",
  project: "cardea",
  machine: "hawk",
  model: "Gemini 4 Neon",
  reasoning: "Max",
};

export const FORK1_SQL_TOOL: Extract<RenderItem, { kind: "tool" }> = {
  kind: "tool",
  key: "fork1-sql-read",
  id: "tc-fork-sql-1",
  toolName: "Bash",
  toolKind: "execute",
  title: "wrangler d1 execute cardea-prod --remote --command \"SELECT state, count(*) FROM cardea_apns_badge_sync_outbox GROUP BY state\"",
  status: "completed",
  rawInput: {
    command:
      "wrangler d1 execute cardea-prod --remote --command \"SELECT state, count(*) AS rows FROM cardea_apns_badge_sync_outbox GROUP BY state\"",
  },
  content: [
    {
      type: "text",
      text: "delivered:    18,420\npending:           3\nterminal_410:     14\nschema_version=14 · 0 prod/stg drift.",
    },
  ],
};
