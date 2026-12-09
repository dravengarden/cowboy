import { cssTint, tokenVar, shadeVar } from "./ui/themes/variables";
import { UI_FONT_FAMILY, UI_RADIUS, UI_TYPE, UI_TYPE_STEPS, uiTypeEm } from "./ui/tokens/designTokens";
import { MessageWithActions } from "./MessageActions";
import { ContextDock } from "./ui/primitives/ContextDock";
import { EntityTooltipWidget } from "./ui/tooltip/TooltipWidgets";
import { transcriptUserBubbleInlineSx } from "./transcript/TranscriptMarkdown";
import type { TurnForkPoint } from "./turnForkPoints";
import { NoticeRow } from "./NoticeRow";
import { ScrollEdges } from "@cowboy/app-shell";
import { glyphSize } from "./surface/desktopSize";
import { memo, useCallback, useMemo } from "react";
import { Box, keyframes, Paper, Stack, Typography } from "@mui/material";
import { type Theme } from "@mui/material/styles";
import { TRANSCRIPT_INLINE_FOCUS_SURFACE_SX } from "./desktop/desktopFocusPrimitives";
import { shortcutKey } from "./desktop/commands/imeShortcut";
import { CheckCircleOutline, ChevronRight, CleaningServices, ErrorOutline, ExpandMore, WarningAmberRounded } from "@mui/icons-material";
import { PendingCallRow, TaskRow } from "./TaskRow";
import { callKey, subagentKey } from "./backgroundTasks";
import { type BackgroundTasks } from "./useBackgroundTasks";
import { ThoughtCard } from "./ThoughtCard";
import { applySendImagePreviews } from "./sendImagePreviews";
import { PutBackButton } from "./PutBackButton";
import { isRefusedInput } from "./turnRecovery";
import { toolCopyText, mcpHeading, mcpIdentity, mcpPresentationIdentity } from "./tools/presentation";
import { extractRawShellCommand } from "./tools/shellPreview";
import { renderBreakablePath, ShellCommandPreview } from "./tools/ShellCommandPreview";
import { type ContentChunk, isHumanPrompt, type PromptOrigin, type RenderItem } from "./derive";
import { prettifyCrashDetail } from "./crashDetail";
import { PromptOriginNote } from "./PromptOriginNote";
import { toolStatusLabel } from "./tools/ToolStatusChip";
import type { Status } from "./protocol";
import { messageBubbleLayoutSx, messageBubbleSurfaceSx } from "./messageBubble";
import { transcriptLifecycleLabel } from "./transcriptLoadingPresentation";
import { useReliableTouchTap } from "./useReliableTouchTap";
import { toolIcon } from "./ToolDetailsBrowser";
import { ToolStatusSlot } from "./ToolStatusSlot";
import { toolAdverseTone, toolBreathSx, toolCardIconColor, toolCardStatusSx } from "./toolBreath";

export { shimmer } from "./transcript/TranscriptBubbleViews";

// Blinking text caret — Claude.ai / Cursor put one at the end of streaming
// text so the user knows the model is still producing. `steps(2)` makes it
// blink-on / blink-off rather than fading, which reads as more "alive".
export const blink = keyframes`
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
`;

export function StreamingCaret(): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: "inline-block",
        width: "0.55em",
        height: "1em",
        ml: 0.25,
        verticalAlign: "text-bottom",
        bgcolor: "text.primary",
        animation: `${blink} 1s steps(2, jump-none) infinite`,
      }}
    />
  );
}

// Claude Code's auto-compaction notice (`COMPACTING_NOTICE`, shared with derive):
// when its context window fills, the agent streams a STANDALONE assistant message
// whose entire text is the literal "Compacting..." (its own messageId, no
// `_meta`) while it condenses history, then continues the turn under a fresh
// message. Rendered verbatim it reads as a stray one-word reply, so this widget
// gives it a purpose-built treatment.
//
// True when a message item is exactly that compaction notice — every chunk is
// text and the concatenation trims to the literal. Concatenate (not "first
// chunk") so a split stream still matches.
export {
  ChunkView,
  CollapsibleUserBody,
  CompactingWidget,
  isCompactingMessage,
  isCompactionCommand,
  isCompactionCompletion,
  OptimisticUserBubble,
  TranscriptImage,
} from "./transcript/TranscriptBubbleViews";
export {
  ErrorDetails,
  PermissionCard,
  reportedTurnFailures,
  TurnFailureRecovery,
} from "./transcript/TranscriptRecoveryViews";
import {
  ChunkView,
  CollapsibleUserBody,
  CompactingWidget,
  isCompactingMessage,
  isCompactionCommand,
  isCompactionCompletion,
} from "./transcript/TranscriptBubbleViews";
import {
  ErrorDetails,
  PermissionCard,
  TurnFailureRecovery,
} from "./transcript/TranscriptRecoveryViews";

