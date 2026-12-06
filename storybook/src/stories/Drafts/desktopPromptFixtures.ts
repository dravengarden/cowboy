/**
 * Prompt / Queue / Run-configuration fixture world for the v4 Desktop drafts.
 *
 * Commands are typed against ACP's `AvailableCommand` (what an agent advertises
 * in `available_commands_update`); attachments against the real composer
 * `Attachment`; queue rows extend the wire `WireQueued` record with the
 * client-side delivery state the Desktop draws (`DeliveryStatus`). Names,
 * presets and providers match the repository manifests; paths, questions and
 * readings are invented but coherent with the Cardea v3 cutover story.
 */
import type { AvailableCommand, ContentBlock } from "@cowboy/web/protocol";
import type { Attachment } from "@cowboy/web/attachments";
import type { DeliveryStatus } from "@cowboy/web/localFirstDelivery";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import type { DemoProviderId } from "../../fixtures/providerFacts";
import type { CacheImpactState } from "@cowboy/web/ui";
import type { PromptTarget } from "./cockpitFixtures";

// ---------------------------------------------------------------------------
// Slash commands & skills
// ---------------------------------------------------------------------------

export type SlashGroup = "command" | "skill" | "cowboy";

export interface SlashEntry extends AvailableCommand {
  readonly group: SlashGroup;
  /** Argument hint shown greyed after the chip (ACP `input.hint`). */
  readonly hint?: string | undefined;
  /** Skill revision — queued prompts lock the revision they were written against. */
  readonly revision?: string | undefined;
  /** Where the skill definition lives (tooltip / preview). */
  readonly source?: string | undefined;
  readonly lastUsedAt: number;
}

const min = 60_000;

/** Columbus skills installed for every Provider runtime on Hawk. */
const COLUMBUS_SKILLS: readonly SlashEntry[] = [
  {
    name: "hawk-routes",
    description: "Expose a loopback dev server at https://<name>.columbus.stormbird.xyz",
    group: "skill",
    hint: "<name> <port>",
    revision: "r14",
    source: "columbus/.agents/skills/hawk-routes/SKILL.md",
    lastUsedAt: DEMO_NOW - 42 * min,
  },
  {
    name: "chrome-debug-bridge",
    description: "Drive Hawk Chrome through chrome-devtools-mcp for screenshots and console",
    group: "skill",
    revision: "r9",
    source: "columbus/.agents/skills/chrome-debug-bridge/SKILL.md",
    lastUsedAt: DEMO_NOW - 3 * 60 * min,
  },
  {
    name: "clio",
    description: "Diagnose Columbus services from logs, traces and metrics offline",
    group: "skill",
    hint: "<service>",
    revision: "r6",
    source: "columbus/.agents/skills/clio/SKILL.md",
    lastUsedAt: DEMO_NOW - 26 * 60 * min,
  },
  {
    name: "victoria-logs",
    description: "Query VictoriaLogs with LogsQL (error rates per minute, live tail)",
    group: "skill",
    hint: "<LogsQL>",
    revision: "r11",
    source: "columbus/.agents/skills/victoria-logs/SKILL.md",
    lastUsedAt: DEMO_NOW - 18 * min,
  },
  {
    name: "prepare-delegation",
    description: "Turn a goal into a decision-complete plan split for other agents",
    group: "skill",
    revision: "r4",
    source: "columbus/.agents/skills/prepare-delegation/SKILL.md",
    lastUsedAt: DEMO_NOW - 2 * 24 * 60 * min,
  },
  {
    name: "dispatch-plan",
    description: "Hand each task of an approved plan to another Cowboy session",
    group: "skill",
    revision: "r7",
    source: "columbus/.agents/skills/dispatch-plan/SKILL.md",
    lastUsedAt: DEMO_NOW - 5 * 24 * 60 * min,
  },
];

/** Cowboy-owned commands: run by the client, available on every Provider. */
const COWBOY_COMMANDS: readonly SlashEntry[] = [
  {
    name: "btw",
    description: "Side question about this session — never enters the transcript",
    group: "cowboy",
    hint: "<question>",
    lastUsedAt: DEMO_NOW - 9 * min,
  },
  {
    name: "fork",
    description: "Fork into a side session with the same history (␣TF)",
    group: "cowboy",
    lastUsedAt: DEMO_NOW - 4 * 60 * min,
  },
  {
    name: "clear",
    description: "Reset: fresh context for the next message; settings and workspace kept",
    group: "cowboy",
    lastUsedAt: DEMO_NOW - 3 * 24 * 60 * min,
  },
  {
    name: "schedule",
    description: "Save as a draft that fires into the queue at a set time (␣H)",
    group: "cowboy",
    hint: "<when>",
    lastUsedAt: DEMO_NOW - 70 * min,
  },
];

