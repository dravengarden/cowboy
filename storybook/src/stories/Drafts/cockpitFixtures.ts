import type { WireQueued } from "@cowboy/web/protocol";
import type { DocAnnotation, QuotaAccountReading } from "@cowboy/web/ui";

export const QUOTA_ACCOUNT_FIXTURES: readonly QuotaAccountReading[] = [
  {
    id: "husky",
    accountName: "Husky",
    groups: [
      {
        label: "Gemini",
        windows: [
          { windowLabel: "5h", remaining: 74, resetIn: "53m" },
          { windowLabel: "W", remaining: 23, resetIn: "5d3h" },
        ],
      },
      {
        label: "Claude/GPT",
        windows: [
          { windowLabel: "5h", remaining: 100 },
          { windowLabel: "W", remaining: 100 },
        ],
      },
    ],
  },
  {
    id: "lark",
    accountName: "Lark",
    summary: { windowLabel: "Weekly", remaining: 90, resetIn: "5d7h" },
  },
  {
    id: "pika",
    accountName: "Pika",
    summary: { windowLabel: "Weekly", remaining: 99, resetIn: "6d23h" },
  },
];

export const PICKER_FIXTURE_NOW = Date.UTC(2026, 11, 3, 7, 55, 0);

export interface PendingPromptItem {
  readonly id: string;
  readonly kind: "queued" | "draft";
  readonly text: string;
  readonly meta: string;
  /** Backing Controller record in the desktop wire fixture. */
  readonly wire?: WireQueued | undefined;
}

export const INITIAL_QUEUE_ITEMS: readonly PendingPromptItem[] = [
  {
    id: "q1",
    kind: "queued",
    text: "Verify APNs HTTP 410 Unregistered response marks `cardea_apns_badge_sync_outbox` rows `terminal_410` without retry loop.",
    meta: "Steer · queued 2m ago",
  },
  {
    id: "q2",
    kind: "queued",
    text: "Run `cargo clippy --workspace --all-targets -- -D warnings` before cutting the staging deploy.",
    meta: "Next turn",
  },
];

export const INITIAL_DRAFT_ITEMS: readonly PendingPromptItem[] = [
  {
    id: "d1",
    kind: "draft",
    text: "Draft follow-up: compare `cardea-prod` vs `cardea-stg` D1 index cardinality on `cardea_device_registrations(account_id, state)`.",
    meta: "Auto-saved · 6m ago",
  },
  {
    id: "d2",
    kind: "draft",
    text: "Scheduled check: verify `cardea-worker` VictoriaLogs error rate is 0 after midnight APNs cert rotation.",
    meta: "Scheduled · 08:00 UTC",
  },
];

export interface PlanStepItem {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
  readonly active?: boolean | undefined;
}

export const INITIAL_PLAN_STEPS: readonly PlanStepItem[] = [
  { id: "s1", label: "Define canonical v3 CBOR envelope framing in cardea-proto", done: true },
  { id: "s2", label: "Reject legacy v2 downgrade frames when strict mode is enabled", done: true },
  {
    id: "s3",
    label: "Prune HTTP 410 Unregistered tokens in APNs badge sync outbox",
    done: false,
    active: true,
  },
  {
    id: "s4",
    label: "Verify Passkey step-up & Mac isolated pending-registration quota",
    done: false,
  },
  { id: "s5", label: "Dry-run staging deploy & verify D1 prod/stg migration parity", done: false },
];

export const INITIAL_PLANS_BY_TARGET: Record<PromptTarget, readonly PlanStepItem[]> = {
  conv: INITIAL_PLAN_STEPS,
  "worker-m1": [
    { id: "m1-1", label: "Audit ApprovalInboxView.swift row density & badge spacing", done: true },
    { id: "m1-2", label: "Build Passkey step-up confirmation sheet for iOS 26", done: true },
    { id: "m1-3", label: "Align pending device registration counters with Mac quota", done: true },
    {
      id: "m1-4",
      label: "Pass xcodebuild snapshot tests on iPhone & iPad simulators",
      done: false,
      active: true,
    },
  ],
  "worker-m2a": [
    {
      id: "m2-1",
      label: "Define canonical builtin_v1 CBOR map ordering in cardea-proto",
      done: true,
    },
    {
      id: "m2-2",
      label: "Implement strict 0xCA03 header validation & trailing-byte check",
      done: true,
    },
    { id: "m2-3", label: "Reject 0xCA02 legacy downgrade frames under StrictV3", done: true },
    { id: "m2-4", label: "Run 128 fuzz round-trip vectors across v2/v3 decoders", done: true },
    {
      id: "m2-5",
      label: "Verify backward-compatibility matrix for legacy iOS clients",
      done: false,
      active: true,
    },
  ],
  fork1: [
    { id: "f1-1", label: "Compare cardea-prod vs cardea-stg D1 schema_version", done: true },
    {
      id: "f1-2",
      label: "Verify cardea_apns_badge_sync_outbox row state distribution",
      done: true,
    },
  ],
};

