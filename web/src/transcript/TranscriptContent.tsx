import { Stop } from "@mui/icons-material";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import type React from "react";
import { optimisticQuestionKey } from "../explore/optimisticPages";
import type { useBackgroundTasks, useStopStates } from "../useBackgroundTasks";
import type { RenderItem } from "../derive";
import { importantHaptic } from "../haptic";
import { InlineAncestorTranscript } from "../InlineAncestorTranscript";
import { mobileTranscriptTailGap } from "../mobileComposerPrimitives";
import type { Status } from "../protocol";
import type { PendingTranscriptMessage } from "./pendingTranscriptMessage";
import { cancelTurn, retrySessionHydration } from "./useTranscriptStoreActions";
import { desktopSize, glyphSize } from "../surface/desktopSize";
import { TranscriptCachedCaption } from "../TranscriptCachedCaption";
import { CompactingWidget, ItemView, OptimisticUserBubble } from "../TranscriptItems";
import {
  shouldPaintTranscriptLifecycle,
  transcriptRestoreCaption,
} from "../transcriptLoadingPresentation";
import { transcriptRowContainment } from "../transcriptMotion";
import {
  type ConversationEmptyContext,
  type ConversationEmptyKind,
  ConversationEmptyState,
  ScrollbackLoadingSkeleton,
  TranscriptLoadingFill,
  TranscriptSkeleton,
} from "../TranscriptPlaceholders";
import { shouldShowScrollbackLoadingSkeleton } from "../transcriptViewport";
import type { TurnForkPoint } from "../turnForkPoints";
import { shouldShowQuietBadge } from "../turnWaiting";
import {
  isRunningTool,
  SCROLLBACK_IDLE_BOUNDARY_HEIGHT,
  ThinkingIndicator,
  toolLocateFlash,
} from "./TranscriptTailIndicators";

export interface TranscriptContentProps {
  sessionId: string;
  status: Status;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  desktopNavigation: boolean;
  managesScrollHistory: boolean;
  working: boolean;
  quietMin: number;
  waitingOnHuman: boolean;
  showTrailingDots: boolean;
  showLiveCompactionRequest: boolean;
  compacting: boolean;
  lastSig: string;
  crashDetail: string | null;
  conversationContext: ConversationEmptyContext;
  blockingTranscriptRestore: boolean;
  loading: boolean;
  items: RenderItem[];
  emptyPresentation: {
    kind: ConversationEmptyKind;
    preparing: boolean;
  } | null;
  pageFooter?: React.ReactNode;
  shortContentAtTop: boolean;
  optimisticMsgs: readonly PendingTranscriptMessage[];
  optimisticCmids: ReadonlySet<string>;
  mountedItems: RenderItem[];
  streamingRowKey: string | null;
  locatedToolKey: string | null;
  selectedToolKey: string | null;
  openTool: (key: string) => void;
  background: ReturnType<typeof useBackgroundTasks>;
  taskStops: ReturnType<typeof useStopStates>;
  desktopForkPoints: ReadonlyMap<string, TurnForkPoint> | undefined;
  recycledHeight: number;
  paging:
    | {
        beforeSeq: number | null;
        reachedStart: boolean;
      }
    | undefined;
  backfillingViewport: boolean;
  scrollbackFailed: boolean;
  scrollbackLoading: boolean;
  scrollbackFillHeight: number;
  showHistoryLoadingFill: boolean;
  viewportBackfillPaused: boolean;
  onRetryScrollback: () => void;
  onContinueViewportBackfill: () => void;
}

