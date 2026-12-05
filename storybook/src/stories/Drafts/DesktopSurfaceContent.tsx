import React, { useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  KeyboardOutlined,
  LanguageOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import {
  MessageBubble,
  ThoughtCard,
  ToolCard,
  type ConversationEmptyKind,
} from "@cowboy/web/components";
import {
  Action,
  AnnotationCard,
  Field,
  Notice,
  ReaderViewport,
  ReviewTray,
  Row,
  Stack,
  StatusBadge,
  Surface,
  Tag,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
} from "@cowboy/web/ui";
import { PROVIDER_MANIFESTS } from "../../fixtures/providers";
import {
  PLAN_PARAGRAPHS,
  REVIEW_DIFF_LINES,
  WRITABLE_SESSION_META,
  type DesktopSurfaceId,
  type PlanParagraph,
  type PromptTarget,
} from "./cockpitFixtures";
import type { InspectorPayload, ToolRenderItem } from "./DesktopToolInspectorModal";
import { ProviderThinkingIndicator } from "./RedesignedTranscriptParts";
import { RealTranscriptFeed } from "./RealTranscriptFeed";
import {
  FORK1_SQL_TOOL,
  type TranscriptCaseId,
  type TranscriptProviderId,
} from "./transcriptRichFixtures";

export interface DesktopSurfaceContentProps {
  activeT2: DesktopSurfaceId;
  promptTarget: PromptTarget;
  transcriptCase: TranscriptCaseId;
  providerId: TranscriptProviderId;
  emptyKind: ConversationEmptyKind;
  annotations: readonly DocAnnotation[];
  onAddAnnotation: (ann: DocAnnotation) => void;
  onResolveAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  sentLog: readonly { target: PromptTarget; text: string }[];
  runningByTarget?: Readonly<Record<PromptTarget, boolean>> | undefined;
  browserCaptured: boolean;
  onToggleCapture: () => void;
  zenMode: boolean;
  onToggleZen: () => void;
  onSelectT2: (id: DesktopSurfaceId) => void;
  onInspect?: ((payload: InspectorPayload) => void) | undefined;
  onOpenReplyDoc: () => void;
  onOpenRunConfig: () => void;
  onStageCitation: (citation: string) => void;
  onNotify: (msg: string) => void;
}

export function DesktopSurfaceContent({
  activeT2,
  promptTarget,
  transcriptCase,
  providerId,
  emptyKind,
  annotations,
  onAddAnnotation,
  onResolveAnnotation,
  onRemoveAnnotation,
  sentLog,
  runningByTarget,
  browserCaptured,
  onToggleCapture,
  zenMode,
  onToggleZen,
  onSelectT2,
  onInspect,
  onOpenReplyDoc,
  onOpenRunConfig,
  onStageCitation,
  onNotify,
}: DesktopSurfaceContentProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [showPlanDiff, setShowPlanDiff] = useState(true);
  const [activeAnnId, setActiveAnnId] = useState("a1");
  const [draftTarget, setDraftTarget] = useState<PlanParagraph | null>(null);
  const [draftComment, setDraftComment] = useState("");

  const pendingAnnotations = annotations.filter((a) => a.status === "draft");
  const recipientName = WRITABLE_SESSION_META[promptTarget].label;

  if (activeT2 === "plan") {
    return (
      <ReaderViewport
        header={
          <Stack direction="row" justify="space-between" align="center" wrap>
            <Stack direction="row" gap="sm" align="center" wrap>
              <StatusBadge label="Lasso Artifact" tone="info" />
              <Text role="mono">work-items/active/cardea-v3/decision.md</Text>
              <StatusBadge label="v2 ↔ v1" tone="accent" mono size="xs" />
            </Stack>
            <Stack direction="row" gap="xs" align="center">
              <Tag
                label={showPlanDiff ? "Diff v1↔v2: ON" : "Diff v1↔v2: OFF"}
                selected={showPlanDiff}
                onClick={() => setShowPlanDiff((v) => !v)}
              />
              <Text role="micro" tone="muted">Click any paragraph to comment</Text>
            </Stack>
          </Stack>
        }
        marginRail={
          <>
            <Text role="overline" tone="muted">{`Annotations (${String(annotations.length)})`}</Text>
            {draftTarget ? (
              <Surface variant="elevated" radius="control" padding="sm">
                <Stack gap="xs">
                  <Text role="micro" tone="accent" weight={650}>{`Comment on ${draftTarget.section}`}</Text>
                  <Field value={draftComment} onChange={setDraftComment} placeholder="Write Google-Docs style comment…" multiline rows={2} />
                  <Stack direction="row" justify="flex-end" gap="xs">
                    <Action variant="ghost" onClick={() => setDraftTarget(null)}>Cancel</Action>
                    <Action
                      variant="primary"
                      onClick={() => {
                        if (!draftComment.trim()) return;
                        const created: DocAnnotation = {
                          id: `a-${String(Date.now())}`,
                          section: draftTarget.section,
                          quote: draftTarget.text.slice(0, 72),
                          comment: draftComment.trim(),
                          status: "draft",
                        };
                        onAddAnnotation(created);
                        setActiveAnnId(created.id);
                        setDraftComment("");
                        setDraftTarget(null);
                      }}
                    >
                      Add note
                    </Action>
                  </Stack>
                </Stack>
              </Surface>
            ) : null}
            {annotations.map((ann) => (
              <AnnotationCard
                key={ann.id}
                annotation={ann}
                active={ann.id === activeAnnId}
                onSelect={() => setActiveAnnId(ann.id)}
                onResolve={() => onResolveAnnotation(ann.id)}
                onRemove={() => onRemoveAnnotation(ann.id)}
              />
            ))}
          </>
        }
        footer={
          <ReviewTray
            pendingCount={pendingAnnotations.length}
            targetLabel={recipientName}
            revisionTag="sha256:a8f3c1"
            onSaveDraft={() => onNotify("Saved copy into Drafts / Canvas")}
            onSendComments={() => {
              onStageCitation(
                `[Plan Review · decision.md · ${String(pendingAnnotations.length)} comments]\n` +
                  pendingAnnotations.map((a, i) => `${String(i + 1)}. (${a.section}) ${a.comment}`).join("\n"),
              );
              onNotify(`Staged ${String(pendingAnnotations.length)} comments into ${recipientName}`);
            }}
            onApprove={() => onNotify("Approved Lasso artifact decision.md @ sha256:a8f3c1")}
          />
        }
      >
        <Stack gap="lg">
          <Stack gap="xs">
            <Text role="title" sx={{ fontSize: "1.3rem", fontFamily: UI_FONT_FAMILY.reading }}>
              Cardea v3 CBOR Protocol &amp; APNs Outbox Cutover
            </Text>
            <Text role="caption" tone="muted">
              Lasso Work Item · Updated 3m ago by Codex Astra Max · Independent of streaming transcript
            </Text>
          </Stack>
          {PLAN_PARAGRAPHS.map((p) => {
            const diffColor =
              showPlanDiff && p.diff === "added"
                ? tokens.tones.success.solid
                : showPlanDiff && p.diff === "changed"
                  ? tokens.tones.warning.solid
                  : "transparent";
            const hasNote = annotations.some((a) => a.section === p.section);
            return (
              <ButtonBase
                key={p.id}
                onClick={() => setDraftTarget(p)}
                sx={{
                  position: "relative",
                  display: "block",
                  textAlign: "left",
                  width: "100%",
                  pl: "14px",
                  pr: "10px",
                  py: "8px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: hasNote ? tokens.accent.focusFill : "transparent",
                  "&::before":
                    diffColor !== "transparent"
                      ? {
                          content: '""',
                          position: "absolute",
                          top: "10px",
                          bottom: "10px",
                          left: "4px",
                          width: "2px",
                          borderRadius: "99px",
                          bgcolor: diffColor,
                        }
                      : undefined,
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <Stack gap="xs">
                  <Stack direction="row" gap="xs" align="center">
                    <Text role="overline" tone={hasNote ? "accent" : "muted"}>{p.section}</Text>
                    {showPlanDiff && p.diff !== "unchanged" ? (
                      <StatusBadge size="xs" label={p.diff === "added" ? "+ v2" : "~ edited"} tone={p.diff === "added" ? "success" : "warning"} />
                    ) : null}
                  </Stack>
                  <Text role="reading">{p.text}</Text>
                </Stack>
              </ButtonBase>
            );
          })}
        </Stack>
      </ReaderViewport>
    );
  }

  if (activeT2 === "reply-doc") {
    return (
      <ReaderViewport
        header={
          <Stack direction="row" justify="space-between" align="center">
            <Stack direction="row" gap="sm" align="center">
              <StatusBadge label="Pop-out Reply Doc" tone="accent" />
              <Text role="mono" tone="secondary">message_ref(main#42) · Live transcript decoupled</Text>
            </Stack>
            <Action variant="secondary" onClick={() => onNotify("Promoted reply #42 to persistent Draft / Canvas")}>
              Save to Drafts
            </Action>
          </Stack>
        }
        footer={
          <ReviewTray
            pendingCount={1}
            targetLabel={recipientName}
            revisionTag="seq #42"
            onSendComments={() => onStageCitation("[Reply #42 comment] Confirm iOS build 412 advertises v3 CBOR before enabling StrictV3 in prod.")}
          />
        }
      >
        <Stack gap="md">
          <Text role="title" sx={{ fontFamily: UI_FONT_FAMILY.reading, fontSize: "1.22rem" }}>
            Cardea v3 Cutover Rollout Checklist (Popped Out from Main Transcript)
          </Text>
          <Text role="reading">
            Strict v3 CBOR framing reduces average envelope payload size by 55% and eliminates JSON
            downgrade ambiguity. Deploy `cardea-worker` to staging first, verify `cardea_apns_badge_sync_outbox`
            marks `410 Unregistered` tokens terminal, then cut production after confirming all active
            iOS and macOS clients negotiate `magic = 0xCA03`.
          </Text>
        </Stack>
      </ReaderViewport>
    );
  }

  if (activeT2 === "conv") {
    return (
      <RealTranscriptFeed
        desktop
        activeCase={transcriptCase}
        providerId={providerId}
        emptyKind={emptyKind}
        isRunning={runningByTarget?.conv ?? true}
        sentMessages={sentLog.filter((m) => m.target === "conv").map((m) => m.text)}
        onInspect={onInspect}
        onOpenReplyDoc={onOpenReplyDoc}
        onOpenSideFork={() => onSelectT2("fork1")}
        onOpenSideCall={() => onSelectT2("call-astra")}
        onOpenRunConfig={onOpenRunConfig}
        onNotify={onNotify}
      />
    );
  }

  const desktopBubbleRadiusSx = {
    "& .MuiPaper-root": {
      borderRadius: `${String(UI_RADIUS.control)}px`,
    },
  };

  const renderProvenanceSeam = (icon: React.ReactNode, label: string, actionLabel?: string, onAction?: () => void) => (
    <Box
      data-ui-provenance-seam="true"
      sx={{ display: "flex", alignItems: "center", gap: "10px", py: "2px", minWidth: 0 }}
    >
      <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
      <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
        {icon}
        <Text role="micro" tone="muted">{label}</Text>
        {actionLabel && onAction ? (
          <ButtonBase
            onClick={onAction}
            sx={{ fontSize: "0.68rem", fontWeight: 620, color: tokens.accent.main, px: "4px" }}
          >
            {actionLabel}
          </ButtonBase>
        ) : null}
      </Stack>
      <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
    </Box>
  );

  if (activeT2 === "worker-m1" || activeT2 === "worker-m2a") {
    const isM1 = activeT2 === "worker-m1";
    const meta = WRITABLE_SESSION_META[activeT2];
    const workerSent = sentLog.filter((m) => m.target === activeT2);
    return (
      <Box
        data-ui-worker-session={activeT2}
        sx={{
          p: "14px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          width: "100%",
          boxSizing: "border-box",
          ...desktopBubbleRadiusSx,
        }}
      >
        {renderProvenanceSeam(
          <TerminalOutlined sx={{ fontSize: "0.84rem", color: tokens.text.muted }} />,
          `${meta.provenance} · ${meta.provider} · ${meta.model} (${meta.host})`,
          "Open parent",
          () => onSelectT2("conv"),
        )}
        <MessageBubble
          role="user"
          provider="codex"
          desktop
          origin={{ actor: "agent", source: "session", provider: "antigravity" }}
          chunks={[
            {
              type: "text",
              text: isM1
                ? "Implement Cardea M1 native SwiftUI inbox redesign with calm dense rows, passkey step-up approval sheet, and zero layout jitter."
                : "Implement Cardea M2a v3 protocol envelope & builtin_v1 codec with strict round-trip validation and zero breaking changes to v2 clients.",
            },
          ]}
        />
        <ThoughtCard
          provider="codex"
          manifest={PROVIDER_MANIFESTS.codex}
          desktop
          streaming
          sections={
            isM1
              ? [
                  "Audited `ApprovalInboxView.swift` and extracted compact 2-line badge alignment for pending device registrations.",
                  "Running `xcodebuild test` snapshot assertions on iOS 26 simulator…",
                ]
              : [
                  "Defined canonical `builtin_v1` codec framing in `crates/cardea-proto/src/v3.rs` with deterministic CBOR field ordering.",
                  "Executing round-trip property tests across v2 fallback and v3 strict decoders…",
                ]
          }
        />
        {(() => {
          const workerTool: ToolRenderItem = {
            kind: "tool",
            key: `tool-${activeT2}`,
            id: `tc-${activeT2}`,
            toolName: "Bash",
            toolKind: "execute",
            title: isM1
              ? "swift test --filter ApprovalInboxTests"
              : "cargo test -p cardea-proto --test v3_roundtrip",
            status: "in_progress",
            rawInput: {
              command: isM1
                ? "swift test --filter ApprovalInboxTests"
                : "cargo test -p cardea-proto --test v3_roundtrip",
            },
            content: [
              {
                type: "text",
                text: isM1
                  ? "Test Suite 'ApprovalInboxTests' started...\nTest Case 'testPasskeyStepUpSheetDismissal' passed (0.14s).\nRunning 'testPendingDeviceBadgeAlignment'..."
                  : "running 6 tests\ntest cbor_canonical_ordering ... ok\ntest strict_v3_rejects_v2_downgrade ... ok\nrunning fuzz_envelope_roundtrip (128 vectors)...",
              },
            ],
          };
          return (
            <ToolCard
              item={workerTool}
              desktop
              selected={false}
              onOpen={() =>
                onInspect
                  ? onInspect({
                      kind: "tool",
                      tools: [workerTool],
                      initialIndex: 0,
                      provider: "codex",
                      sessionLabel: meta.label,
                    })
                  : onNotify(`Inspecting live tool output for ${meta.shortLabel}`)
              }
            />
          );
        })()}
        <MessageBubble
          role="assistant"
          provider="codex"
          desktop
          chunks={[
            {
              type: "text",
              text: isM1
                ? "**M1 Progress (3/4):** SwiftUI approval card density and Passkey step-up sheet are complete. Waiting for final simulator diff check before notifying parent session."
                : "**M2a Progress (4/5):** `builtin_v1` frame decoder passed 128 fuzz vectors; finishing backward-compatibility matrix for legacy iOS clients.",
            },
          ]}
        />
        {(runningByTarget?.[activeT2] ?? true) ? (
          <ProviderThinkingIndicator
            manifest={PROVIDER_MANIFESTS.codex}
            activityKey={`worker-${activeT2}`}
            initialElapsedSec={isM1 ? 22 : 11}
          />
        ) : (
          <Box
            data-ui-turn-stopped="true"
            sx={{ display: "flex", alignItems: "center", gap: "10px", py: "2px" }}
          >
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
            <Text role="micro" tone="muted">{`${meta.shortLabel} stopped · ready for next prompt`}</Text>
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
          </Box>
        )}
        {workerSent.map((m, idx) => (
          <MessageBubble
            key={idx}
            role="user"
            provider="codex"
            desktop
            chunks={[{ type: "text", text: m.text }]}
          />
        ))}
      </Box>
    );
  }

  if (activeT2 === "fork1") {
    const forkMeta = WRITABLE_SESSION_META.fork1;
    return (
      <Box
        data-ui-fork-session="fork1"
        sx={{
          p: "14px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          width: "100%",
          boxSizing: "border-box",
          ...desktopBubbleRadiusSx,
        }}
      >
        {renderProvenanceSeam(
          <CallSplitOutlined sx={{ fontSize: "0.84rem", color: tokens.text.muted }} />,
          `${forkMeta.provenance} · ${forkMeta.provider} · ${forkMeta.model} (${forkMeta.host})`,
          "Open source",
          () => onSelectT2("conv"),
        )}
        <MessageBubble
          role="user"
          provider="claude-code"
          desktop
          chunks={[
            {
              type: "text",
              text: "Audit `cardea-prod` vs `cardea-stg` `cardea_apns_badge_sync_outbox` row states in a read-only fork without polluting Main's context.",
            },
          ]}
        />
        <ThoughtCard
          provider="claude-code"
          manifest={PROVIDER_MANIFESTS.claudeCode}
          desktop
          streaming={false}
          sections={[
            "Forked from Main at seq #38 on isolated worktree `cardea/d1-outbox-audit`.",
            "Querying Cloudflare D1 `cardea-prod` and `cardea-stg` outbox tables read-only; no mutations authorized.",
          ]}
        />
        <ToolCard
          item={FORK1_SQL_TOOL}
          desktop
          selected={false}
          onOpen={() =>
            onInspect
              ? onInspect({
                  kind: "tool",
                  tools: [FORK1_SQL_TOOL],
                  initialIndex: 0,
                  provider: "claude-code",
                  sessionLabel: forkMeta.label,
                })
              : onNotify("Inspected D1 outbox query output")
          }
        />
        <MessageBubble
          role="assistant"
          provider="claude-code"
          desktop
          chunks={[
            {
              type: "text",
              text: "**`cardea-prod`** reports `18,420 delivered`, `3 pending`, and `14 terminal_410` rows across `schema_version = 14` with **0 drift** against **`cardea-stg`**. Safe to proceed with the v3 worker rollout.",
            },
          ]}
        />
        {sentLog.filter((m) => m.target === "fork1").map((m, idx) => (
          <MessageBubble
            key={idx}
            role="user"
            provider="claude-code"
            desktop
            chunks={[{ type: "text", text: m.text }]}
          />
        ))}
      </Box>
    );
  }

  if (activeT2 === "call-astra") {
    return (
      <Box sx={{ p: "14px", display: "flex", flexDirection: "column", gap: "12px", width: "100%", boxSizing: "border-box" }}>
        {renderProvenanceSeam(
          <TerminalOutlined sx={{ fontSize: "0.84rem", color: tokens.text.muted }} />,
          "Managed Call (Read-Only) · Codex Astra Max · Security Audit · Done",
          "Back to Main",
          () => onSelectT2("conv"),
        )}
        <Surface variant="panel" radius="control" padding="md">
          <Stack gap="sm">
            <Stack direction="row" justify="space-between" align="center">
              <Text role="section">Codex Astra Max · Cardea v3 Audit Verdict</Text>
              <StatusBadge label="Approved · 0 Critical" tone="success" dot />
            </Stack>
            <Text role="mono" tone="secondary" sx={{ whiteSpace: "pre-wrap" }}>
              {"1. StrictV3 correctly fails closed on 0xCA02 magic before invoking legacy v2 JSON parser.\n2. HTTP 410 Unregistered transitions outbox rows directly to terminal_410 without backoff amplification.\n3. Minor nit: emit Prometheus counter cardea_apns_token_pruned_total on terminal_410."}
            </Text>
          </Stack>
        </Surface>
      </Box>
    );
  }

  if (activeT2 === "review") {
    return (
      <Box sx={{ p: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="sm" align="center">
            <Text role="mono" weight={650}>crates/cardea-proto/src/v3.rs</Text>
            <StatusBadge label="+4 -1" tone="success" mono size="xs" />
          </Stack>
          <Text role="micro" tone="muted">Click any diff line to quote into bound Prompt</Text>
        </Stack>
        <Surface variant="subtle" radius="control" sx={{ overflow: "hidden", fontFamily: UI_FONT_FAMILY.mono, fontSize: "0.78rem" }}>
          {REVIEW_DIFF_LINES.map((line) => (
            <ButtonBase
              key={line.n}
              onClick={() => {
                onStageCitation(`[Code Review · crates/cardea-proto/src/v3.rs:L${String(line.n)}] ${line.text}`);
                onNotify(`Quoted L${String(line.n)} into ${recipientName}`);
              }}
              sx={{
                display: "flex",
                width: "100%",
                justifyContent: "flex-start",
                gap: "12px",
                px: "12px",
                py: "5px",
                bgcolor: line.kind === "add" ? tokens.tones.success.bg : line.kind === "del" ? tokens.tones.error.bg : "transparent",
                color: line.kind === "add" ? tokens.tones.success.fg : line.kind === "del" ? tokens.tones.error.fg : tokens.text.secondary,
                "&:hover": { filter: "brightness(1.1)" },
              }}
            >
              <Box component="span" sx={{ width: "28px", opacity: 0.6, textAlign: "right" }}>{String(line.n)}</Box>
              <Box component="span">{line.text}</Box>
            </ButtonBase>
          ))}
        </Surface>
      </Box>
    );
  }

  if (activeT2 === "db-prod" || activeT2 === "db-stg") {
    const isProd = activeT2 === "db-prod";
    return (
      <Box sx={{ p: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
        {isProd ? (
          <Notice tone="error" compact title="ARMED · cardea-prod D1 (Write Guard Active)">
            Reads are bounded to 250 rows; mutations require explicit ARM → FIRE confirmation.
          </Notice>
        ) : (
          <Notice tone="success" compact title="Read-Only · cardea-stg D1">
            Isolated staging D1 binding · schema_version = 14 · 0 drift against production.
          </Notice>
        )}
        <Surface variant="subtle" radius="control" padding="sm">
          <Text role="mono">{`SELECT device_id, platform, state FROM cardea_device_registrations WHERE env = '${isProd ? "prod" : "stg"}' ORDER BY updated_at DESC LIMIT 4;`}</Text>
        </Surface>
        <Surface variant="panel" radius="control">
          <Row kind="kv" divided title="dev-iphone16pro-9a2f · iOS 26 (v3 CBOR)" trailing={<StatusBadge label="active · apns ok" tone="success" size="xs" />} />
          <Row kind="kv" divided title="dev-mba-m4-4c18 · macOS (Passkey step-up)" trailing={<StatusBadge label="active · v3" tone="accent" size="xs" />} />
          <Row kind="kv" title="dev-ipad-sim-03e1 · iOS Sim" trailing={<StatusBadge label="terminal_410" tone="warning" size="xs" />} />
        </Surface>
      </Box>
    );
  }

  return (
    <Box sx={{ p: "14px", display: "flex", flexDirection: "column", gap: "10px", flex: 1 }}>
      <Surface
        variant="elevated"
        radius="control"
        padding="sm"
        sx={{
          borderColor: browserCaptured ? tokens.tones.warning.border : tokens.border.strong,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
        }}
      >
        <Stack direction="row" gap="sm" align="center">
          <StatusBadge label={browserCaptured ? "INPUT CAPTURED · OVH Chromium" : "LOCAL FOCUS · OVH Chromium"} tone={browserCaptured ? "warning" : "success"} dot />
          <Text role="caption" tone="muted">
            {browserCaptured ? "Space, j/k, Esc route straight to remote OS" : "Click Capture to type directly into remote browser"}
          </Text>
        </Stack>
        <Stack direction="row" gap="xs">
          <Action variant={browserCaptured ? "danger" : "primary"} shortcut={browserCaptured ? "⌘⇧Esc" : undefined} icon={<KeyboardOutlined sx={{ fontSize: "0.95rem" }} />} onClick={onToggleCapture}>
            {browserCaptured ? "Release input" : "Capture input"}
          </Action>
          <Action variant="secondary" shortcut="␣UZ" icon={zenMode ? <FullscreenExitOutlined sx={{ fontSize: "0.95rem" }} /> : <FullscreenOutlined sx={{ fontSize: "0.95rem" }} />} onClick={onToggleZen}>
            {zenMode ? "Exit Zen" : "Stage Zen"}
          </Action>
        </Stack>
      </Surface>
      <Surface
        variant="subtle"
        radius="control"
        sx={{
          flex: 1,
          minHeight: "260px",
          display: "grid",
          placeItems: "center",
          borderStyle: browserCaptured ? "solid" : "dashed",
          borderColor: browserCaptured ? tokens.tones.warning.solid : tokens.border.strong,
        }}
      >
        <Stack align="center" gap="sm">
          <LanguageOutlined sx={{ fontSize: "2.2rem", color: tokens.accent.main }} />
          <Text role="section">Isolated Remote Chromium Stream (OVH · Husky)</Text>
          <Text role="caption" tone="muted">Trusted host release bar always remains outside remote pixels — even in Stage Zen.</Text>
        </Stack>
      </Surface>
    </Box>
  );
}
