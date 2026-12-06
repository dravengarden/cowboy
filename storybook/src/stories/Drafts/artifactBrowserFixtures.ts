// Fixture world for the artifact browser (docs/design/artifact-browser.md,
// requirement L75): the Lasso work item `work-items/active/cardea-v3/` as a
// directory — typed `item.ts` metadata, the one Markdown artifact and an
// `evidence/` folder of screenshots, a JSON receipt, a log, a patch and one
// binary capture. Images reuse the iPhone inbox snapshots from the transcript
// widget fixture so the cockpit shows the same evidence everywhere.

import type { DocAnnotation } from "@cowboy/web/ui";
import { PLAN_PARAGRAPHS, type PlanParagraph } from "./cockpitFixtures";
import { STAGING_DRY_RUN_WIDGET, type LightboxImage } from "./DesktopWidgets";
import type { Node as WidgetNode } from "../../../../contracts/widget-v1";

export type ArtifactFileKind =
  | "markdown"
  | "metadata"
  | "image"
  | "json"
  | "log"
  | "patch"
  | "code"
  | "binary";

/** `item.ts` as Lasso work-item v3 metadata (`defineWorkspaceWorkItem`). */
export interface WorkItemMeta {
  readonly version: number;
  readonly id: string;
  readonly title: string;
  readonly projects: readonly string[];
  readonly recipe: string;
  readonly created: string;
}

export interface ArtifactFile {
  /** Path relative to the artifact directory, `/`-separated (`evidence/dry-run.json`). */
  readonly path: string;
  readonly kind: ArtifactFileKind;
  readonly bytes: number;
  /** Muted reading shown on the row: line count, image size, entry count. */
  readonly reading: string;
  readonly mime: string;
  readonly text?: string | undefined;
  readonly image?:
    | (LightboxImage & { readonly width: number; readonly height: number })
    | undefined;
  readonly paragraphs?: readonly PlanParagraph[] | undefined;
  /** Changed since the reader last opened it (`●`). */
  readonly changed?: boolean | undefined;
  /** The file disappeared from the directory; its notes stay, marked orphaned. */
  readonly missing?: boolean | undefined;
}

export interface ArtifactDirectory {
  /** Repository-relative directory, trailing slash included. */
  readonly root: string;
  readonly meta: WorkItemMeta;
  readonly revision: string;
  readonly lastWriter: string;
  readonly lastWriteAge: string;
  readonly files: readonly ArtifactFile[];
}

/** A review note on one file of the artifact; `section` is the anchor inside it. */
export interface ArtifactNote extends DocAnnotation {
  readonly file: string;
}

export const CARDEA_META: WorkItemMeta = {
  version: 3,
  id: "cardea-v3",
  title: "Cardea v3 cutover",
  projects: ["cowboy", "cardea"],
  recipe: "decision",
  created: "2026-12-02T09:41:07Z",
};

export function itemTsSource(meta: WorkItemMeta): string {
  return [
    'import { defineWorkspaceWorkItem } from "../../dsl.ts";',
    "",
    "export const item = defineWorkspaceWorkItem({",
    `    version: ${String(meta.version)},`,
    `    id: ${JSON.stringify(meta.id)},`,
    `    title: ${JSON.stringify(meta.title)},`,
    `    projects: [${meta.projects.map((p) => JSON.stringify(p)).join(", ")}],`,
    `    recipe: ${JSON.stringify(meta.recipe)},`,
    `    created: ${JSON.stringify(meta.created)},`,
    "});",
    "",
  ].join("\n");
}

function markdownOf(title: string, paragraphs: readonly PlanParagraph[]): string {
  return [`# ${title}`, ...paragraphs.flatMap((p) => [`## ${p.section}`, p.text])].join("\n\n");
}