const PROVIDER_COMMANDS: Record<DemoProviderId, readonly SlashEntry[]> = {
  "claude-code": [
    {
      name: "compact",
      description: "Summarise the conversation into a shorter context",
      group: "command",
      hint: "[focus]",
      lastUsedAt: DEMO_NOW - 55 * min,
    },
    {
      name: "review",
      description: "Review the current worktree diff",
      group: "command",
      lastUsedAt: DEMO_NOW - 12 * min,
    },
    {
      name: "security-review",
      description: "Security review of the pending changes on this branch",
      group: "command",
      lastUsedAt: DEMO_NOW - 2 * 24 * 60 * min,
    },
    {
      name: "context",
      description: "Show context usage by category",
      group: "command",
      lastUsedAt: DEMO_NOW - 6 * 60 * min,
    },
    {
      name: "memory",
      description: "Edit CLAUDE.md memory files",
      group: "command",
      lastUsedAt: DEMO_NOW - 8 * 24 * 60 * min,
    },
    {
      name: "pr-comments",
      description: "Fetch comments from the open GitHub pull request",
      group: "command",
      lastUsedAt: DEMO_NOW - 9 * 24 * 60 * min,
    },
  ],
  codex: [
    {
      name: "compact",
      description: "Summarise the conversation to free context",
      group: "command",
      lastUsedAt: DEMO_NOW - 80 * min,
    },
    {
      name: "review",
      description: "Review uncommitted changes against the base branch",
      group: "command",
      hint: "[base]",
      lastUsedAt: DEMO_NOW - 30 * min,
    },
    {
      name: "diff",
      description: "Show the git diff including untracked files",
      group: "command",
      lastUsedAt: DEMO_NOW - 15 * min,
    },
    {
      name: "status",
      description: "Session configuration and token usage",
      group: "command",
      lastUsedAt: DEMO_NOW - 4 * 60 * min,
    },
    {
      name: "mention",
      description: "Mention a file in the worktree",
      group: "command",
      hint: "<path>",
      lastUsedAt: DEMO_NOW - 2 * 60 * min,
    },
    {
      name: "init",
      description: "Create an AGENTS.md with instructions for Codex",
      group: "command",
      lastUsedAt: DEMO_NOW - 40 * 24 * 60 * min,
    },
  ],
  antigravity: [
    {
      name: "summarize",
      description: "Condense the conversation history into a summary",
      group: "command",
      lastUsedAt: DEMO_NOW - 95 * min,
    },
    {
      name: "plan",
      description: "Draft a step-by-step implementation plan",
      group: "command",
      lastUsedAt: DEMO_NOW - 22 * min,
    },
    {
      name: "review",
      description: "Inspect current worktree git diff",
      group: "command",
      lastUsedAt: DEMO_NOW - 13 * min,
    },
    {
      name: "verify",
      description: "Run typecheck, tests, and boundary checks",
      group: "command",
      lastUsedAt: DEMO_NOW - 7 * min,
    },
    {
      name: "stats",
      description: "Token, tool and latency statistics for this session",
      group: "command",
      lastUsedAt: DEMO_NOW - 3 * 24 * 60 * min,
    },
  ],
  grok: [
    {
      name: "compact",
      description: "Summarise the conversation",
      group: "command",
      lastUsedAt: DEMO_NOW - 3 * 60 * min,
    },
    {
      name: "tools",
      description: "List the tools this agent can call",
      group: "command",
      lastUsedAt: DEMO_NOW - 9 * 60 * min,
    },
  ],
  "deepseek-harness": [
    {
      name: "compact",
      description: "Summarise the conversation",
      group: "command",
      lastUsedAt: DEMO_NOW - 5 * 60 * min,
    },
    {
      name: "context",
      description: "Context window usage",
      group: "command",
      lastUsedAt: DEMO_NOW - 11 * 60 * min,
    },
  ],
};

