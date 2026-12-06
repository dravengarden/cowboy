import React, { useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { CallSplitOutlined, DescriptionOutlined } from "@mui/icons-material";
import {
  ErrorDetails,
  MessageBubble,
  PermissionCard,
  ThoughtCard,
  ToolCard,
  TurnFailureRecovery,
  type ConversationEmptyKind,
} from "@cowboy/web/components";
import {
  Action,
  Divider,
  ModalLayer,
  Stack,
  Surface,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import {
  EMPTY_STATE_CONTEXT,
  PENDING_PERMISSION_EXEC,
  PENDING_QUESTION_SUBAGENT,
  RESOLVED_PERMISSION_ALLOW,
  RESOLVED_PERMISSION_REJECT,
  RUNNING_TOOL_ITEM,
  STREAMING_ASSISTANT_MARKDOWN,
  TRANSCRIPT_PROVIDER_PRESETS,
  TURN1_ASSISTANT_MARKDOWN,
  TURN1_TOOLS,
  TURN1_USER_CHUNKS,
  type TranscriptCaseId,
  type TranscriptProviderId,
} from "./transcriptRichFixtures";
import {
  ProviderThinkingIndicator,
  RedesignedWidgetCard,
} from "./RedesignedTranscriptParts";
import {
  DesktopToolInspectorModal,
  type InspectorPayload,
  type ToolRenderItem,
  type WidgetCheckItem,
} from "./DesktopToolInspectorModal";

import {
  DesktopTranscriptRows,
  linkRowItem,
  type DesktopTranscriptData,
} from "./DesktopTranscriptRows";
import { DesktopConversationReader } from "./DesktopConversationReader";
import { isLeaderKey } from "./DesktopArtifactViewers";
import { imeOwnsKey } from "./desktopKeyOwnership";
import {
  DesktopEmptyConversation,
  DesktopTranscriptSkeleton,
  ScrollbackRow,
} from "./DesktopTranscriptStates";
import { derive } from "@cowboy/web/derive";
import type { CockpitTranscriptCase } from "../../runtime/cockpitWireFixtures";

export interface RealTranscriptFeedProps {
  desktop: boolean;
  activeCase?: TranscriptCaseId | CockpitTranscriptCase | undefined;
  desktopWire?: DesktopTranscriptData | undefined;
  onContinue?: ((sessionId: string, prompt: string) => void) | undefined;
  providerId?: TranscriptProviderId | undefined;
  emptyKind?: ConversationEmptyKind | undefined;
  isRunning?: boolean | undefined;
  sentMessages?: readonly string[] | undefined;
  onInspect?: ((payload: InspectorPayload) => void) | undefined;
  /** Opens a message as a Doc; `key` is the reader's selected message. */
  onOpenReplyDoc?: ((key?: string) => void) | undefined;
  /** Forks; `key` is the message the fork starts from. */
  onOpenSideFork?: ((key?: string) => void) | undefined;
  onOpenSideCall?: (() => void) | undefined;
  onOpenDesktopCall?: ((id: string) => void) | undefined;
  onOpenRunConfig?: (() => void) | undefined;
  onNotify?: ((msg: string) => void) | undefined;
  /** Compact provenance seam above the transcript (Worker / Fork sessions). */
  header?: React.ReactNode | undefined;
  /** Label of the next fork a message would create (`Fork #2`). */
  nextForkLabel?: string | undefined;
}

const WIDGET_CHECKS: readonly WidgetCheckItem[] = [
  {
    label: "CBOR Round-Trip",
    scope: "cardea-proto · 10k vectors",
    value: "100% pass",
    tone: "success",
  },
  {
    label: "Downgrade Rejection",
    scope: "StrictV3 · 0xCA02 guard",
    value: "fail-closed",
    tone: "success",
  },
  {
    label: "APNs 410 Pruning",
    scope: "cardea_apns_badge_sync_outbox",
    value: "terminal_410",
    tone: "info",
  },
  {
    label: "D1 Migration Parity",
    scope: "cardea-prod vs cardea-stg",
    value: "0 drift",
    tone: "success",
  },
];

/**
 * Pure production-faithful Transcript Feed with ZERO non-app demo switcher chrome.
 * Tool and Widget cards never expand inline (eliminating virtualizer reflow and
 * narrow-pane cramping); clicking any row opens the spacious keyboard-first
 * `DesktopToolInspectorModal`.
 */
export function RealTranscriptFeed({
  desktop,
  activeCase = "full",
  desktopWire,
  onContinue,
  providerId = "antigravity",
  emptyKind = "ready",
  isRunning = true,
  sentMessages = [],
  onInspect,
  onOpenReplyDoc,
  onOpenSideFork,
  onOpenSideCall,
  onOpenDesktopCall,
  onOpenRunConfig,
  onNotify,
  header,
  nextForkLabel = "a new fork",
}: RealTranscriptFeedProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [fallbackInspect, setFallbackInspect] = useState<InspectorPayload | null>(null);
  const [scrollbackOwns, setScrollbackOwns] = useState(false);

  const baseProvider =
    TRANSCRIPT_PROVIDER_PRESETS.find((p) => p.id === providerId) ?? TRANSCRIPT_PROVIDER_PRESETS[0]!;
  const activeProvider = desktopWire
    ? {
        ...baseProvider,
        model: desktopWire.model,
        host: desktopWire.session.machine_id ?? "hawk",
        fullLabel: `${baseProvider.manifest.display.name} · ${desktopWire.model}`,
      }
    : baseProvider;

  const openInspector = (payload: InspectorPayload) => {
    if (onInspect) onInspect(payload);
    else setFallbackInspect(payload);
  };

  const fullTurnTools: readonly ToolRenderItem[] = [...TURN1_TOOLS, RUNNING_TOOL_ITEM];
  const toolsCaseList: readonly ToolRenderItem[] = [
    TURN1_TOOLS[3]!,
    TURN1_TOOLS[1]!,
    TURN1_TOOLS[2]!,
    RUNNING_TOOL_ITEM,
  ];

  const inspectTool = (tools: readonly ToolRenderItem[], key: string) => {
    const idx = Math.max(
      0,
      tools.findIndex((t) => t.key === key),
    );
    openInspector({
      kind: "tool",
      tools,
      initialIndex: idx,
      provider: activeProvider.id,
      sessionLabel: `Main · cardea-v3-cutover (${activeProvider.fullLabel})`,
    });
  };

  const inspectWidget = (handle: string, title: string) => {
    openInspector({
      kind: "widget",
      title,
      summary: "4/4 checks",
      handle,
      age: "just now",
      checks: WIDGET_CHECKS,
      detailNote: "Verified against cardea-proto v0.9.4 + cardea-worker staging D1 on hawk.",
    });
  };

  const providerUserChunks = [
    ...TURN1_USER_CHUNKS.slice(0, 2),
    { type: "text" as const, text: activeProvider.userPrompt },
  ];

  return (
    <Box
      data-ui-real-transcript={activeCase}
      data-ui-active-provider={activeProvider.id}
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: desktop ? 1 : undefined,
        gap: desktop ? uiSize(12) : uiSize(10),
        width: "100%",
        maxWidth: "100%",
        px: desktop ? uiSize(14) : 0,
        py: desktop ? uiSize(10) : "2px",
        minWidth: 0,
        boxSizing: "border-box",
        ...(desktop
          ? {
              // Q4/L66: transcript prose (Markdown bodies and user bubbles)
              // reads at UI_TYPE.lg / 1.6 (L49) in the user's Reading font
              // (Settings → Reading font); everything else in the transcript —
              // tool rows, chips, widgets, buttons — stays in the UI face.
              fontSize: UI_TYPE.lg,
              lineHeight: 1.6,
              fontFamily: UI_FONT_FAMILY.ui,
              "& [data-md-root], & [data-user-bubble]": { fontFamily: UI_FONT_FAMILY.reading },
              "& [data-md-root] button, & [data-user-bubble] button": { fontFamily: UI_FONT_FAMILY.ui },
              // Production rows emit off-scale sizes (8.3/8.7/7.2px, em-relative
              // code); snap them to the nearest UI_TYPE step (FOCUS.md "One sizing unit").
              "& .MuiTypography-caption": { fontSize: UI_TYPE.sm },
              "& .MuiTypography-body2": { fontSize: UI_TYPE.md },
              "& [data-thought-state], & [data-thought-state] .MuiBox-root": {
                fontSize: UI_TYPE.md,
              },
              "& [data-tool-status] [data-tool-title-lines], & [data-tool-status] [data-tool-title-lines] *":
                {
                  fontSize: UI_TYPE.md,
                },
              "& h1": { fontSize: UI_TYPE["2xl"] },
              "& h2, & h3": { fontSize: UI_TYPE.xl },
              "& h4, & h5, & h6": { fontSize: UI_TYPE.lg },
              "& code": { fontSize: UI_TYPE.md },
              "& pre, & pre code": { fontSize: UI_TYPE.md },
              "& .MuiPaper-root": {
                borderRadius: `${String(UI_RADIUS.control)}px`,
              },
              // No edge stripes (L9/L43): a quote is an inset fill, not a 3px bar.
              "& [data-md-root] blockquote": {
                borderLeft: "none",
                bgcolor: tokens.surface.subtle,
                borderRadius: `${String(UI_RADIUS.control)}px`,
                px: uiSize(10),
                py: uiSize(6),
              },
            }
          : {}),
      }}
    >
      {header}
      {/* CASE 1: COMPLETE SINGLE-PROVIDER LIVE SESSION */}
      {desktopWire && desktopWire.timeline.length > 0 ? (
        <DesktopConversationReader
          onNotify={onNotify}
          markdownOf={(key) => {
            const row = derive(desktopWire.timeline).find((item) => item.key === key);
            return row?.kind === "message"
              ? row.chunks
                  .map((chunk) =>
                    chunk.type === "text"
                      ? chunk.text
                      : chunk.type === "image"
                        ? `![${chunk.alt ?? "image"}](${chunk.src.slice(0, 32)}…)`
                        : "",
                  )
                  .filter(Boolean)
                  .join("\n\n")
              : "";
          }}
          onOpenDoc={(key) => {
            onOpenReplyDoc?.(key);
            onNotify?.(`Opened message #${key} as a Doc`);
          }}
          onForkFrom={(key) => {
            onOpenSideFork?.(key);
            onNotify?.(`Forked from message #${key} → ${nextForkLabel} · keeps this session's cache`);
          }}
        >
          <DesktopTranscriptRows
            data={desktopWire}
            activeCase={activeCase}
            onInspect={openInspector}
            onOpenReplyDoc={onOpenReplyDoc}
            onOpenSideFork={onOpenSideFork}
            onOpenSideCall={onOpenDesktopCall}
            onContinue={onContinue}
            onWidgetSubmit={(message) => onContinue?.(desktopWire.session.id, message)}
            onNotify={onNotify}
          />
        </DesktopConversationReader>
      ) : activeCase === "full" || activeCase === "short" ? (
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), minWidth: 0 }}>
          {/* Calm borderless Continuity / Lineage seam */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(10),
              py: "2px",
              minWidth: 0,
            }}
          >
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
            <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
              <CallSplitOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
              <Text role="micro" tone="muted">
                {`Continued from cardea-v3-design · ${activeProvider.fullLabel} (${activeProvider.host})`}
              </Text>
              {onOpenSideFork ? (
                <ButtonBase
                  onClick={() => onOpenSideFork()}
                  sx={{
                    fontSize: UI_TYPE.xs,
                    fontWeight: 620,
                    color: tokens.accent.fg,
                    px: uiSize(4),
                  }}
                >
                  Open source
                </ButtonBase>
              ) : null}
            </Stack>
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
          </Box>

          {/* Turn 1: Human MessageBubble with File Chip + Architecture Diagram */}
          <MessageBubble
            role="user"
            provider={activeProvider.id}
            desktop={desktop}
            chunks={providerUserChunks}
          />

          {/* Turn 1: Settled ThoughtCard with real Provider Manifest */}
          <ThoughtCard
            provider={activeProvider.id}
            manifest={activeProvider.manifest}
            desktop={desktop}
            streaming={false}
            sections={activeProvider.settledSections}
          />

          {/* Turn 1: Single-Row ToolCard Cluster — click opens Zero-Reflow Inspector Modal */}
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
            {TURN1_TOOLS.map((item) => (
              <ToolCard
                key={item.key}
                item={item}
                desktop={desktop}
                selected={false}
                onOpen={(key) => inspectTool(fullTurnTools, key)}
              />
            ))}
          </Box>

          {/* Turn 1: Resolved Permission Record */}
          <PermissionCard item={RESOLVED_PERMISSION_ALLOW} />

          {/* Turn 1: Rich Markdown Assistant MessageBubble */}
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
            <MessageBubble
              role="assistant"
              provider={activeProvider.id}
              desktop={desktop}
              chunks={[
                {
                  type: "text",
                  text: `${activeProvider.assistantSummary}\n\n${TURN1_ASSISTANT_MARKDOWN}`,
                },
              ]}
            />
            {onOpenReplyDoc ? (
              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Action
                  variant="ghost"
                  icon={<DescriptionOutlined sx={{ fontSize: uiSize(12.5) }} />}
                  onClick={() => onOpenReplyDoc()}
                >
                  Open reply as Document
                </Action>
              </Box>
            ) : null}
          </Box>

          {/* Turn 1: Compact Structured Widget Card — click Inspect opens Inspector Modal */}
          <RedesignedWidgetCard
            title="Cardea v3 Protocol Conformance"
            summary="4/4 checks"
            handle="cardea-v3-gate"
            age="just now"
            open={false}
            onToggleOpen={() => inspectWidget("cardea-v3-gate", "Cardea v3 Protocol Conformance")}
            checks={WIDGET_CHECKS}
          />

          {/* Turn 2: Active Streaming ThoughtCard + Running Tool + Streaming Reply */}
          <ThoughtCard
            provider={activeProvider.id}
            manifest={activeProvider.manifest}
            desktop={desktop}
            streaming
            sections={activeProvider.streamingSections}
          />

          <ToolCard
            item={RUNNING_TOOL_ITEM}
            desktop={desktop}
            selected={false}
            onOpen={(key) => inspectTool(fullTurnTools, key)}
          />

          <MessageBubble
            role="assistant"
            provider={activeProvider.id}
            desktop={desktop}
            chunks={[{ type: "text", text: STREAMING_ASSISTANT_MARKDOWN }]}
          />

          {onOpenSideCall ? (
            <ToolCard
              item={linkRowItem({
                key: "call-astra",
                title: "Review call · Astra",
                status: "completed",
              })}
              desktop={desktop}
              selected={false}
              onOpen={() => onOpenSideCall()}
            />
          ) : null}
          {onOpenSideFork ? (
            <ToolCard
              item={linkRowItem({
                key: "fork-1",
                title: "Fork #1 · writable",
                status: "completed",
              })}
              desktop={desktop}
              selected={false}
              onOpen={() => onOpenSideFork()}
            />
          ) : null}

          {isRunning ? (
            <ProviderThinkingIndicator
              manifest={activeProvider.manifest}
              activityKey={`live-${activeProvider.id}`}
            />
          ) : (
            <Box
              data-ui-turn-stopped="true"
              sx={{ display: "flex", alignItems: "center", gap: uiSize(10), py: "2px" }}
            >
              <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
              <Text role="micro" tone="muted">
                Turn stopped · ready for next prompt
              </Text>
              <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
            </Box>
          )}

          {/* Live Messages Sent from the Interactive Prompt Composer */}
          {sentMessages.map((msg, idx) => (
            <MessageBubble
              key={`sent-${String(idx)}`}
              role="user"
              provider={activeProvider.id}
              desktop={desktop}
              chunks={[{ type: "text", text: msg }]}
            />
          ))}
        </Box>
      ) : activeCase === "tools" ? (
        /* CASE 2: TOOLS, PERMISSIONS & WIDGETS */
        <Stack gap="md">
          <Text role="overline" tone="muted">
            Tool Execution Rows (Click to Inspect in Modal)
          </Text>
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
            {toolsCaseList.map((item) => (
              <ToolCard
                key={item.key}
                item={item}
                desktop={desktop}
                selected={false}
                onOpen={(key) => inspectTool(toolsCaseList, key)}
              />
            ))}
          </Box>

          <Divider />
          <Text role="overline" tone="muted">
            Permissions &amp; Subagent Questions
          </Text>
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
            <PermissionCard item={PENDING_PERMISSION_EXEC} />
            <PermissionCard item={PENDING_QUESTION_SUBAGENT} />
            <PermissionCard item={RESOLVED_PERMISSION_ALLOW} />
            <PermissionCard item={RESOLVED_PERMISSION_REJECT} />
          </Box>

          <Divider />
          <Text role="overline" tone="muted">
            Widget Surface
          </Text>
          <RedesignedWidgetCard
            title="Cardea v3 Protocol Conformance"
            summary="4/4 checks"
            handle="cardea-v3-gate"
            age="just now"
            open={false}
            onToggleOpen={() => inspectWidget("cardea-v3-gate", "Cardea v3 Protocol Conformance")}
            checks={WIDGET_CHECKS}
          />
        </Stack>
      ) : activeCase === "recovery" ? (
        /* CASE 3: COMPACTING, TURN FAILURE RECOVERY & NON-HUMAN ORIGINS */
        <Stack gap="md">
          <Text role="overline" tone="muted">
            Context Compaction &amp; Checkpoint
          </Text>
          <MessageBubble
            role="assistant"
            provider={activeProvider.id}
            desktop={desktop}
            chunks={[{ type: "text", text: "Compacting..." }]}
          />
          <MessageBubble
            role="assistant"
            provider={activeProvider.id}
            desktop={desktop}
            chunks={[{ type: "text", text: "Context compacted." }]}
          />
          <Divider />
          <Text role="overline" tone="muted">
            Turn Failure Recovery &amp; RPC Crash Stack
          </Text>
          <Surface variant="subtle" radius="control" padding="sm">
            <Stack gap="sm">
              <TurnFailureRecovery
                itemKey="demo-turn-fail-429"
                detail={`HTTP 429 rate_limit_error: Too many concurrent requests on ${activeProvider.model}. Retry after 18s.`}
                sessionId="sess-demo-recovery"
                status="interrupted"
                provider={activeProvider.id}
                onContinue={(_sid, prompt) =>
                  onNotify?.(`Sent recovery continuation: ${prompt.slice(0, 64)}…`)
                }
              />
              <ErrorDetails
                detail={
                  "RPC -32001: Worker transport closed unexpectedly\n  at SocketHost::read_frame (src/worker/transport.rs:214)\n  session_id=sess-1795343291454 epoch=4"
                }
              />
            </Stack>
          </Surface>
          <Divider />
          <Text role="overline" tone="muted">
            Non-Human Prompt Origins
          </Text>
          <MessageBubble
            role="user"
            provider={activeProvider.id}
            desktop={desktop}
            origin={{ actor: "agent", source: "review", provider: "codex" }}
            chunks={[
              {
                type: "text",
                text: "Codex Astra Max review completed: 0 critical, 0 high, 1 minor suggestion in `decode_envelope_v3` error variant naming.",
              },
            ]}
          />
          <MessageBubble
            role="user"
            provider={activeProvider.id}
            desktop={desktop}
            origin={{ actor: "cowboy", source: "schedule" }}
            chunks={[
              {
                type: "text",
                text: "Scheduled automation `apns-outbox-drift-check` triggered on hawk.",
              },
            ]}
          />
        </Stack>
      ) : activeCase === "empty" ? (
        /* CASE 4: EMPTY CONVERSATION (Ready / Preparing / Blocked / Cleared, one layout) */
        <DesktopEmptyConversation
          kind={emptyKind}
          context={{
            ...EMPTY_STATE_CONTEXT,
            ...(desktopWire ? { project: desktopWire.session.workspace_name ?? "Cardea" } : {}),
            provider: activeProvider.id,
            model: activeProvider.model,
            machine: activeProvider.host,
          }}
          crashDetail={
            emptyKind === "blocked"
              ? `Worker exited before bootstrap: the OAuth session expired on ${activeProvider.host}. Sign in again to resume.`
              : null
          }
          onOpenRunConfig={onOpenRunConfig}
          onNotify={onNotify}
        />
      ) : (
        /* CASE 5: RESTORING SKELETON & SCROLLBACK STATES */
        <Box
          tabIndex={0}
          data-desktop-keys="own"
          onFocus={() => setScrollbackOwns(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setScrollbackOwns(false);
          }}
          onKeyDown={(e) => {
            // Plain `r` only: ⌘R / ⌃R stay the browser's reload. An armed
            // cockpit leader owns the key (`␣TR` / `␣WR` / `␣VR`, R3-08), and
            // IME composition owns every key.
            if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
            if (e.defaultPrevented || imeOwnsKey(e.nativeEvent) || isLeaderKey(e)) return;
            if (document.documentElement.dataset.desktopLeader === "armed") return;
            if (e.key === "r" || e.key === "R") {
              e.preventDefault();
              e.stopPropagation();
              onNotify?.("Retrying older turns from hawk…");
            }
          }}
          sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), outline: "none" }}
        >
          <ScrollbackRow state="loading" detail="Loading older turns · 12 of 48" />
          <ScrollbackRow
            state="failed"
            detail="Older turns didn't load: connection to hawk reset after 12 of 48."
            // `R` is lit only while this region owns focus (C-06).
            live={scrollbackOwns}
            onRetry={() => onNotify?.("Retrying older turns from hawk…")}
          />
          <DesktopTranscriptSkeleton provider={activeProvider.id} />
          <ProviderThinkingIndicator
            manifest={activeProvider.manifest}
            activityKey="tail-skeleton-wait"
          />
        </Box>
      )}

      {/* Standalone fallback modal when RealTranscriptFeed is mounted without a parent inspector (e.g. Mobile) */}
      {fallbackInspect ? (
        // Standalone stories: the shared modal layer (scrim, Esc, backdrop click; L8/L72).
        <ModalLayer onDismiss={() => setFallbackInspect(null)} closeOnEscape zIndex={60}>
          <DesktopToolInspectorModal
            payload={fallbackInspect}
            onClose={() => setFallbackInspect(null)}
            onNotify={onNotify}
          />
        </ModalLayer>
      ) : null}
    </Box>
  );
}