function galleryImages(): LightboxImage[] {
  const out: LightboxImage[] = [];
  const walk = (node: WidgetNode): void => {
    if (node.type === "gallery")
      for (const im of node.images)
        if (im.src.kind === "artifact")
          out.push({ src: im.src.url, alt: im.alt, caption: im.caption });
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(STAGING_DRY_RUN_WIDGET.root);
  return out;
}

const IMAGES = galleryImages();

export const DRY_RUN_JSON = {
  schema: "cardea.dry-run/1",
  command: "wrangler deploy --env staging --dry-run --outdir dist",
  worktree: { branch: "feat/cardea-v3-outbox", head: "3b66c29f" },
  target: { account: "cardea-stg", d1: "cardea-stg-db", workers: ["cardea-edge", "cardea-worker"] },
  checks: [
    { id: "migration", title: "D1 migration 0014 (plan only)", status: "passed", statements: 3 },
    {
      id: "worker",
      title: "Worker bundle size and bindings",
      status: "passed",
      bundleKiB: 412.6,
      limitKiB: 1024,
    },
    {
      id: "strict",
      title: "Strict v3 flag preview",
      status: "warning",
      legacyFixtures: 24,
      rejected: 2,
      rejectedClients: ["ios-25.3 build 388", "macos 14 build 77"],
    },
  ],
  outbox: {
    rowsTouched: 4,
    terminal410: 1,
    pending: 2,
    delivered: 1,
    metric: "cardea_apns_token_pruned_total",
  },
  startedAt: "2026-12-06T08:12:03Z",
  durationMs: 18342,
  approvedBy: null,
};

const DRY_RUN_TEXT = `${JSON.stringify(DRY_RUN_JSON, null, 2)}\n`;

export const OUTBOX_LOG_LINES: readonly string[] = [
  "2026-12-06T08:12:03.114Z INFO  outbox drain start batch=17 env=staging",
  "2026-12-06T08:12:03.120Z INFO  lease acquired worker=cardea-worker#2 ttl=30s",
  "2026-12-06T08:12:03.188Z DEBUG fetch rows status=pending limit=64 -> 4",
  "2026-12-06T08:12:03.201Z INFO  push device=dev-iphone16pro-9a2f topic=xyz.stormbird.cowboy attempt=1",
  "2026-12-06T08:12:03.476Z INFO  apns 200 device=dev-iphone16pro-9a2f apns-id=8F1C…2A",
  "2026-12-06T08:12:03.477Z INFO  row delivered device=dev-iphone16pro-9a2f",
  "2026-12-06T08:12:03.480Z INFO  push device=dev-ipad-sim-03e1 topic=xyz.stormbird.cowboy attempt=1",
  "2026-12-06T08:12:03.731Z WARN  apns 410 Unregistered device=dev-ipad-sim-03e1 timestamp=1796280113",
  "2026-12-06T08:12:03.732Z INFO  terminal_410 device=dev-ipad-sim-03e1 (no backoff scheduled)",
  "2026-12-06T08:12:03.733Z INFO  metric cardea_apns_token_pruned_total += 1",
  "2026-12-06T08:12:03.735Z INFO  push device=dev-mba-m4-4c18 topic=xyz.stormbird.cowboy attempt=3",
  "2026-12-06T08:12:04.902Z ERROR apns 503 ServiceUnavailable device=dev-mba-m4-4c18 retry-after=60",
  "2026-12-06T08:12:04.903Z INFO  backoff device=dev-mba-m4-4c18 next=2026-12-06T08:13:04Z",
  "2026-12-06T08:12:04.905Z INFO  push device=dev-iphone15-77b0 topic=xyz.stormbird.cowboy attempt=2",
  "2026-12-06T08:12:05.118Z WARN  apns 429 TooManyRequests device=dev-iphone15-77b0",
  "2026-12-06T08:12:05.119Z INFO  backoff device=dev-iphone15-77b0 next=2026-12-06T08:12:35Z",
  "2026-12-06T08:12:05.121Z INFO  drain done delivered=1 terminal_410=1 pending=2 in 2007ms",
  "2026-12-06T08:12:05.122Z INFO  lease released worker=cardea-worker#2",
  "2026-12-06T08:12:35.004Z INFO  outbox drain start batch=18 env=staging",
  "2026-12-06T08:12:35.010Z INFO  lease acquired worker=cardea-worker#1 ttl=30s",
  "2026-12-06T08:12:35.071Z DEBUG fetch rows status=pending limit=64 -> 1",
  "2026-12-06T08:12:35.080Z INFO  push device=dev-iphone15-77b0 topic=xyz.stormbird.cowboy attempt=3",
  "2026-12-06T08:12:35.311Z INFO  apns 200 device=dev-iphone15-77b0 apns-id=11B0…E9",
  "2026-12-06T08:12:35.312Z INFO  row delivered device=dev-iphone15-77b0",
  "2026-12-06T08:12:35.313Z INFO  drain done delivered=1 terminal_410=0 pending=1 in 309ms",
  "2026-12-06T08:12:35.314Z INFO  lease released worker=cardea-worker#1",
];

/** Lines the agent appends while the artifact is open (LiveWrite story). */
export const OUTBOX_LOG_LIVE_LINES: readonly string[] = [
  "2026-12-06T08:13:04.002Z INFO  outbox drain start batch=19 env=staging",
  "2026-12-06T08:13:04.009Z INFO  lease acquired worker=cardea-worker#2 ttl=30s",
  "2026-12-06T08:13:04.066Z DEBUG fetch rows status=pending limit=64 -> 1",
  "2026-12-06T08:13:04.074Z INFO  push device=dev-mba-m4-4c18 topic=xyz.stormbird.cowboy attempt=4",
  "2026-12-06T08:13:04.391Z INFO  apns 200 device=dev-mba-m4-4c18 apns-id=C3D9…07",
  "2026-12-06T08:13:04.392Z INFO  row delivered device=dev-mba-m4-4c18",
  "2026-12-06T08:13:04.393Z INFO  drain done delivered=1 terminal_410=0 pending=0 in 391ms",
  "2026-12-06T08:13:04.394Z INFO  lease released worker=cardea-worker#2",
];

export const CODEC_PATCH = [
  "diff --git a/crates/cardea-proto/src/v3.rs b/crates/cardea-proto/src/v3.rs",
  "--- a/crates/cardea-proto/src/v3.rs",
  "+++ b/crates/cardea-proto/src/v3.rs",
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
  "",
].join("\n");

function lines(text: string): string {
  const n = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  return `${String(n)} lines`;
}

function textFile(
  path: string,
  kind: ArtifactFileKind,
  mime: string,
  text: string,
  extra: Partial<ArtifactFile> = {},
): ArtifactFile {
  const bytes = new TextEncoder().encode(text).length;
  return { path, kind, mime, text, bytes, reading: lines(text), ...extra };
}

function imageFile(
  path: string,
  image: LightboxImage,
  extra: Partial<ArtifactFile> = {},
): ArtifactFile {
  const bytes = Math.round(image.src.length * 0.74);
  return {
    path,
    kind: "image",
    mime: "image/png",
    bytes,
    reading: "180×320",
    image: { ...image, width: 180, height: 320 },
    ...extra,
  };
}

const DECISION_TITLE = "Cardea v3 CBOR Protocol & APNs Outbox Cutover";

export const CARDEA_ARTIFACT: ArtifactDirectory = {
  root: "work-items/active/cardea-v3/",
  meta: CARDEA_META,
  revision: "sha256:a8f3c1",
  lastWriter: "Codex",
  lastWriteAge: "3m ago",
  files: [
    textFile(
      "decision.md",
      "markdown",
      "text/markdown",
      markdownOf(DECISION_TITLE, PLAN_PARAGRAPHS),
      {
        paragraphs: PLAN_PARAGRAPHS,
        changed: true,
      },
    ),
    textFile("item.ts", "metadata", "text/typescript", itemTsSource(CARDEA_META), {
      reading: "metadata",
    }),
    ...(IMAGES[0] ? [imageFile("evidence/ios-inbox-light.png", IMAGES[0])] : []),
    ...(IMAGES[1] ? [imageFile("evidence/ios-inbox-dark.png", IMAGES[1])] : []),
    textFile("evidence/dry-run.json", "json", "application/json", DRY_RUN_TEXT),
    textFile("evidence/outbox-410.log", "log", "text/plain", `${OUTBOX_LOG_LINES.join("\n")}\n`, {
      changed: true,
    }),
    textFile("evidence/codec.patch", "patch", "text/x-diff", CODEC_PATCH),
    {
      path: "evidence/apns-staging.pcapng",
      kind: "binary",
      mime: "application/vnd.tcpdump.pcap",
      bytes: 184_320,
      reading: "180.0 KB",
    },
  ],
};

export const DECISION_DOC = {
  title: DECISION_TITLE,
  subtitle: "Lasso work item · decision · updated 3m ago by Codex",
};

/** Notes on the non-Markdown evidence; Markdown notes come from the doc review. */
export const INITIAL_EVIDENCE_NOTES: readonly ArtifactNote[] = [
  {
    id: "n-json-1",
    file: "evidence/dry-run.json",
    section: "$.checks[2].rejectedClients",
    quote: '["ios-25.3 build 388", "macos 14 build 77"]',
    comment: "Both are internal test builds — confirm they can be retired before strict mode.",
    status: "draft",
  },
];