export const INITIAL_QUEUES_BY_TARGET: Record<PromptTarget, readonly PendingPromptItem[]> = {
  conv: INITIAL_QUEUE_ITEMS,
  "worker-m1": [
    {
      id: "q-m1-1",
      kind: "queued",
      text: "Capture iOS 26 dark/light Passkey step-up sheet snapshots after approval card merge.",
      meta: "Next turn · queued 4m ago",
    },
  ],
  "worker-m2a": [],
  fork1: [],
};

export const INITIAL_DRAFTS_BY_TARGET: Record<PromptTarget, readonly PendingPromptItem[]> = {
  conv: INITIAL_DRAFT_ITEMS,
  "worker-m1": [
    {
      id: "d-m1-1",
      kind: "draft",
      text: "Check VoiceOver rotor focus order on ApprovalInboxView pending device cards.",
      meta: "Auto-saved · 9m ago",
    },
  ],
  "worker-m2a": [
    {
      id: "d-m2-1",
      kind: "draft",
      text: "Add fuzz corpus seed for truncated 5-byte 0xCA03 headers in tests/v3_roundtrip.rs.",
      meta: "Auto-saved · 5m ago",
    },
  ],
  fork1: [
    {
      id: "d-f1-1",
      kind: "draft",
      text: "Inspect composite index selectivity on cardea_apns_badge_sync_outbox(state, next_attempt_at).",
      meta: "Auto-saved · 12m ago",
    },
  ],
};

export const INITIAL_CONTEXT_PCT_BY_TARGET: Record<PromptTarget, number> = {
  conv: 38,
  "worker-m1": 52,
  "worker-m2a": 41,
  fork1: 19,
};

export const INITIAL_RUNNING_BY_TARGET: Record<PromptTarget, boolean> = {
  conv: true,
  "worker-m1": true,
  "worker-m2a": true,
  fork1: false,
};

export const INITIAL_DELIVERY_BY_TARGET: Record<PromptTarget, "Steer" | "Queue"> = {
  conv: "Steer",
  "worker-m1": "Queue",
  "worker-m2a": "Steer",
  fork1: "Queue",
};

export type WorkStageLayout = "1" | "1x2" | "2x1" | "1+2" | "2x2";

export type DesktopSurfaceId =
  | "conv"
  | "worker-m1"
  | "worker-m2a"
  | "fork1"
  | "call-astra"
  | "plan"
  | "review"
  | "db-prod"
  | "db-stg"
  | "browser"
  | "draft"
  | "reply-doc";

export type PromptTarget = "conv" | "worker-m1" | "worker-m2a" | "fork1";

export interface WritableSessionMeta {
  readonly id: PromptTarget;
  readonly label: string;
  readonly shortLabel: string;
  readonly relation: "root" | "spawned" | "forked";
  readonly relationTag: string;
  readonly provider: string;
  readonly model: string;
  readonly host: string;
  readonly status: string;
  readonly running?: boolean | undefined;
  readonly tone: "accent" | "info" | "warning" | "success";
  readonly provenance: string;
}