export function slashEntriesFor(provider: DemoProviderId): readonly SlashEntry[] {
  return [...PROVIDER_COMMANDS[provider], ...COLUMBUS_SKILLS, ...COWBOY_COMMANDS];
}

/** Skill revisions published after the fixture's queued rows were written. */
export const SKILL_HEAD_REVISION: Readonly<Record<string, string>> = {
  "victoria-logs": "r12",
};

export const SLASH_GROUP_LABEL: Record<SlashGroup, string> = {
  command: "Commands",
  skill: "Skills",
  cowboy: "Cowboy",
};

// ---------------------------------------------------------------------------
// Reference files (␣F) — the session worktree
// ---------------------------------------------------------------------------

export interface WorktreeFile {
  readonly path: string;
  /** `M` modified, `A` added, `?` untracked, undefined clean. */
  readonly git?: "M" | "A" | "?" | undefined;
  readonly lines: number;
  readonly lastUsedAt: number;
}

export const CARDEA_WORKTREE_ROOT = "~/worktrees/cardea/feat/cardea-v3-outbox";

export const CARDEA_WORKTREE_FILES: readonly WorktreeFile[] = [
  { path: "crates/cardea-worker/src/outbox.rs", git: "M", lines: 612, lastUsedAt: DEMO_NOW - 2 * min },
  { path: "crates/cardea-worker/tests/apns_outbox_drain.rs", git: "M", lines: 288, lastUsedAt: DEMO_NOW - 6 * min },
  { path: "crates/cardea-worker/src/apns/client.rs", lines: 341, lastUsedAt: DEMO_NOW - 31 * min },
  { path: "crates/cardea-worker/src/apns/retry.rs", git: "M", lines: 156, lastUsedAt: DEMO_NOW - 14 * min },
  { path: "crates/cardea-proto/src/v3.rs", git: "M", lines: 904, lastUsedAt: DEMO_NOW - 48 * min },
  { path: "crates/cardea-proto/src/envelope.rs", lines: 377, lastUsedAt: DEMO_NOW - 3 * 60 * min },
  { path: "crates/cardea-proto/tests/v3_roundtrip.rs", git: "A", lines: 214, lastUsedAt: DEMO_NOW - 52 * min },
  { path: "crates/cardea-proto/fixtures/envelope_v2_legacy.bin", lines: 1, lastUsedAt: DEMO_NOW - 2 * 60 * min },
  { path: "crates/cardea-d1/migrations/0042_apns_badge_sync_outbox.sql", git: "A", lines: 38, lastUsedAt: DEMO_NOW - 25 * min },
  { path: "crates/cardea-d1/migrations/0041_device_registrations_state_idx.sql", lines: 12, lastUsedAt: DEMO_NOW - 26 * 60 * min },
  { path: "crates/cardea-d1/src/schema.rs", lines: 455, lastUsedAt: DEMO_NOW - 4 * 60 * min },
  { path: "apps/cardea-ios/Cardea/Approvals/ApprovalInboxView.swift", lines: 498, lastUsedAt: DEMO_NOW - 9 * 60 * min },
  { path: "apps/cardea-ios/Cardea/Approvals/PasskeyStepUpSheet.swift", lines: 221, lastUsedAt: DEMO_NOW - 10 * 60 * min },
  { path: "apps/cardea-ios/CardeaTests/PendingRegistrationTests.swift", lines: 176, lastUsedAt: DEMO_NOW - 11 * 60 * min },
  { path: "docs/architecture/v3-cutover/decision.md", git: "M", lines: 143, lastUsedAt: DEMO_NOW - 19 * min },
  { path: "docs/architecture/v3-cutover/fixtures/legacy-compatibility-matrix.md", lines: 88, lastUsedAt: DEMO_NOW - 35 * min },
  { path: "docs/runbooks/apns-cert-rotation.md", lines: 64, lastUsedAt: DEMO_NOW - 2 * 24 * 60 * min },
  { path: "deploy/wrangler.cardea-stg.toml", lines: 41, lastUsedAt: DEMO_NOW - 5 * 60 * min },
  { path: "deploy/wrangler.cardea-prod.toml", lines: 43, lastUsedAt: DEMO_NOW - 6 * 24 * 60 * min },
  { path: "justfile", lines: 97, lastUsedAt: DEMO_NOW - 70 * min },
  { path: "AGENTS.md", lines: 120, lastUsedAt: DEMO_NOW - 3 * 24 * 60 * min },
  { path: "scratch/outbox-explain.txt", git: "?", lines: 22, lastUsedAt: DEMO_NOW - 4 * min },
];