function TranscriptTailSection(props: TranscriptContentProps): React.JSX.Element {
  const {
    sessionId,
    provider,
    providerVersion,
    providerDigest,
    desktopNavigation,
    working,
    quietMin,
    waitingOnHuman,
    showTrailingDots,
    showLiveCompactionRequest,
    lastSig,
    pageFooter,
    shortContentAtTop,
    loading,
    items,
    optimisticMsgs,
  } = props;
  return (
    <>
      {/* column-reverse makes the first DOM child visually lowest.
                  Keep the page-turn footer next to the persistent Page Dock;
                  the flexible remainder belongs between short content and its
                  footer, never below the footer as a large dead zone. */}
      <Box
        aria-hidden
        data-transcript-tail-clearance
        sx={{
          height: `${mobileTranscriptTailGap}px`,
          flex: `0 0 ${mobileTranscriptTailGap}px !important`,
          pointerEvents: "none",
        }}
      />
      <TranscriptCachedCaption sessionId={sessionId} />
      {pageFooter}
      {shortContentAtTop && (
        <Box
          aria-hidden
          data-transcript-page-spacer
          sx={{
            flex: "1 1 0 !important",
            minHeight: 0,
            pointerEvents: "none",
            userSelect: "none",
            WebkitUserSelect: "none",
          }}
        />
      )}

      {/* Still-waiting row: after QUIET_BADGE_MIN of no turn activity
                (timeline growth or live terminal output) on a working turn,
                surface the silence + a REAL red Stop button. A silent pending
                tool is still quiet; an unanswered permission is a human wait. */}
      {shouldShowQuietBadge(working, quietMin, waitingOnHuman) && (
        <Box
          sx={{
            py: 0.625,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: 1,
            flexWrap: "wrap",
          }}
        >
          <Typography variant="caption" color="text.secondary">
            ⏱ 已等待 {quietMin} 分钟无响应
          </Typography>
          <Button
            size="small"
            variant="contained"
            color="error"
            startIcon={<Stop sx={{ fontSize: glyphSize(16) }} />}
            onClick={(): void => {
              importantHaptic();
              cancelTurn(sessionId);
            }}
            sx={{ textTransform: "none", minHeight: 28, py: 0.25 }}
          >
            中断
          </Button>
        </Box>
      )}
      {showTrailingDots && (
        <Box
          data-transcript-tail-row="activity"
          sx={{ py: 0.25, display: "flex", flexDirection: "column" }}
        >
          <ThinkingIndicator
            provider={provider}
            providerVersion={providerVersion}
            providerDigest={providerDigest}
            activityKey={lastSig}
          />
        </Box>
      )}
      {showLiveCompactionRequest && (
        <Box sx={{ py: 0.625, display: "flex", flexDirection: "column" }}>
          <CompactingWidget
            active
            provider={provider}
            providerVersion={providerVersion}
            providerDigest={providerDigest}
            desktop={desktopNavigation}
          />
        </Box>
      )}
      {/* Optimistic chat bubbles: newest-first in the DOM (column-reverse →
                they sit just above the latest real item / below the dots). */}
      {optimisticMsgs
        .slice()
        .reverse()
        .map((om) => (
          <Box
            key={optimisticQuestionKey(om)}
            data-key={optimisticQuestionKey(om)}
            sx={{ py: 0.625, display: "flex", flexDirection: "column" }}
          >
            <OptimisticUserBubble sessionId={sessionId} message={om} />
          </Box>
        ))}
      {loading && items.length === 0 && optimisticMsgs.length > 0 && (
        <Stack
          data-transcript-background-restore
          role="status"
          aria-live="polite"
          direction="row"
          spacing={1}
          alignItems="center"
          sx={{ py: 0.625, color: "text.secondary" }}
        >
          <CircularProgress size={desktopSize(13)} thickness={4} color="inherit" />
          <Typography variant="caption">Restoring earlier conversation…</Typography>
          <Button
            size="small"
            variant="text"
            onClick={() => void retrySessionHydration(sessionId)}
            sx={{ minHeight: 30, textTransform: "none" }}
          >
            Retry
          </Button>
        </Stack>
      )}
    </>
  );
}