export function toolStatusTone(
  status: string,
  theme: Theme,
): string {
  if (status === "completed") return theme.palette.success.main;
  if (status === "failed") return theme.palette.error.main;
  // Running work takes the accent, not amber: an amber wash beside red
  // failures read as "something went wrong" (see ToolStatusChip).
  if (status === "in_progress") return theme.palette.primary.main;
  if (status === "interrupted") return theme.palette.warning.main;
  return theme.palette.text.disabled;
}

// A transcript image: a bounded, tappable thumbnail that opens the shared
// zoom/pan lightbox. The chunk's src is already a downscaled (~1568px) data URL
// (see attachments.ts), so it's light enough to inline here and sharp enough to
// zoom. plate={false}: chat images are screenshots/photos, not white-bg figures
// that need a frame.
const RELATIVE_STYLE: React.CSSProperties = { position: "relative" };
const FLEX_MIN_ZERO_STYLE: React.CSSProperties = { flex: 1, minWidth: 0 };
// The new perimeter takes 1 CSS px of the existing card padding on each
// side, so settled/running cards retain their previous measured geometry.
const TOOL_HEADER_PADDING_SX = {
  pl: (theme: Theme) => `calc(${theme.spacing(1.25)} - 1px)`,
  pr: (theme: Theme) => `calc(${theme.spacing(0.75)} - 1px)`,
  py: (theme: Theme) => `calc(${theme.spacing(0.875)} - 1px)`,
} as const;
const TOOL_HEADER_PLAIN_SX = { position: "relative", zIndex: 1, ...TOOL_HEADER_PADDING_SX, cursor: "default" } as const;
const TOOL_HEADER_DETAIL_SX = { position: "relative", zIndex: 1, ...TOOL_HEADER_PADDING_SX, cursor: "pointer", "&:hover": { bgcolor: "action.hover" } } as const;
const TOOL_HEADER_DESKTOP_SX = {
  position: "relative", zIndex: 1, ...TOOL_HEADER_PADDING_SX, cursor: "pointer", "&:hover": { bgcolor: "action.hover" }, outline: "none", "&:focus-visible": { bgcolor: "action.focus" },
} as const;
const TOOL_TITLE_CLAMP_BASE: React.CSSProperties = {
  display: "-webkit-box", WebkitBoxOrient: "vertical", overflow: "hidden", fontSize: "inherit", lineHeight: 1.43, overflowWrap: "anywhere", wordBreak: "normal",
};
// Every tool row title sits one step (`md`) under the `lg` transcript text:
// paths/commands in the shared mono face, MCP titles as UI labels (never the
// reading serif).
const TOOL_TITLE_FONT_SIZE = uiTypeEm(UI_TYPE_STEPS[2], UI_TYPE_STEPS[4]);
const TOOL_TITLE_STYLE_CACHE = new Map<string, React.CSSProperties>();
function toolTitleStyle(mono: boolean, maxLines: number): React.CSSProperties {
  const key = `${mono ? 1 : 0}:${maxLines}`;
  let cached = TOOL_TITLE_STYLE_CACHE.get(key);
  if (!cached) {
    cached = Object.freeze({
      ...TOOL_TITLE_CLAMP_BASE,
      WebkitLineClamp: maxLines,
      ...(mono
        ? { fontSize: TOOL_TITLE_FONT_SIZE, fontFamily: UI_FONT_FAMILY.mono }
        : { fontSize: TOOL_TITLE_FONT_SIZE, fontFamily: UI_FONT_FAMILY.ui }),
    });
    TOOL_TITLE_STYLE_CACHE.set(key, cached);
  }
  return cached;
}
const TOOL_ICON_TOP_STYLE: React.CSSProperties = { display: "inline-flex", alignItems: "center", height: "1.23em", flexShrink: 0, alignSelf: "flex-start" };
const TOOL_ICON_CENTER_STYLE: React.CSSProperties = { display: "inline-flex", alignItems: "center", flexShrink: 0 };
const TOOL_SUBTITLE_SX = {
  display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden",
  overflowWrap: "anywhere", wordBreak: "normal",
  fontFamily: UI_FONT_FAMILY.mono,
} as const;
const TOOL_CHEVRON_SX = { transform: "rotate(-90deg)", fontSize: "1.125em", color: "text.secondary", opacity: 0.55, flexShrink: 0, mr: -0.25, transition: "color 280ms ease-out" } as const;
const TOOL_CHEVRON_ACTIVE_SX = { ...TOOL_CHEVRON_SX, color: "primary.main", opacity: 0.8 } as const;
const toolCardIconSxCache = new Map<string, (theme: Theme) => Record<string, unknown>>();
function toolCardIconSx(status: string): (theme: Theme) => Record<string, unknown> {
  let cached = toolCardIconSxCache.get(status);
  if (!cached) {
    cached = (theme: Theme) => ({ color: toolCardIconColor(status, theme), transition: "color 280ms ease-out" });
    toolCardIconSxCache.set(status, cached);
  }
  return cached;
}
const toolCardSxCache = new Map<string, (theme: Theme) => Record<string, unknown>>();
function toolCardPaperSx(status: string, running: boolean, desktop: boolean): (theme: Theme) => Record<string, unknown> {
  const key = `${status}:${running ? 1 : 0}:${desktop ? 1 : 0}`;
  let cached = toolCardSxCache.get(key);
  if (!cached) {
    cached = (theme: Theme) => ({
      position: "relative",
      alignSelf: "stretch",
      overflow: "hidden",
      ...toolBreathSx(running, theme),
      ...toolCardStatusSx(status, theme),
      borderRadius: desktop ? `${UI_RADIUS.control}px` : 1,
    });
    toolCardSxCache.set(key, cached);
  }
  return cached;
}

