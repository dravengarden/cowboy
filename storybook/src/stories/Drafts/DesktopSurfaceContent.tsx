import React, { useState } from "react";
import { useOpenDraft } from "./draftDocContext";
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
  DraftEditor,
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
  type DesktopSurfaceId,
  type PlanParagraph,
  type PromptTarget,
} from "./cockpitFixtures";
import type { InspectorPayload, ToolRenderItem } from "./DesktopToolInspectorModal";
import { ProviderThinkingIndicator } from "./RedesignedTranscriptParts";
import { RealTranscriptFeed } from "./RealTranscriptFeed";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { targetSessionId, sessionModel, latestAssistantReply } from "./desktopCockpitData";
import {
  COCKPIT_IDS,
  CODEC_FILE,
  type CockpitTranscriptCase,
} from "../../runtime/cockpitWireFixtures";
import { derive, type RenderItem } from "@cowboy/web/derive";
import { reviewFindings } from "@cowboy/web/managedCalls";
import { isDemoProvider } from "../../fixtures/providerFacts";
import { type TranscriptProviderId } from "./transcriptRichFixtures";

export interface DesktopSurfaceContentProps {
  activeT2: DesktopSurfaceId;
  promptTarget: PromptTarget;
  transcriptCase: CockpitTranscriptCase;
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
  const { snapshot, rootId, metas, mock, selectedCallId, selectCall } = useDesktopCockpitData();
  const [showPlanDiff, setShowPlanDiff] = useState(true);
  const [activeAnnId, setActiveAnnId] = useState("a1");
  const [draftTarget, setDraftTarget] = useState<PlanParagraph | null>(null);
  const [draftComment, setDraftComment] = useState("");

  const pendingAnnotations = annotations.filter((a) => a.status === "draft");
  const recipientName = metas[promptTarget].label;