export const WRITABLE_SESSION_META: Record<PromptTarget, WritableSessionMeta> = {
  conv: {
    id: "conv",
    label: "Main · cardea-v3-cutover",
    shortLabel: "Main",
    relation: "root",
    relationTag: "Root",
    provider: "antigravity",
    model: "Gemini 4 Neon",
    host: "OVH → Hawk · Husky",
    status: "Live",
    running: true,
    tone: "accent",
    provenance: "Root orchestrator session",
  },
  "worker-m1": {
    id: "worker-m1",
    label: "Cardea M1 · Native SwiftUI",
    shortLabel: "M1",
    relation: "spawned",
    relationTag: "Spawned",
    provider: "codex",
    model: "6.2 Sol Max",
    host: "OVH → Hawk · Pika",
    status: "Doing",
    running: true,
    tone: "info",
    provenance: "Spawned by Main · parent watching",
  },
  "worker-m2a": {
    id: "worker-m2a",
    label: "Cardea M2a · v3 Protocol",
    shortLabel: "M2a",
    relation: "spawned",
    relationTag: "Spawned",
    provider: "codex",
    model: "6.2 Sol Max",
    host: "OVH → Hawk · Pika",
    status: "Doing",
    running: true,
    tone: "info",
    provenance: "Spawned by Main · parent watching",
  },
  fork1: {
    id: "fork1",
    label: "Fork #1 · d1-outbox-audit",
    shortLabel: "Fork #1",
    relation: "forked",
    relationTag: "Fork",
    provider: "claude-code",
    model: "Opus 4.6",
    host: "OVH → Hawk · Lark",
    status: "Ready",
    tone: "warning",
    provenance: "Forked from Main @ seq #38",
  },
};

export function isWritableSurface(id: DesktopSurfaceId): id is PromptTarget {
  return id === "conv" || id === "worker-m1" || id === "worker-m2a" || id === "fork1";
}

export interface PlanParagraph {
  readonly id: string;
  readonly section: string;
  readonly diff: "unchanged" | "added" | "changed";
  readonly text: string;
}

export const INITIAL_PLAN_ANNOTATIONS: readonly DocAnnotation[] = [
  {
    id: "a1",
    section: "§2.1 Strict v3 Downgrade Guard",
    quote:
      "Reject legacy 0xCA02 magic headers and v2 JSON frames whenever CodecPolicy::StrictV3 is active.",
    comment:
      "Confirm iOS 26 build 412 and macOS build 98 both advertise v3 capability before flipping prod policy.",
    status: "draft",
  },
  {
    id: "a2",
    section: "§3.4 APNs 410 Outbox Pruning",
    quote:
      "Transition HTTP 410 Unregistered push responses directly to terminal_410 without scheduling backoff retries.",
    comment:
      "Keep an audit metric counter `cardea_apns_token_pruned_total` so revoked test devices remain observable in VictoriaMetrics.",
    status: "draft",
  },
];

export const PLAN_PARAGRAPHS: readonly PlanParagraph[] = [
  {
    id: "p1",
    section: "§1 Envelope Framing Contract",
    diff: "unchanged",
    text: "All Cardea v3 control envelopes carry a 6-byte deterministic header (`0xCA03`, version, flags, payload length) followed by canonical RFC 8949 CBOR with strictly sorted map keys and zero trailing bytes.",
  },
  {
    id: "p2",
    section: "§2.1 Strict v3 Downgrade Guard",
    diff: "added",
    text: "Reject legacy 0xCA02 magic headers and v2 JSON frames whenever CodecPolicy::StrictV3 is active so compromised transport intermediaries cannot downgrade Passkey approval signatures.",
  },
  {
    id: "p3",
    section: "§3.2 Mac Registration Quotas",
    diff: "changed",
    text: "macOS desktop enrollment follows the web 6-digit code + Passkey step-up flow without existing-device co-sign, bounded to 2 pending registrations per account and 1 per request_source independent of iOS slots.",
  },
  {
    id: "p4",
    section: "§3.4 APNs 410 Outbox Pruning",
    diff: "added",
    text: "Transition HTTP 410 Unregistered push responses directly to terminal_410 without scheduling backoff retries, while keeping transient 503 and timeout failures on bounded exponential backoff in `cardea_apns_badge_sync_outbox`.",
  },
];

export interface NavItemFixture {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: string | undefined;
  readonly tone?: "accent" | "warning" | "success" | "info" | "neutral" | undefined;
  readonly running?: boolean | undefined;
}