export const MessageBubble = memo(function MessageBubble({
  role,
  chunks,
  streaming,
  previewLinks,
  origin,
  cmid,
  provider,
  providerVersion,
  providerDigest,
  desktop,
}: {
  role: "assistant" | "user";
  chunks: ContentChunk[];
  /** When true, append a blinking caret after the last text chunk to signal
   *  the model is still producing. */
  streaming?: boolean;
  previewLinks?: boolean;
  origin?: PromptOrigin | undefined;
  cmid?: string | undefined;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  desktop: boolean;
}): React.JSX.Element | null {
  const mine = role === "user";
  const human = !mine || isHumanPrompt(origin);
  const displayChunks: ContentChunk[] = mine
    ? [...applySendImagePreviews(chunks, cmid)]
    : chunks;
  // Claude Code's "Compacting..." auto-compaction notice → purpose-built widget
  // instead of a stray one-word assistant reply. `streaming` (last item + turn
  // busy) means it's condensing right now; otherwise it's a finished record.
  if (!mine && isCompactingMessage(chunks)) {
    return (
      <CompactingWidget
        active={!!streaming}
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        desktop={desktop}
      />
    );
  }
  if (!mine && isCompactionCompletion(chunks)) {
    return (
      <CompactingWidget
        active={false}
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        desktop={desktop}
      />
    );
  }
  if (mine && isCompactionCommand(chunks)) {
    // The live-edge CompactingWidget is the one lifecycle surface on both
    // products. A second slash-command chip made Desktop diverge from Mobile.
    return null;
  }
  const lastChunkIdx = displayChunks.length - 1;
  const body = displayChunks.map((c, i) => (
    <div key={i} style={RELATIVE_STYLE}>
      <ChunkView
        chunk={c}
        invert={false}
        shrink={mine && human}
        streaming={!!streaming && i === lastChunkIdx}
        previewLinks={!!previewLinks && !mine && i === lastChunkIdx}
      />
      {streaming && i === lastChunkIdx && c.type === "text" && (
        <StreamingCaret />
      )}
    </div>
  ));
  // Non-human user-role prompts (historical Matrix continuation/schedule, agent runtime)
  // stay on the timeline but never use the accent-tinted human bubble.
  if (mine && origin && !human) {
    return (
      <PromptOriginNote
        origin={origin}
        chunks={chunks}
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
      />
    );
  }
  // Send and receive share a chat-card: three large corners, a tight tail on
  // the speaker-side bottom (right for you, left for the agent). Assistant
  // keeps a quiet fill so long Markdown still reads as a message.
  if (!mine) {
    return (
      <Paper elevation={0} data-transcript-message-body="true" sx={ASSISTANT_BUBBLE_SX}>
        {body}
      </Paper>
    );
  }
  return (
    <Paper elevation={0} data-user-bubble="" data-transcript-message-body="true" sx={USER_BUBBLE_SX}>
      <CollapsibleUserBody
        containsImage={chunks.some((chunk) => chunk.type === "image")}
      >
        {body}
      </CollapsibleUserBody>
    </Paper>
  );
});