// ---------------------------------------------------------------------------
// Attachments (␣A) — recent captures plus clipboard paste
// ---------------------------------------------------------------------------

/** Deterministic inline thumbnail so previews render without network. */
export function mockImageDataUrl(label: string, hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100" viewBox="0 0 160 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${String(hue)} 55% 42%)"/><stop offset="1" stop-color="hsl(${String((hue + 40) % 360)} 60% 22%)"/></linearGradient></defs><rect width="160" height="100" fill="url(#g)"/><rect x="10" y="10" width="140" height="12" rx="3" fill="rgba(255,255,255,.28)"/><rect x="10" y="30" width="92" height="8" rx="3" fill="rgba(255,255,255,.2)"/><rect x="10" y="44" width="118" height="8" rx="3" fill="rgba(255,255,255,.16)"/><rect x="10" y="58" width="70" height="8" rx="3" fill="rgba(255,255,255,.16)"/><text x="10" y="90" font-family="monospace" font-size="9" fill="rgba(255,255,255,.75)">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function imageAttachment(id: string, name: string, hue: number): Attachment {
  const previewUrl = mockImageDataUrl(name.replace(/\.png$/, ""), hue);
  const block: ContentBlock = { type: "image", mimeType: "image/png", uri: previewUrl };
  return { id, name, mimeType: "image/png", isImage: true, previewUrl, block };
}

function fileAttachment(id: string, name: string, mimeType: string): Attachment {
  const block: ContentBlock = { type: "resource_link", uri: `file:///${name}`, name };
  return { id, name, mimeType, isImage: false, block };
}

export interface AttachmentSource {
  readonly attachment: Attachment;
  readonly origin: string;
  readonly sizeLabel: string;
  readonly lastUsedAt: number;
}

export const RECENT_ATTACHMENTS: readonly AttachmentSource[] = [
  {
    attachment: imageAttachment("att-ipad", "ipad-portrait-xl.png", 210),
    origin: "Hawk Chrome · iPad Pro 13 emulation",
    sizeLabel: "2048×2732 · 1.8 MB",
    lastUsedAt: DEMO_NOW - 5 * min,
  },
  {
    attachment: imageAttachment("att-iphone", "iphone-landscape-dynamic-type.png", 260),
    origin: "Simulator capture · falcon",
    sizeLabel: "2796×1290 · 1.2 MB",
    lastUsedAt: DEMO_NOW - 11 * min,
  },
  {
    attachment: imageAttachment("att-vlogs", "vlogs-cardea-worker-errors.png", 12),
    origin: "VictoriaLogs vmui · last 1h",
    sizeLabel: "1512×945 · 412 KB",
    lastUsedAt: DEMO_NOW - 23 * min,
  },
  {
    attachment: fileAttachment("att-har", "apns-410-trace.har", "application/json"),
    origin: "Hawk Chrome · network export",
    sizeLabel: "86 KB",
    lastUsedAt: DEMO_NOW - 41 * min,
  },
  {
    attachment: fileAttachment("att-explain", "d1-outbox-explain.txt", "text/plain"),
    origin: "wrangler d1 execute cardea-stg",
    sizeLabel: "3 KB",
    lastUsedAt: DEMO_NOW - 2 * 60 * min,
  },
];

/** A pasted clipboard image gets a synthesized name, as the real composer does. */
export function pastedImageAttachment(seq: number, previewUrl?: string): Attachment {
  const name = `pasted-image-${String(seq)}.png`;
  const url = previewUrl ?? mockImageDataUrl(`pasted ${String(seq)}`, 160 + seq * 37);
  return {
    id: `att-paste-${String(seq)}`,
    name,
    mimeType: "image/png",
    isImage: true,
    previewUrl: url,
    block: { type: "image", mimeType: "image/png", uri: url },
  };
}

// ---------------------------------------------------------------------------
// Queue rows — client delivery state over `WireQueued`
// ---------------------------------------------------------------------------

/** What the Desktop draws for one queued row. `held` is an owner hold that
 * auto-drain skips; `editing` is the edit lease while the row is open. */
export type QueueRowStatus = "queued" | "held" | "editing" | Extract<DeliveryStatus, "sending" | "failed">;