export const NAV_ITEMS_BY_VIEW: Record<string, readonly NavItemFixture[]> = {
  sessions: [
    {
      id: "ws-main",
      title: "cardea-v3-cutover",
      subtitle: "columbus/cardea · OVH → Hawk · Husky",
      badge: "2w · 1f",
      tone: "accent",
      running: true,
    },
    {
      id: "ws-auth",
      title: "passkey-stepup-policy",
      subtitle: "columbus/cardea · OVH → Hawk · Lark",
      badge: "Ready",
      tone: "success",
    },
    {
      id: "ws-sched",
      title: "apns-cert-monitor",
      subtitle: "columbus/cardea · OVH → Hawk · Husky",
      badge: "1 call",
      tone: "info",
      running: true,
    },
    {
      id: "ws-storm",
      title: "stormbird-ebpf-tuning",
      subtitle: "columbus · hawk · Pika",
      badge: "Idle",
      tone: "neutral",
    },
  ],
  drafts: [
    {
      id: "doc-spec",
      title: "v3-envelope-spec.md",
      subtitle: "Canvas · 4 annotations · synced",
      badge: "Canvas",
      tone: "accent",
    },
    {
      id: "doc-notes",
      title: "ovh-tailnet-notes.md",
      subtitle: "Draft · offline-ready · no Machine",
      badge: "Draft",
      tone: "neutral",
    },
  ],
  automations: [
    {
      id: "auto-news",
      title: "Daily Tech Brief → LiveView",
      subtitle: "08:00 UTC · last run succeeded",
      badge: "Active",
      tone: "success",
    },
    {
      id: "auto-hermes",
      title: "Hermes Alert Triage",
      subtitle: "Event trigger · 0 failing",
      badge: "Trigger",
      tone: "info",
    },
  ],
  remote: [
    {
      id: "rem-husky",
      title: "OVH Chromium · Husky",
      subtitle: "Isolated profile · idle hibernate 10m",
      badge: "Live",
      tone: "success",
    },
    {
      id: "rem-hawk",
      title: "Hawk Remote Desktop",
      subtitle: "Wayland VNC · future runtime port",
      badge: "Ready",
      tone: "neutral",
    },
  ],
  trash: [
    {
      id: "tr-1",
      title: "legacy-v2-json-shim",
      subtitle: "Session · 27d left · atomic restore",
      badge: "Restore",
      tone: "warning",
    },
    {
      id: "tr-2",
      title: "old-apns-sandbox-notes.md",
      subtitle: "Draft · 29d left · offline tombstone",
      badge: "Restore",
      tone: "neutral",
    },
  ],
};

/**
 * `draft` = a document you write (Obsidian-style editor);
 * `doc` = a Markdown document rendered for reading and annotation.
 */
export type WorkspaceItemKind = "session" | "draft" | "doc" | "remote" | "db";

export interface AttachedChildSession {
  readonly id: PromptTarget;
  readonly relation: "spawned" | "forked";
  readonly title: string;
  readonly subtitle: string;
  readonly badge: string;
  readonly tone: "info" | "warning" | "accent" | "success";
  readonly running?: boolean | undefined;
}

/** Icon vocabulary for row badges (mapped to glyphs by the sidebar). */
export type RowBadgeIcon =
  | "approval"
  | "question"
  | "interrupted"
  | "paused"
  | "background"
  | "update"
  | "schedule"
  | "context"
  | "workers"
  | "fork"
  | "armed"
  | "live"
  | "notes"
  | "offline";

/** One fact on a row's badge line (FOCUS.md "Row badge line"). */
export interface RowBadge {
  readonly id: string;
  /** Meaning in words — tooltip only, never drawn. */
  readonly label: string;
  /** Drawn number when the number is the data. */
  readonly count?: number | undefined;
  readonly tone?: "neutral" | "accent" | "info" | "success" | "warning" | "error" | undefined;
  readonly icon?: RowBadgeIcon | undefined;
  readonly hint?: string | undefined;
}