const ASSISTANT_BUBBLE_SX = (theme: Theme) => ({
  p: { xs: 1.15, sm: 1.4 }, ...messageBubbleLayoutSx("assistant"), ...messageBubbleSurfaceSx("assistant", theme),
});
// Desktop transcript blocks share one padding model with the tool rows and
// agent cards (7px block / 10px inline); mobile keeps its touch padding.
const USER_BUBBLE_SX = (theme: Theme) => ({
  py: { xs: 1, sm: 0.875 }, ...transcriptUserBubbleInlineSx(theme), ...messageBubbleLayoutSx("user"), ...messageBubbleSurfaceSx("user", theme),
});

/** Lifecycle notes (recovered, interrupted, crashed) are caption text with a
 * glyph sized from that text, so both follow the global font size together and
 * the glyph centres on the first line instead of towering over it. */
export const LIFECYCLE_ROW_SX = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.5em",
  typography: "caption",
  lineHeight: 1.5,
  ...TRANSCRIPT_INLINE_FOCUS_SURFACE_SX,
} as const;

// 1.5em equals the 1.5 line height, so the glyph spans the first line exactly.
export const LIFECYCLE_ICON_SX = { fontSize: "1.5em", flexShrink: 0 } as const;

/**
 * A tool call row: icon, title or shell command, status and a detail toggle.
 * @ux-role view
 * @ux-usage Transcript tool calls; onOpen opens the tool details.
 */