  if (activeT2 === "draft") {
    return <OpenDraftSurface onNotify={onNotify} />;
  }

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
              <Text role="micro" tone="muted">
                Click any paragraph to comment
              </Text>
            </Stack>
          </Stack>
        }
        marginRail={
          <>
            <Text
              role="overline"
              tone="muted"
            >{`Annotations (${String(annotations.length)})`}</Text>
            {draftTarget ? (
              <Surface variant="elevated" radius="control" padding="sm">
                <Stack gap="xs">
                  <Text
                    role="micro"
                    tone="accent"
                    weight={650}
                  >{`Comment on ${draftTarget.section}`}</Text>
                  <Field
                    value={draftComment}
                    onChange={setDraftComment}
                    placeholder="Write Google-Docs style comment…"
                    multiline
                    rows={2}
                  />
                  <Stack direction="row" justify="flex-end" gap="xs">
                    <Action variant="ghost" onClick={() => setDraftTarget(null)}>
                      Cancel
                    </Action>
                    <Action
                      variant="primary"
                      onClick={() => {
                        if (!draftComment.trim()) return;
                        const created: DocAnnotation = {
                          id: mock.nextPreviewId("annotation"),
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
                  pendingAnnotations
                    .map((a, i) => `${String(i + 1)}. (${a.section}) ${a.comment}`)
                    .join("\n"),
              );
              onNotify(
                `Staged ${String(pendingAnnotations.length)} comments into ${recipientName}`,
              );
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
              Lasso Work Item · Updated 3m ago by Codex Astra Max · Independent of streaming
              transcript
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
                    <Text role="overline" tone={hasNote ? "accent" : "muted"}>
                      {p.section}
                    </Text>
                    {showPlanDiff && p.diff !== "unchanged" ? (
                      <StatusBadge
                        size="xs"
                        label={p.diff === "added" ? "+ v2" : "~ edited"}
                        tone={p.diff === "added" ? "success" : "warning"}
                      />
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
    const reply = latestAssistantReply(snapshot, rootId);
    const seq = reply?.key ?? "—";
    const text =
      reply?.chunks
        .map((chunk) => (chunk.type === "text" ? chunk.text : ""))
        .filter(Boolean)
        .join("\n\n") ?? "No assistant reply has been recorded.";
    return (
      <ReaderViewport
        header={
          <Stack direction="row" justify="space-between" align="center">
            <Stack direction="row" gap="sm" align="center">
              <StatusBadge label="Pop-out Reply Doc" tone="accent" />
              <Text
                role="mono"
                tone="secondary"
              >{`message_ref(${rootId}#${seq}) · Live transcript decoupled`}</Text>
            </Stack>
            <Action
              variant="secondary"
              onClick={() => onNotify(`Promoted reply #${seq} to persistent Draft / Canvas`)}
            >
              Save to Drafts
            </Action>
          </Stack>
        }
        footer={
          <ReviewTray
            pendingCount={1}
            targetLabel={recipientName}
            revisionTag={`seq #${seq}`}
            onSendComments={() => onStageCitation(`[Reply #${seq} · ${rootId}]\n${text}`)}
          />
        }
      >
        <Stack gap="md">
          <Text role="title" sx={{ fontFamily: UI_FONT_FAMILY.reading, fontSize: "1.22rem" }}>
            {`Reply #${seq} · ${metas.conv.label}`}
          </Text>
          <Text role="reading">{text}</Text>
        </Stack>
      </ReaderViewport>
    );
  }

  if (activeT2 === "conv") {
    const session = snapshot.sessions.find((s) => s.id === rootId)!;
    const timeline = snapshot.timelines.get(rootId) ?? [];
    return (
      <RealTranscriptFeed
        desktop
        activeCase={
          timeline.length ? transcriptCase : transcriptCase === "loading" ? "loading" : "empty"
        }
        providerId={isDemoProvider(session.provider) ? session.provider : providerId}
        emptyKind={emptyKind}
        isRunning={session.status === "busy"}
        desktopWire={{
          session,
          timeline,
          model: sessionModel(snapshot, session),
          calls: snapshot.managedCalls?.filter((c) => c.placement.parent_session_id === rootId),
        }}
        onContinue={(id, prompt) => mock.submitPreviewPrompt(id, prompt, false)}
        onInspect={onInspect}
        onOpenReplyDoc={onOpenReplyDoc}
        onOpenSideFork={() => onSelectT2("fork1")}
        onOpenDesktopCall={(id) => {
          selectCall(id);
          onSelectT2("call-astra");
        }}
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

  const renderProvenanceSeam = (
    icon: React.ReactNode,
    label: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => (
    <Box
      data-ui-provenance-seam="true"
      sx={{ display: "flex", alignItems: "center", gap: "10px", py: "2px", minWidth: 0 }}
    >
      <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
      <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
        {icon}
        <Text role="micro" tone="muted">
          {label}
        </Text>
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
    const meta = metas[activeT2];
    const sessionId = targetSessionId(activeT2, rootId);
    const session = snapshot.sessions.find((s) => s.id === sessionId);
    const workerRows = derive(snapshot.timelines.get(sessionId) ?? []);
    const workerMessages = workerRows.filter(
      (row): row is Extract<RenderItem, { kind: "message" }> => row.kind === "message",
    );
    const firstUser = workerMessages.find((row) => row.role === "user");
    const firstReply = workerMessages.find((row) => row.role === "assistant");
    const workerThought = workerRows.find((row) => row.kind === "thought");
    const workerTools = workerRows.filter((row): row is ToolRenderItem => row.kind === "tool");
    if (!session)
      return (
        <RealTranscriptFeed
          desktop
          activeCase="empty"
          providerId="codex"
          isRunning={false}
          onOpenRunConfig={onOpenRunConfig}
        />
      );
    const workerSent = workerMessages.filter((row) => row !== firstUser && row !== firstReply);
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
          origin={firstUser?.origin}
          chunks={firstUser?.chunks ?? []}
        />
        <ThoughtCard
          provider="codex"
          manifest={PROVIDER_MANIFESTS.codex}
          desktop
          streaming={session.status === "busy"}
          sections={workerThought?.kind === "thought" ? workerThought.sections : []}
        />
        {(() => {
          const workerTool = workerTools.at(-1);
          if (!workerTool) return null;
          return (
            <ToolCard
              item={workerTool}
              desktop
              selected={false}
              onOpen={() =>
                onInspect
                  ? onInspect({
                      kind: "tool",
                      tools: workerTools,
                      initialIndex: Math.max(0, workerTools.length - 1),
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
          chunks={firstReply?.chunks ?? []}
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
            <Text
              role="micro"
              tone="muted"
            >{`${meta.shortLabel} stopped · ready for next prompt`}</Text>
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
          </Box>
        )}
        {workerSent.map((m, idx) => (
          <MessageBubble
            key={m.key}
            role={m.role}
            provider="codex"
            desktop
            origin={m.origin}
            chunks={m.chunks}
          />
        ))}
      </Box>
    );
  }

  if (activeT2 === "fork1") {
    const forkMeta = metas.fork1;
    const rows = derive(snapshot.timelines.get(targetSessionId("fork1", rootId)) ?? []);
    const forkMessages = rows.filter(
      (row): row is Extract<RenderItem, { kind: "message" }> => row.kind === "message",
    );
    const firstUser = forkMessages.find((row) => row.role === "user");
    const firstReply = forkMessages.find((row) => row.role === "assistant");
    const forkThought = rows.find((row) => row.kind === "thought");
    const forkTools = rows.filter((row): row is ToolRenderItem => row.kind === "tool");
    const forkTool = forkTools.at(-1);
    if (!snapshot.sessions.some((s) => s.id === targetSessionId("fork1", rootId)))
      return (
        <RealTranscriptFeed
          desktop
          activeCase="empty"
          providerId="claude-code"
          isRunning={false}
          onOpenRunConfig={onOpenRunConfig}
        />
      );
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
          chunks={firstUser?.chunks ?? []}
        />
        <ThoughtCard
          provider="claude-code"
          manifest={PROVIDER_MANIFESTS.claudeCode}
          desktop
          streaming={false}
          sections={
            forkThought?.kind === "thought"
              ? forkThought.sections
              : ["Read-only local fixture database comparison."]
          }
        />
        {forkTool ? (
          <ToolCard
            item={forkTool}
            desktop
            selected={false}
            onOpen={() =>
              onInspect
                ? onInspect({
                    kind: "tool",
                    tools: forkTools,
                    initialIndex: Math.max(0, forkTools.length - 1),
                    provider: "claude-code",
                    sessionLabel: forkMeta.label,
                  })
                : onNotify("Inspected D1 outbox query output")
            }
          />
        ) : null}
        <MessageBubble
          role="assistant"
          provider="claude-code"
          desktop
          chunks={firstReply?.chunks ?? []}
        />
        {forkMessages
          .filter((m) => m !== firstUser && m !== firstReply)
          .map((m) => (
            <MessageBubble
              key={m.key}
              role={m.role}
              provider="claude-code"
              desktop
              origin={m.origin}
              chunks={m.chunks}
            />
          ))}
      </Box>
    );
  }

  if (activeT2 === "call-astra") {
    const call =
      snapshot.managedCalls?.find((c) => c.call_id === selectedCallId) ??
      snapshot.managedCalls?.[0];
    const findings = reviewFindings(call?.result?.structured) ?? [];
    return (
      <Box
        sx={{
          p: "14px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        {renderProvenanceSeam(
          <TerminalOutlined sx={{ fontSize: "0.84rem", color: tokens.text.muted }} />,
          call
            ? `Managed Call (Read-Only) · ${call.provider} · ${call.preset} · ${call.state}`
            : "No managed call in this scenario",
          "Back to Main",
          () => onSelectT2("conv"),
        )}
        <Surface variant="panel" radius="control" padding="md">
          <Stack gap="sm">
            <Stack direction="row" justify="space-between" align="center">
              <Text role="section">{call?.labels.task ?? "No managed review"}</Text>
              <StatusBadge
                label={
                  call?.state === "completed"
                    ? `Approved · ${findings.length} finding`
                    : (call?.state ?? "Not started")
                }
                tone={call?.state === "failed" ? "error" : "success"}
                dot
              />
            </Stack>
            <Text role="mono" tone="secondary" sx={{ whiteSpace: "pre-wrap" }}>
              {[
                call?.result?.text,
                ...findings.map((f) => `[${f.severity}] ${f.title} · ${f.location}\n${f.body}`),
              ]
                .filter(Boolean)
                .join("\n\n") ||
                call?.error?.detail ||
                "No review result yet."}
            </Text>
          </Stack>
        </Surface>
      </Box>
    );
  }

  if (activeT2 === "review") {
    const file = snapshot.codeFiles.get(CODEC_FILE);
    const diffLines = file
      ? file.diff
          .split("\n")
          .slice(4)
          .map((text, index) => ({
            n: 121 + index,
            kind: text.startsWith("+")
              ? ("add" as const)
              : text.startsWith("-")
                ? ("del" as const)
                : ("ctx" as const),
            text,
          }))
      : [];
    return (
      <Box sx={{ p: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="sm" align="center">
            <Text role="mono" weight={650}>
              crates/cardea-proto/src/v3.rs
            </Text>
            <StatusBadge
              label={file ? `+${file.additions} -${file.deletions}` : "No changes"}
              tone="success"
              mono
              size="xs"
            />
          </Stack>
          <Text role="micro" tone="muted">
            Click any diff line to quote into bound Prompt
          </Text>
        </Stack>
        <Surface
          variant="subtle"
          radius="control"
          sx={{ overflow: "hidden", fontFamily: UI_FONT_FAMILY.mono, fontSize: "0.78rem" }}
        >
          {diffLines.map((line) => (
            <ButtonBase
              key={line.n}
              onClick={() => {
                onStageCitation(
                  `[Code Review · crates/cardea-proto/src/v3.rs:L${String(line.n)}] ${line.text}`,
                );
                onNotify(`Quoted L${String(line.n)} into ${recipientName}`);
              }}
              sx={{
                display: "flex",
                width: "100%",
                justifyContent: "flex-start",
                gap: "12px",
                px: "12px",
                py: "5px",
                bgcolor:
                  line.kind === "add"
                    ? tokens.tones.success.bg
                    : line.kind === "del"
                      ? tokens.tones.error.bg
                      : "transparent",
                color:
                  line.kind === "add"
                    ? tokens.tones.success.fg
                    : line.kind === "del"
                      ? tokens.tones.error.fg
                      : tokens.text.secondary,
                "&:hover": { filter: "brightness(1.1)" },
              }}
            >
              <Box component="span" sx={{ width: "28px", opacity: 0.6, textAlign: "right" }}>
                {String(line.n)}
              </Box>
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
          <Row
            kind="kv"
            divided
            title="dev-iphone16pro-9a2f · iOS 26 (v3 CBOR)"
            trailing={<StatusBadge label="active · apns ok" tone="success" size="xs" />}
          />
          <Row
            kind="kv"
            divided
            title="dev-mba-m4-4c18 · macOS (Passkey step-up)"
            trailing={<StatusBadge label="active · v3" tone="accent" size="xs" />}
          />
          <Row
            kind="kv"
            title="dev-ipad-sim-03e1 · iOS Sim"
            trailing={<StatusBadge label="terminal_410" tone="warning" size="xs" />}
          />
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
          <StatusBadge
            label={browserCaptured ? "INPUT CAPTURED · OVH Chromium" : "LOCAL FOCUS · OVH Chromium"}
            tone={browserCaptured ? "warning" : "success"}
            dot
          />
          <Text role="caption" tone="muted">
            {browserCaptured
              ? "Space, j/k, Esc route straight to remote OS"
              : "Click Capture to type directly into remote browser"}
          </Text>
        </Stack>
        <Stack direction="row" gap="xs">
          <Action
            variant={browserCaptured ? "danger" : "primary"}
            shortcut={browserCaptured ? "⌘⇧Esc" : undefined}
            icon={<KeyboardOutlined sx={{ fontSize: "0.95rem" }} />}
            onClick={onToggleCapture}
          >
            {browserCaptured ? "Release input" : "Capture input"}
          </Action>
          <Action
            variant="secondary"
            shortcut="␣UZ"
            icon={
              zenMode ? (
                <FullscreenExitOutlined sx={{ fontSize: "0.95rem" }} />
              ) : (
                <FullscreenOutlined sx={{ fontSize: "0.95rem" }} />
              )
            }
            onClick={onToggleZen}
          >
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
          <Text role="caption" tone="muted">
            Trusted host release bar always remains outside remote pixels — even in Stage Zen.
          </Text>
        </Stack>
      </Surface>
    </Box>
  );
}

function OpenDraftSurface({ onNotify }: { onNotify: (msg: string) => void }): React.JSX.Element {
  const draft = useOpenDraft();
  if (!draft) return <Box />;
  return (
    <DraftEditor
      key={draft.id}
      title={draft.title}
      onTitleChange={draft.onTitleChange}
      body={draft.body}
      onBodyChange={draft.onBodyChange}
      status={draft.status}
      onCopyToSession={() => onNotify(`Copied "${draft.title}" to a session's Drafts`)}
      onHistory={() => onNotify("Opened recovery history")}
      onExport={() => onNotify(`Exported ${draft.title}`)}
    />
  );
}