export interface WorkspaceItem {
  readonly id: string;
  readonly kind: WorkspaceItemKind;
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: string | undefined;
  readonly tone?: "accent" | "warning" | "success" | "info" | "neutral" | undefined;
  readonly running?: boolean | undefined;
  /** Facts for the optional third line, attention first. */
  readonly badges?: readonly RowBadge[] | undefined;
  /** Draft body used when copying a Workspace Draft onto a Session (Track 2 DnD). */
  readonly draftBody?: string | undefined;
  /** Optional attached in-session Forks & Spawned Workers (collapsed by default in Sidebar). */
  readonly attachedChildren?: readonly AttachedChildSession[] | undefined;
  /** Optional provenance subtitle when graduated from Attached → Standalone via Detach. */
  readonly provenance?: string | undefined;
}

export interface WorkspaceGroup {
  readonly id: string;
  readonly name: string;
  readonly binding: string;
  readonly items: readonly WorkspaceItem[];
}

export interface AutomationFixture {
  readonly id: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly title: string;
  readonly schedule: string;
  readonly status: string;
  readonly tone: "success" | "info";
}

export interface TrashItemFixture {
  readonly id: string;
  readonly kind: WorkspaceItemKind;
  readonly originalWorkspaceId: string;
  readonly originalWorkspaceName: string;
  readonly title: string;
  readonly meta: string;
}

export const INITIAL_WORKSPACES: readonly WorkspaceGroup[] = [
  {
    id: "ws-cowboy",
    name: "Cardea",
    binding: "columbus/cardea · hawk",
    items: [
      {
        id: "ws-main",
        kind: "session",
        title: "cardea-v3-cutover",
        subtitle: "OVH → Hawk · Husky",
        badge: "2w · 1f",
        tone: "accent",
        running: true,
        attachedChildren: [
          {
            id: "worker-m1",
            relation: "spawned",
            title: "Cardea M1 · Native SwiftUI",
            subtitle: "OVH → Hawk · Pika",
            badge: "Doing",
            tone: "info",
            running: true,
          },
          {
            id: "worker-m2a",
            relation: "spawned",
            title: "Cardea M2a · v3 Protocol",
            subtitle: "OVH → Hawk · Pika",
            badge: "Doing",
            tone: "info",
            running: true,
          },
          {
            id: "fork1",
            relation: "forked",
            title: "Fork #1 · d1-outbox-audit",
            subtitle: "Forked @ seq #38 · Lark",
            badge: "Fork",
            tone: "warning",
          },
        ],
      },
      {
        id: "ws-auth",
        kind: "session",
        title: "passkey-stepup-policy",
        subtitle: "OVH → Hawk · Lark",
        badge: "Ready",
        tone: "success",
      },
      {
        id: "doc-spec",
        kind: "doc",
        title: "v3-envelope-spec.md",
        subtitle: "Doc · synced",
        badge: "Doc",
        badges: [
          {
            id: "notes",
            label: "Review notes",
            count: 3,
            icon: "notes",
            hint: "3 notes on this canvas",
          },
        ],
        tone: "accent",
        draftBody:
          "Verify Cardea v3 CBOR header magic 0xCA03, downgrade rejection error codes, and APNs 410 outbox terminal states.",
      },
      {
        id: "rem-husky",
        kind: "remote",
        title: "OVH Chromium · Husky",
        subtitle: "Isolated browser",
        badge: "Live",
        badges: [
          {
            id: "live",
            label: "Live",
            tone: "success",
            icon: "live",
            hint: "Browser running on OVH",
          },
        ],
        tone: "success",
      },
      {
        id: "db-cowboy-prod",
        kind: "db",
        title: "D1 · cardea-prod",
        subtitle: "14 tables · production",
        badge: "ARMED",
        badges: [
          {
            id: "armed",
            label: "Armed",
            tone: "warning",
            icon: "armed",
            hint: "Writes enabled — confirm each statement",
          },
        ],
        tone: "warning",
      },
    ],
  },
  {
    id: "ws-garden",
    name: "Garden",
    binding: "draven-garden · hawk",
    items: [
      {
        id: "ws-garden-ui",
        kind: "session",
        title: "garden-typography-redesign",
        subtitle: "OVH → Hawk · Husky",
        badge: "Idle",
        tone: "neutral",
      },
      {
        id: "doc-book-spec",
        kind: "draft",
        title: "book-cover-spec.md",
        subtitle: "Draft · offline-ready",
        badge: "Doc",
        tone: "neutral",
        draftBody:
          "## Book cover spec\n\nOne visual system for every Garden book, playful like *Learn You a Haskell*.\n\n- **Canvas** 2:3, hand-drawn ink outline, paper texture\n- **Palette** mango primary, no purple\n- **Type** title in the display face, author small caps\n\n> Shelf view: covers sit on a wooden ledge; the last card is *All books*.\n\n### Open questions\n\n- [ ] Audio-book badge placement\n- [x] Spine text for narrow shelves",
      },
    ],
  },
  {
    id: "ws-stormbird",
    name: "Stormbird",
    binding: "stormbird · hawk",
    items: [
      {
        id: "ws-storm",
        kind: "session",
        title: "stormbird-ebpf-tuning",
        subtitle: "hawk · Pika",
        badge: "1 call",
        tone: "info",
        running: true,
      },
      {
        id: "rem-hawk",
        kind: "remote",
        title: "Hawk Remote Desktop",
        subtitle: "Wayland VNC · standby",
        badge: "Ready",
        tone: "neutral",
      },
    ],
  },
  {
    id: "ws-inbox",
    name: "Inbox",
    binding: "Unassigned · quick capture",
    items: [
      {
        id: "doc-notes",
        kind: "draft",
        title: "ovh-tailnet-notes.md",
        subtitle: "Draft · no Machine",
        badge: "Doc",
        tone: "neutral",
        draftBody:
          "## OVH tailnet notes\n\nStormbird **MagicDNS** answers `*.stormbird.xyz` only inside the overlay.\n\n1. OVH is runtime-only — never build there\n2. Use `access.sshAlias`, never a raw IP\n3. Headscale re-register ⇒ refresh the peer stable ID\n\n```bash\nssh ovh 'systemctl --user status cowboy-machine'\n```",
      },
    ],
  },
];