export function ToolCard({
  item,
  desktop,
  selected,
  onOpen,
}: {
  item: Extract<RenderItem, { kind: "tool" }>;
  desktop: boolean;
  selected: boolean;
  onOpen: (key: string) => void;
}): React.JSX.Element {
  const mcp = mcpIdentity(item.toolName, item.rawInput, item.title);
  const hasDetail = item.rawInput !== undefined || item.content !== undefined || mcp !== null;
  const openDetail = useCallback((): void => {
    if (hasDetail) onOpen(item.key);
  }, [hasDetail, onOpen, item.key]);
  const dockActions = useMemo(() => [{ key: "o", label: "Open tool details", icon: <ExpandMore />, onInvoke: openDetail }], [openDetail]);
  const openTap = useReliableTouchTap<HTMLDivElement>(openDetail);
  const running = item.status === "in_progress" || item.status === "pending";
  const statusLabel = toolStatusLabel(item.status);
  const adverse = toolAdverseTone(item.status);
  const shellCommand = !mcp && item.toolKind === "execute"
    ? extractRawShellCommand(item.rawInput)
    : null;
  // Non-shell headers stay single-line; shell calls render the flattened raw
  // command synchronously via ShellCommandPreview so boilerplate first lines
  // like `set -e` or `cd ...` no longer hide the actual command.
  const headerTitle = mcp ? mcpHeading(mcp) : (item.title || "").split("\n")[0] || item.title;
  const dockTooltip = useMemo(() => (
      <EntityTooltipWidget
        title={headerTitle || "Tool"}
        rows={[
          { label: "Status", value: statusLabel },
          ...(shellCommand ? [{ label: "Command", value: shellCommand, mono: true }] : []),
        ]}
      />
  ), [headerTitle, statusLabel, shellCommand]);
  return (
    <Paper
      elevation={0}
      data-tool-status={item.status}
      data-transcript-focus-surface="true"
      sx={toolCardPaperSx(item.status, running, desktop)}
    >
      <Stack
        {...(hasDetail
          ? {
            ...openTap,
            role: "button",
            tabIndex: desktop ? -1 : 0,
            "data-haptic": "selection",
            "aria-expanded": selected,
            "aria-haspopup": "dialog" as const,
            "aria-label": `${headerTitle || "Tool"} · ${statusLabel}`,
            title: desktop ? undefined : statusLabel,
            onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>): void => {
              const key = shortcutKey(event.nativeEvent);
              if (key === "Enter" || key === " ") {
                event.preventDefault();
                openDetail();
              }
            },
          }
          : { title: statusLabel })}
        {...(hasDetail ? { "data-desktop-item-action": "default" } : {})}
        {...(desktop && hasDetail
          ? {
            "data-desktop-widget-toggle": "tool",
          }
          : {})}
        direction="row"
        spacing={0.875}
        alignItems="center"
        sx={!hasDetail
          ? TOOL_HEADER_PLAIN_SX
          : desktop
          ? TOOL_HEADER_DESKTOP_SX
          : TOOL_HEADER_DETAIL_SX}
      >
        <Box
          component="span"
          data-tool-icon
          style={mcp ? TOOL_ICON_CENTER_STYLE : TOOL_ICON_TOP_STYLE}
          sx={toolCardIconSx(item.status)}
        >
          {toolIcon(mcp ? "mcp" : item.toolKind, true)}
        </Box>
        <div style={FLEX_MIN_ZERO_STYLE}>
          {shellCommand
            ? <ShellCommandPreview command={shellCommand} maxLines={desktop ? 2 : 3} fontSize={TOOL_TITLE_FONT_SIZE} />
            : (
              <div data-tool-title-lines={String(mcp ? 1 : desktop ? 2 : 3)} style={toolTitleStyle(!mcp, mcp ? 1 : desktop ? 2 : 3)}>
                {mcp ? headerTitle : renderBreakablePath(headerTitle)}
              </div>
            )}
          {mcp && (
            <Typography variant="caption" color={adverse ? tokenVar(`status.${adverse}.fg`) : "text.secondary"} sx={TOOL_SUBTITLE_SX}>
              {mcpPresentationIdentity(mcp).split(":")[0]} · {renderBreakablePath(toolCopyText({ title: mcp.tool, toolName: item.toolName, rawInput: item.rawInput }).split("\n")[0] ?? "")}
            </Typography>
          )}
        </div>
        <ToolStatusSlot status={item.status} desktop={desktop} />
        {hasDetail && (
          <ExpandMore sx={running ? TOOL_CHEVRON_ACTIVE_SX : TOOL_CHEVRON_SX} />
        )}
      </Stack>
      {desktop && hasDetail && (
        <ContextDock
          label="Tool row actions"
          anchorSelector="[data-key][data-desktop-item]"
          boundarySelector="[data-ui-context-dock-boundary], [data-desktop-transcript-scroller]"
          bottomObstacleSelector="[data-ui-pane-control-dock-main]"
          placement="top-end"
          actions={dockActions}
          tooltipContent={dockTooltip}
        />
      )}
    </Paper>
  );
}

// NOTE: the agent's plan is no longer rendered inline here — it's surfaced by
// the pinned, collapsible PlanDock above the composer (src/PlanDock.tsx), so the
// task's progress stays in view without scrolling. See derive.ts `latestPlan`.

type ItemViewProps = {
  item: RenderItem;
  sessionId: string;
  /** The session's live status — a failed turn is only continuable while its
   *  worker is still there (turnRecovery.ts). */
  status: Status;
  /** True when this item is the last assistant chunk-bearing item and the
   *  session is still busy. Adds a blinking caret / dots accordingly. */
  streaming?: boolean;
  previewLinks?: boolean | undefined;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  desktop: boolean;
  selectedToolKey: string | null;
  onOpenTool: (key: string) => void;
  /** Background-task summaries for subagent and Call anchor rows. */
  tasks?: Pick<BackgroundTasks, "byKey" | "callsObservedAt" | "unresolvedCalls"> | undefined;
  stops?: ReadonlyMap<string, import("./useBackgroundTasks").StopState> | undefined; readOnly?: boolean;
  forkPoint?: TurnForkPoint | undefined;
  forkEligible?: boolean | undefined;
};