export interface QueueRowState {
  readonly status: QueueRowStatus;
  readonly failure?: string | undefined;
  readonly attempts?: number | undefined;
  /** Skill invocation locked at enqueue time. */
  readonly skill?: { readonly name: string; readonly revision: string } | undefined;
  readonly attachments?: readonly Attachment[] | undefined;
  readonly references?: readonly string[] | undefined;
}

/** Seeds keyed by the wire row slug (`<session>-q2` → `q2`). */
export const QUEUE_ROW_SEEDS: Readonly<Record<string, QueueRowState>> = {
  q2: { status: "held" },
  q3: {
    status: "failed",
    attempts: 2,
    failure: "Hub refused: worker restarted during delivery (2 of 3 attempts)",
  },
  q4: {
    status: "queued",
    skill: { name: "victoria-logs", revision: "r11" },
    attachments: [RECENT_ATTACHMENTS[2]!.attachment],
    references: ["crates/cardea-worker/src/outbox.rs"],
  },
};

export function queueRowSeed(id: string): QueueRowState {
  const slug = id.split("-").at(-1) ?? id;
  return QUEUE_ROW_SEEDS[slug] ?? { status: "queued" };
}

// ---------------------------------------------------------------------------
// Delivery picker (⌥↵) — production wording (DeliveryPicker.tsx)
// ---------------------------------------------------------------------------

export type DeliveryChoiceId = "steer" | "queue-first" | "queue-last" | "send-pause" | "wrap-up";

export interface DeliveryChoice {
  readonly id: DeliveryChoiceId;
  readonly key: string;
  readonly title: string;
  readonly detail: string;
}

export const DELIVERY_CHOICES: readonly DeliveryChoice[] = [
  { id: "steer", key: "S", title: "Steer", detail: "Joins the agent's follow-up now" },
  { id: "queue-first", key: "F", title: "Queue first", detail: "Runs when the current turn ends" },
  { id: "queue-last", key: "L", title: "Next turn", detail: "Queued behind everything waiting" },
  { id: "send-pause", key: "P", title: "Send & pause", detail: "Enqueue · current turn continues" },
  { id: "wrap-up", key: "W", title: "Wrap up & send next", detail: "Asks agent to finish current step, then sends next" },
];

// ---------------------------------------------------------------------------
// Schedule (␣H)
// ---------------------------------------------------------------------------

export interface SchedulePreset {
  readonly key: string;
  readonly label: string;
  readonly fireAtMs: number;
}

export const SCHEDULE_PRESETS: readonly SchedulePreset[] = [
  { key: "1", label: "In 30 min", fireAtMs: DEMO_NOW + 30 * min },
  { key: "2", label: "In 1 hour", fireAtMs: DEMO_NOW + 60 * min },
  { key: "3", label: "After staging", fireAtMs: Date.UTC(2026, 11, 3, 12, 0) },
  { key: "4", label: "Tomorrow AM", fireAtMs: Date.UTC(2026, 11, 4, 9, 0) },
];