export const INITIAL_AUTOMATIONS: readonly AutomationFixture[] = [
  {
    id: "auto-news",
    workspaceId: "ws-garden",
    workspaceName: "Garden",
    title: "Daily Tech Brief → LiveView",
    schedule: "08:00 UTC · last run ok",
    status: "Active",
    tone: "success",
  },
  {
    id: "auto-hermes",
    workspaceId: "ws-cowboy",
    workspaceName: "Cardea",
    title: "APNs Outbox Drift Check",
    schedule: "Event trigger · 0 failing",
    status: "Trigger",
    tone: "info",
  },
];

export const INITIAL_TRASH_ITEMS: readonly TrashItemFixture[] = [
  {
    id: "tr-1",
    kind: "session",
    originalWorkspaceId: "ws-cowboy",
    originalWorkspaceName: "Cardea",
    title: "legacy-v2-json-shim",
    meta: "Session · 27d left · atomic",
  },
  {
    id: "tr-2",
    kind: "draft",
    originalWorkspaceId: "ws-inbox",
    originalWorkspaceName: "Inbox",
    title: "old-apns-sandbox-notes.md",
    meta: "Draft · 29d left · tombstone",
  },
  {
    id: "tr-3",
    kind: "session",
    originalWorkspaceId: "ws-stormbird",
    originalWorkspaceName: "Stormbird",
    title: "mtu-probe-experiment",
    meta: "Session · 24d left · atomic",
  },
];

export const REVIEW_DIFF_LINES = [
  {
    n: 121,
    kind: "ctx" as const,
    text: "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError> {",
  },
  { n: 122, kind: "ctx" as const, text: "    let header = EnvelopeHeader::parse(bytes)?;" },
  {
    n: 123,
    kind: "del" as const,
    text: "-   if header.version == 2 { return decode_legacy_v2(bytes); }",
  },
  { n: 124, kind: "add" as const, text: "+   if header.magic != MAGIC_V3 || header.version < 3 {" },
  {
    n: 125,
    kind: "add" as const,
    text: "+       if policy.require_v3_cbor { return Err(CodecError::DowngradeRejected(header.version)); }",
  },
  { n: 126, kind: "add" as const, text: "+       return decode_legacy_v2(bytes);" },
  { n: 127, kind: "add" as const, text: "+   }" },
  { n: 128, kind: "ctx" as const, text: "    decode_canonical_cbor(&bytes[HEADER_LEN..])" },
  { n: 129, kind: "ctx" as const, text: "}" },
];
