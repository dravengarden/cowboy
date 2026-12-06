import React, { useState } from "react";
import { useOpenDraft } from "./draftDocContext";
import { PlanArtifactSurface } from "./DesktopArtifactBrowser";
import { DesktopCodeReview } from "./DesktopCodeReview";
import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  KeyboardOutlined,
  LanguageOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import { type ConversationEmptyKind } from "@cowboy/web/components";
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
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import {
  type DesktopSurfaceId,
  type PlanParagraph,
  type PromptTarget,
} from "./cockpitFixtures";
import type { InspectorPayload } from "./DesktopToolInspectorModal";
import { RealTranscriptFeed } from "./RealTranscriptFeed";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { targetSessionId, sessionModel, latestAssistantReply } from "./desktopCockpitData";
import {
  COCKPIT_IDS,
  CODEC_FILE,
  type CockpitTranscriptCase,
} from "../../runtime/cockpitWireFixtures";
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
  onOpenReplyDoc: (key?: string) => void;
  /** The message the reply Doc shows (the reader's selection); latest when absent. */
  replyDocKey?: string | null | undefined;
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
  replyDocKey,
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

  const recipientName = metas[promptTarget].label;

  if (activeT2 === "draft") {
    return <OpenDraftSurface onNotify={onNotify} />;
  }

  if (activeT2 === "plan") {
    return (
      // L75: the Plan tab opens the artifact directory, not one Markdown page.
      <PlanArtifactSurface
        annotations={annotations}
        targetLabel={recipientName}
        onAddAnnotation={onAddAnnotation}
        onResolveAnnotation={onResolveAnnotation}
        onRemoveAnnotation={onRemoveAnnotation}
        newId={() => mock.nextPreviewId("annotation")}
        onStageText={onStageCitation}
        onNotify={onNotify}
        onApprove={() => onNotify("Approved decision.md @ sha256:a8f3c1")}
      />
    );
  }

  if (activeT2 === "reply-doc") {
    const reply = latestAssistantReply(snapshot, rootId, replyDocKey);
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
          <Text role="title" sx={{ fontFamily: UI_FONT_FAMILY.reading, fontSize: UI_TYPE["2xl"] }}>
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

  const renderProvenanceSeam = (
    icon: React.ReactNode,
    label: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => (
    <Box
      data-ui-provenance-seam="true"
      sx={{ display: "flex", alignItems: "center", gap: uiSize(10), py: "2px", minWidth: 0 }}
    >
      <Box sx={{ flex: "1 1 0", minWidth: uiSize(8), height: "1px", bgcolor: tokens.border.subtle }} />
      {/* The label truncates before the action ever clips (narrow panes). */}
      <Stack direction="row" gap="xs" align="center" sx={{ flex: "0 1 auto", minWidth: 0 }}>
        {icon}
        <Text role="micro" tone="muted" truncate sx={{ minWidth: 0 }}>
          {label}
        </Text>
        {actionLabel && onAction ? (
          <ButtonBase
            onClick={onAction}
            sx={{
              flexShrink: 0,
              fontSize: UI_TYPE.xs,
              fontWeight: 620,
              color: tokens.accent.main,
              px: uiSize(4),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              "&:focus-visible": { outline: `1px solid ${tokens.border.focus}` },
            }}
          >
            {actionLabel}
          </ButtonBase>
        ) : null}
      </Stack>
      <Box sx={{ flex: "1 1 0", minWidth: uiSize(8), height: "1px", bgcolor: tokens.border.subtle }} />
    </Box>
  );

  // Worker and Fork sessions read like Main (L-08): the same RealTranscriptFeed
  // + DesktopConversationReader (follow, cursor, yank, paging, every tool,
  // permission, compaction and notice row, Markdown rendered in the Reading
  // font), under one compact provenance seam.
  if (activeT2 === "worker-m1" || activeT2 === "worker-m2a" || activeT2 === "fork1") {
    const isFork = activeT2 === "fork1";
    const meta = metas[activeT2];
    const sessionId = targetSessionId(activeT2, rootId);
    const session = snapshot.sessions.find((s) => s.id === sessionId);
    const fallbackProvider: TranscriptProviderId = isFork ? "claude-code" : "codex";
    const provider: TranscriptProviderId =
      session && isDemoProvider(session.provider) ? session.provider : fallbackProvider;
    const timeline = snapshot.timelines.get(sessionId) ?? [];
    const seam = renderProvenanceSeam(
      isFork ? (
        <CallSplitOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
      ) : (
        <TerminalOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
      ),
      `${meta.provenance} · ${meta.provider} · ${meta.model} (${meta.host})`,
      isFork ? "Open source" : "Open parent",
      () => onSelectT2("conv"),
    );
    if (!session)
      return (
        <RealTranscriptFeed
          desktop
          header={seam}
          activeCase="empty"
          providerId={fallbackProvider}
          isRunning={false}
          onOpenRunConfig={onOpenRunConfig}
        />
      );
    return (
      <Box data-ui-worker-session={isFork ? undefined : activeT2} data-ui-fork-session={isFork ? activeT2 : undefined} sx={{ display: "contents" }}>
        <RealTranscriptFeed
          desktop
          header={seam}
          activeCase={timeline.length ? "full" : "empty"}
          providerId={provider}
          emptyKind={emptyKind}
          isRunning={runningByTarget?.[activeT2] ?? session.status === "busy"}
          desktopWire={{
            session,
            timeline,
            model: sessionModel(snapshot, session),
            calls: snapshot.managedCalls?.filter((c) => c.placement.parent_session_id === sessionId),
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
          nextForkLabel={isFork ? "Fork #2" : "a new fork"}
        />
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
          p: uiSize(14),
          display: "flex",
          flexDirection: "column",
          gap: uiSize(12),
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        {renderProvenanceSeam(
          <TerminalOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />,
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
                    ? `Approved · ${String(findings.length)} finding${findings.length === 1 ? "" : "s"}`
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
    return (
      <DesktopCodeReview
        recipientLabel={recipientName}
        onStageCitation={onStageCitation}
        onNotify={onNotify}
      />
    );
  }

  if (activeT2 === "db-prod" || activeT2 === "db-stg") {
    const isProd = activeT2 === "db-prod";
    return (
      <Box sx={{ p: uiSize(16), display: "flex", flexDirection: "column", gap: uiSize(12) }}>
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
    <Box sx={{ p: uiSize(14), display: "flex", flexDirection: "column", gap: uiSize(10), flex: 1 }}>
      <Surface
        variant="elevated"
        radius="control"
        padding="sm"
        sx={{
          borderColor: browserCaptured ? tokens.tones.warning.border : tokens.border.strong,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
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
            icon={<KeyboardOutlined sx={{ fontSize: uiSize(13.5) }} />}
            onClick={onToggleCapture}
          >
            {browserCaptured ? "Release input" : "Capture input"}
          </Action>
          {/* Keyed chrome control: icon + keycap only, the name lives in the tooltip (L29/L73). */}
          <Action
            variant="secondary"
            shortcut="␣UZ"
            iconOnly
            ariaLabel={zenMode ? "Exit Stage Zen" : "Stage Zen"}
            icon={
              zenMode ? (
                <FullscreenExitOutlined sx={{ fontSize: uiSize(13.5) }} />
              ) : (
                <FullscreenOutlined sx={{ fontSize: uiSize(13.5) }} />
              )
            }
            onClick={onToggleZen}
          />
        </Stack>
      </Surface>
      <Surface
        variant="subtle"
        radius="control"
        sx={{
          flex: 1,
          minHeight: uiSize(260),
          display: "grid",
          placeItems: "center",
          borderStyle: browserCaptured ? "solid" : "dashed",
          borderColor: browserCaptured ? tokens.tones.warning.solid : tokens.border.strong,
        }}
      >
        <Stack align="center" gap="sm">
          <LanguageOutlined sx={{ fontSize: uiSize(28), color: tokens.accent.main }} />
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
      breadcrumb={draft.breadcrumb}
      properties={draft.properties}
      onCopyToSession={() => onNotify(`Copied "${draft.title}" to a session's Drafts`)}
      onHistory={() => onNotify("Opened recovery history")}
      onExport={() => onNotify(`Exported ${draft.title}`)}
    />
  );
}