function TranscriptRowsSection(props: TranscriptContentProps): React.JSX.Element {
  const {
    sessionId,
    status,
    provider,
    providerVersion,
    providerDigest,
    desktopNavigation,
    managesScrollHistory,
    optimisticCmids,
    mountedItems,
    streamingRowKey,
    locatedToolKey,
    selectedToolKey,
    openTool,
    background,
    taskStops,
    desktopForkPoints,
    recycledHeight,
    paging,
    backfillingViewport,
    scrollbackFailed,
    scrollbackLoading,
    scrollbackFillHeight,
    showHistoryLoadingFill,
    viewportBackfillPaused,
    onRetryScrollback,
    onContinueViewportBackfill,
  } = props;
  return (
    <>
      {mountedItems
        .slice()
        .reverse()
        .filter(
          (item) =>
            // Provenance (forked/continued) lives in Session Settings;
            // the conversation itself carries no branch mechanics.
            item.kind !== "forked" &&
            !(item.kind === "lifecycle" && !shouldPaintTranscriptLifecycle(item.status)) &&
            !(
              item.kind === "message" &&
              item.role === "user" &&
              item.cmid !== undefined &&
              optimisticCmids.has(item.cmid)
            ),
        )
        .map((item) => (
          <Box
            key={item.key}
            data-key={item.key}
            data-streaming-row={item.key === streamingRowKey ? "true" : undefined}
            {...(desktopNavigation
              ? {
                  "data-desktop-item": item.key,
                  tabIndex: -1,
                }
              : {})}
            sx={{
              py: 0.625,
              display: "flex",
              flexDirection: "column",
              // Settled text/tool rows stay independently painted so a
              // streamed sibling cannot expose a stale layer. Lazy
              // image rows keep layout containment only: iOS WebKit can
              // otherwise retain an empty off-screen paint layer and
              // hide the entire user bubble when it scrolls into view.
              contain: transcriptRowContainment(
                item.key === streamingRowKey || isRunningTool(item),
                item.kind === "message" && item.chunks.some((chunk) => chunk.type === "image"),
                desktopNavigation,
              ),
              color: locatedToolKey === item.key ? "primary.main" : undefined,
              animation:
                locatedToolKey === item.key ? `${toolLocateFlash} 1.4s ease-out` : undefined,
              borderRadius: locatedToolKey === item.key ? 1 : undefined,
              // Do not use content-visibility here. iOS WebKit can retain the
              // intrinsic height but skip painting a row when it is inside a
              // column-reverse scroller, leaving a large blank hole until the
              // user scrolls. Correct transcript rendering is more important
              // than avoiding paint for off-screen Markdown rows.
            }}
          >
            <ItemView
              item={item}
              streaming={item.key === streamingRowKey}
              sessionId={sessionId}
              status={status}
              provider={provider}
              providerVersion={providerVersion}
              providerDigest={providerDigest}
              desktop={desktopNavigation}
              selectedToolKey={selectedToolKey}
              onOpenTool={openTool}
              tasks={item.kind === "subagent" || item.kind === "call" ? background : undefined}
              stops={item.kind === "subagent" || item.kind === "call" ? taskStops : undefined}
              forkPoint={desktopForkPoints?.get(item.key)}
            />
          </Box>
        ))}
      {recycledHeight > 0 && (
        <Box
          aria-hidden
          data-transcript-recycled-spacer
          sx={{
            height: recycledHeight,
            flex: `0 0 ${recycledHeight}px`,
            pointerEvents: "none",
          }}
        />
      )}
      {/* The conversation's true first row: where it came from. */}
      {recycledHeight === 0 && (paging?.reachedStart ?? true) && (
        <InlineAncestorTranscript sessionId={sessionId} desktop={desktopNavigation} />
      )}
      {paging != null &&
        shouldShowScrollbackLoadingSkeleton({
          managed: managesScrollHistory,
          desktop: desktopNavigation,
          backfillingViewport,
          beforeSeq: paging.beforeSeq,
          reachedStart: paging.reachedStart,
        }) && (
          <ScrollbackLoadingSkeleton
            height={
              scrollbackFailed
                ? 44
                : scrollbackLoading
                  ? scrollbackFillHeight
                  : SCROLLBACK_IDLE_BOUNDARY_HEIGHT
            }
            loading={scrollbackLoading}
            failed={scrollbackFailed}
            onRetry={onRetryScrollback}
          />
        )}
      {!desktopNavigation && showHistoryLoadingFill && (
        <TranscriptLoadingFill
          label={transcriptRestoreCaption(viewportBackfillPaused ? "paused" : "backfill")}
          paused={viewportBackfillPaused}
          onContinue={viewportBackfillPaused ? onContinueViewportBackfill : undefined}
        />
      )}
    </>
  );
}

export function TranscriptContent(props: TranscriptContentProps): React.JSX.Element {
  const {
    sessionId,
    status,
    provider,
    providerVersion,
    providerDigest,
    desktopNavigation,
    crashDetail,
    conversationContext,
    blockingTranscriptRestore,
    emptyPresentation,
  } = props;
  return (
    <>
      {emptyPresentation?.kind === "preparing" || emptyPresentation?.kind === "blocked" ? (
        <ConversationEmptyState
          sessionId={sessionId}
          kind={emptyPresentation.kind}
          preparing={emptyPresentation.preparing}
          crashDetail={crashDetail}
          context={conversationContext}
          desktop={desktopNavigation}
        />
      ) : blockingTranscriptRestore ? (
        <TranscriptSkeleton
          desktop={desktopNavigation}
          provider={provider}
          providerVersion={providerVersion}
          providerDigest={providerDigest}
          onRetry={() => void retrySessionHydration(sessionId)}
        />
      ) : emptyPresentation !== null ? (
        <ConversationEmptyState
          sessionId={sessionId}
          kind={emptyPresentation.kind}
          preparing={emptyPresentation.preparing}
          sleeping={status === "exited"}
          context={conversationContext}
          desktop={desktopNavigation}
        />
      ) : (
        <>
          <TranscriptTailSection {...props} />
          <TranscriptRowsSection {...props} />
        </>
      )}
    </>
  );
}