export function utcClock(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

/** Parse `14:30`, `+2h`, `+45m` relative to the demo clock. */
export function parseScheduleInput(input: string): number | null {
  const t = input.trim().toLowerCase();
  const rel = /^\+(\d+)\s*(m|h)$/.exec(t);
  if (rel) return DEMO_NOW + Number(rel[1]) * (rel[2] === "h" ? 60 : 1) * min;
  const abs = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (abs) {
    const d = new Date(DEMO_NOW);
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Number(abs[1]), Number(abs[2]));
    return at > DEMO_NOW ? at : at + 24 * 60 * min;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Accounts (Run configuration · Account)
// ---------------------------------------------------------------------------

export interface DemoAccountChoice {
  readonly id: string;
  /** Account name (animal) — the brand leads in quota chrome, the name here. */
  readonly name: string;
  readonly plan: string;
  readonly brand: string;
  /** Harnesses that can run on this account without a Replace. */
  readonly harnesses: readonly DemoProviderId[];
  /** Model the session would run on after switching (when the family changes). */
  readonly modelAfter?: string | undefined;
}

export const DEMO_ACCOUNT_CHOICES: readonly DemoAccountChoice[] = [
  { id: "acc-claude-max", name: "Lark", plan: "Max 20x", brand: "Claude", harnesses: ["claude-code"] },
  { id: "acc-codex-pro", name: "Pika", plan: "Pro", brand: "OpenAI", harnesses: ["codex"] },
  { id: "acc-agy-primary", name: "Husky", plan: "Google AI Ultra", brand: "Gemini", harnesses: ["antigravity"] },
  { id: "acc-grok-premium", name: "Finch", plan: "SuperGrok", brand: "Grok", harnesses: ["grok"] },
  {
    id: "acc-deepseek-lab",
    name: "Kite",
    plan: "API",
    brand: "DeepSeek",
    // claude-deepseek / codex-deepseek plugins run these harnesses on DeepSeek.
    harnesses: ["deepseek-harness", "claude-code", "codex"],
    modelAfter: "Flash 4.1",
  },
];

// ---------------------------------------------------------------------------
// Delegation
// ---------------------------------------------------------------------------

export interface ExecutorPreset {
  readonly id: string;
  readonly label: string;
  readonly provider: DemoProviderId;
  /** Gated presets run only when the owner's own message requests them. */
  readonly gate?: "owner-request" | "explicit-user-request" | undefined;
}

export const EXECUTOR_PRESETS: readonly ExecutorPreset[] = [
  { id: "sol-6-2-medium", label: "Sol 6.2 · Medium", provider: "codex" },
  { id: "sol-6-2-max", label: "Sol 6.2 · Max", provider: "codex" },
  { id: "opus-high", label: "Opus · High", provider: "claude-code" },
  { id: "gemini-neon-high", label: "Neon 4 · High", provider: "antigravity" },
  { id: "deepseek-flash-max", label: "Flash · Max", provider: "deepseek-harness" },
  { id: "astra-max", label: "Astra · Max", provider: "codex", gate: "owner-request" },
  { id: "fable-max", label: "Fable · Max", provider: "claude-code", gate: "explicit-user-request" },
];

export interface DelegationSettings {
  readonly allow: boolean;
  readonly executor: string;
  readonly maxChildren: 1 | 2 | 4;
}

export const INITIAL_DELEGATION: DelegationSettings = {
  allow: true,
  executor: "sol-6-2-medium",
  maxChildren: 2,
};

/** A question a delegated child session is blocked on. */
export interface DelegatedInput {
  readonly id: string;
  readonly childTitle: string;
  readonly childPreset: string;
  readonly askedAgo: string;
  readonly question: string;
  readonly options: readonly string[];
}

export const DELEGATED_INPUTS: readonly DelegatedInput[] = [
  {
    id: "dq-1",
    childTitle: "apns-retry-jitter",
    childPreset: "Sol 6.2 · Medium",
    askedAgo: "4m",
    question:
      "Retry jitter for HTTP 429 from APNs: keep the existing ±20% full jitter, or switch to decorrelated jitter capped at 30 s?",
    options: ["Keep ±20% full jitter", "Decorrelated, cap 30 s", "Decorrelated, cap 60 s"],
  },
  {
    id: "dq-2",
    childTitle: "v3-envelope-spec",
    childPreset: "Opus · High",
    askedAgo: "11m",
    question:
      "The legacy v2 decoder accepts trailing bytes. Should v3 reject them (breaking two stale iOS builds) or log and ignore?",
    options: ["Reject (strict)", "Log and ignore until 2027-01"],
  },
];

// ---------------------------------------------------------------------------
// Prompt-cache state (L56) — what a cache-breaking change would throw away
// ---------------------------------------------------------------------------

export const SESSION_CACHE: Record<PromptTarget, CacheImpactState> = {
  conv: { state: "warm", cachedTokens: 304_000, warmFor: "4m", rewriteCost: "≈ $1.84" },
  "worker-m1": { state: "warm", cachedTokens: 186_000, warmFor: "2m", rewriteCost: "≈ $0.58" },
  "worker-m2a": { state: "unknown", cachedTokens: 92_000, rewriteCost: "≈ $0.29" },
  fork1: { state: "cold" },
};

export function cacheFactsLine(cache: CacheImpactState): string {
  if (cache.state === "cold") return "Prompt cache is cold · nothing to rebuild";
  const k = cache.cachedTokens ? `${String(Math.round(cache.cachedTokens / 1000))}k tokens cached` : null;
  return [k, cache.warmFor ? `warm for ${cache.warmFor}` : null, cache.rewriteCost ? `re-write ${cache.rewriteCost}` : null]
    .filter(Boolean)
    .join(" · ");
}