// `memo`'d: with `derive` memoized upstream, each item keeps a stable identity
// across renders that don't change the timeline (e.g. scroll-threshold or
// permission-sheet state). Without this, any such re-render would re-run the
// markdown parser + syntax highlighter for every visible row — the source of
// the scroll jitter on mobile.
export const ItemView = memo(function ItemView({
  item,
  streaming,
  previewLinks,
  sessionId,
  status,
  provider,
  providerVersion,
  providerDigest,
  desktop,
  selectedToolKey,
  onOpenTool,
  tasks,
  stops,
  readOnly,
  forkPoint,
  forkEligible,
}: ItemViewProps): React.JSX.Element | null {
  switch (item.kind) {
    case "message": {
      const isStreaming = !!streaming && item.role === "assistant";
      const bubble = <MessageBubble role={item.role} chunks={item.chunks} streaming={isStreaming} previewLinks={previewLinks ?? isStreaming} origin={item.origin} cmid={item.cmid} provider={provider} providerVersion={providerVersion} providerDigest={providerDigest} desktop={desktop} />;
      return <MessageWithActions item={item} sessionId={sessionId} streaming={isStreaming} desktop={desktop} readOnly={readOnly} forkEligible={forkEligible} forkPoint={readOnly ? undefined : forkPoint}>{bubble}</MessageWithActions>;
    }
    case "thought":
      return (
        <ThoughtCard
          sections={item.sections}
          streaming={!!streaming}
          provider={provider}
          providerVersion={providerVersion}
          providerDigest={providerDigest}
          desktop={desktop}
        />
      );
    case "tool":
      return (
        <ToolCard
          item={item}
          desktop={desktop}
          selected={selectedToolKey === item.key}
          onOpen={onOpenTool}
        />
      );
    case "permission":
      return <PermissionCard item={item} />;
    case "subagent": {
      const task = tasks?.byKey.get(subagentKey(item.subagent.id));
      return task
        ? <TaskRow task={task} sessionId={sessionId} desktop={desktop} stop={stops?.get(task.key)} />
        : null;
    }
    case "call": {
      const task = tasks?.byKey.get(callKey(item.callId));
      if (task) return <TaskRow task={task} sessionId={sessionId} desktop={desktop} stop={stops?.get(task.key)} />;
      // Until the ledger answers, keep the row's geometry; only a call it says
      // is gone (dismissed or cleared) leaves no row behind.
      return tasks?.callsObservedAt === null || tasks?.unresolvedCalls.has(item.callId)
        ? <PendingCallRow desktop={desktop} />
        : null;
    }
    case "lifecycle": {
      if (item.recovered) {
        return (
          <Box data-transcript-focus-surface="true" sx={{ ...LIFECYCLE_ROW_SX, color: "text.secondary" }}>
            <CheckCircleOutline sx={LIFECYCLE_ICON_SX} />
            <Box
              component="details"
              data-runtime-recovered
              sx={{
                minWidth: 0,
                // The disclosure is ours, sized with the caption: the native
                // marker ignored the font scale and the theme font.
                "& > summary": {
                  cursor: "pointer",
                  listStyle: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.25em",
                  "&::-webkit-details-marker": { display: "none" },
                },
                "& > summary > svg": { fontSize: "1.25em", transition: "transform 120ms ease" },
                "&[open] > summary > svg": { transform: "rotate(90deg)" },
              }}
            >
              <Box component="summary">
                Session recovered
                <ChevronRight />
              </Box>
              <Box sx={{ mt: 0.5, overflowWrap: "anywhere", whiteSpace: "pre-wrap", maxHeight: "30vh", overflow: "auto" }}>
                Earlier error: {item.detail ?? "The session stopped unexpectedly."}
              <ScrollEdges /></Box>
            </Box>
            {/* A proven refusal recorded only as a crash folds once the text
                answer revives the session; it keeps the refused message's action. */}
            {isRefusedInput(item.detail) && (
              <PutBackButton sessionId={sessionId} failureKey={item.key} primary />
            )}
          </Box>
        );
      }
      // The interrupted marker (a turn cut off by a daemon restart) is a durable,
      // amber record that stays in the log after the session resumes; crashes are
      // red. Clean exits are session chrome, not a transcript event.
      const label = item.turnFailure && item.detail
        ? prettifyCrashDetail(item.detail)
        : transcriptLifecycleLabel(item.status, item.detail, prettifyCrashDetail);
      if (!label) return null;
      const interrupted = item.status === "interrupted";
      const color = item.status === "crashed"
        ? "error.main"
        : interrupted
        ? "warning.main"
        : "text.secondary";
      return (
        <Box data-transcript-focus-surface="true" sx={{ ...LIFECYCLE_ROW_SX, color }}>
          {interrupted
            ? <WarningAmberRounded sx={LIFECYCLE_ICON_SX} />
            : <ErrorOutline sx={LIFECYCLE_ICON_SX} />}
          <Box sx={{ minWidth: 0 }}>
            <Box component="span" sx={{ fontWeight: interrupted ? 600 : 400 }}>
              {label}
            </Box>
            {item.turnFailure && (
              <TurnFailureRecovery
                itemKey={item.key}
                detail={item.detail}
                sessionId={sessionId}
                status={status}
                provider={provider}
              />
            )}
            {item.turnFailure && item.detail && (
              <ErrorDetails detail={item.detail} />
            )}
          </Box>
        </Box>
      );
    }
    case "forked":
      // Filtered out of the Transcript; provenance lives in Session Settings.
      return null;
    case "cleared":
      // A compact context boundary, not a full-width divider. The old pair of
      // rules visually split an otherwise empty transcript and competed with
      // the Composer. This quiet badge still records the durable reset while
      // reading naturally whether older history exists above it or not.
      return (
        <Box
          data-transcript-context-boundary
          data-transcript-focus-surface="true"
          role="status"
          aria-label="Conversation cleared. New context started."
          sx={(theme) => ({
            alignSelf: "center",
            display: "inline-flex",
            alignItems: "center",
            gap: 0.625,
            my: 0.75,
            px: 1,
            py: 0.5,
            borderRadius: 999,
            color: "text.secondary",
            bgcolor: theme.palette.background.paper,
            border: "none",
            boxShadow: theme.palette.mode === "dark" ? `0 2px 8px ${cssTint(shadeVar(theme.palette.mode), 0.28)}, inset 0 1px 0 var(--cb-border-specular)` : "0 2px 8px color-mix(in oklch, var(--cb-text-primary) 4.5%, transparent), 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent)",
          })}
        >
          <Box
            sx={(_theme) => ({
              width: 22,
              height: 22,
              borderRadius: "50%",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: "primary.main",
              bgcolor: cssTint(tokenVar("accent.solid"), 0.09),
            })}
          >
            <CleaningServices sx={{ fontSize: glyphSize(13) }} />
          </Box>
          <Typography
            variant="caption"
            sx={{ fontWeight: 650, letterSpacing: 0.1 }}
          >
            New conversation
          </Typography>
        </Box>
      );
    case "compaction": {
      if (item.status === "failed" || item.status === "cancelled") {
        const failed = item.status === "failed";
        return (
          <Box data-transcript-focus-surface="true" sx={{ ...LIFECYCLE_ROW_SX, color: failed ? "error.main" : "warning.main" }}>
            {failed
              ? <ErrorOutline sx={LIFECYCLE_ICON_SX} />
              : <WarningAmberRounded sx={LIFECYCLE_ICON_SX} />}
            <Box sx={{ minWidth: 0 }}>
              <Box component="span">
                {failed ? "Context compaction failed" : "Context compaction cancelled"}
              </Box>
              {item.error && <ErrorDetails detail={item.error} />}
            </Box>
          </Box>
        );
      }
      return (
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
          <CompactingWidget
            active={item.status === "in_progress" && status === "busy"}
            provider={provider}
            providerVersion={providerVersion}
            providerDigest={providerDigest}
            desktop={desktop}
          />
          {item.summary.trim() && (
            <Box
              component="details"
              sx={{ color: "text.secondary", fontSize: desktop ? UI_TYPE.sm : glyphSize(12), maxWidth: "100%" }}
            >
              <Box component="summary" sx={{ cursor: "pointer" }}>Retained summary</Box>
              <Box
                component="div"
                sx={{
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  mt: 0.5,
                  maxHeight: "40vh",
                  overflow: "auto",
                }}
              >
                {item.summary.trim()}
              <ScrollEdges /></Box>
            </Box>
          )}
        </Box>
      );
    }
    case "notice":
      return <NoticeRow item={item} sessionId={sessionId} />;
  }
});
