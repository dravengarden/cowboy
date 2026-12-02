import { Box, CircularProgress } from "@mui/material";
import { Suspense } from "react";
import { Markdown } from "../../Markdown";
import type { CodeLanguage } from "../../review/codeApi";
import type { ReviewBufferMode } from "../../review/ownedReviewBuffer";
import type { ReviewLineSelection } from "../../review/reviewLineSelection";
import type { useReviewSettings } from "../../review/reviewSettings";
import type { useOwnedReviewBuffer } from "../../review/useOwnedReviewBuffer";
import type { useOwnedReviewDiff } from "../../review/useOwnedReviewDiff";
import type { CodeInspectCandidate } from "./CodeViewer";
import { CodeViewer, type ReviewTarget } from "./DocumentView";
import { MermaidDiagram } from "./MermaidDiagram";
import { markdownPreviewSx } from "./reviewMarkdownPreview";
import { ReviewMediaPreview } from "./ReviewMediaPreview";
import type { ReviewPreviewKind } from "./reviewPreview";

export function DocumentBodyContent({
  sessionId,
  target,
  displayText,
  mediaPreview,
  previewKind,
  markdownPreview,
  settings,
  onMarkdownLink,
  hunks,
  hunkIndex,
  usingOwned,
  owned,
  diff,
  languageData,
  bufferMode,
  inspectCandidatesOrPoint,
  onSendSelection,
  lineSelection,
  toggleSelectedLine,
  persistVisibleLine,
  editorScrollKey,
  savedScrollTop,
  rememberScrollPosition,
}: {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  displayText: string;
  mediaPreview: boolean;
  previewKind: ReviewPreviewKind;
  markdownPreview: boolean;
  settings: ReturnType<typeof useReviewSettings>;
  onMarkdownLink: (href: string, event: React.MouseEvent) => boolean;
  hunks: number[];
  hunkIndex: number;
  usingOwned: boolean;
  owned: ReturnType<typeof useOwnedReviewBuffer>;
  diff: ReturnType<typeof useOwnedReviewDiff>;
  languageData: CodeLanguage | undefined;
  bufferMode: ReviewBufferMode | undefined;
  inspectCandidatesOrPoint: (candidates: CodeInspectCandidate[], anchor: { top: number; left: number }) => void;
  onSendSelection?: ((message: string) => void) | undefined;
  lineSelection: ReviewLineSelection | undefined;
  toggleSelectedLine: (line: number) => void;
  persistVisibleLine: (line: number) => void;
  editorScrollKey: string;
  savedScrollTop: number | undefined;
  rememberScrollPosition: (key: string, top: number) => void;
}): React.JSX.Element {
  return (
    <>
        {mediaPreview && (previewKind === "image" || previewKind === "svg")
          ? (
            <ReviewMediaPreview
              key={`${sessionId}:${target.path}`}
              sessionId={sessionId}
              path={target.path}
              kind={previewKind}
            />
          )
          : previewKind === "mermaid"
          ? (
            <MermaidDiagram
              key={`${sessionId}:${target.path}`}
              source={displayText}
            />
          )
          : markdownPreview
          ? (
            <Box
              component="article"
              data-markdown-review-preview
              sx={markdownPreviewSx(settings.markdownSoftWrap)}
            >
              {
                /* Off by default: code blocks and tables scroll natively.
                   On fits them to the column, so the peek holds no nested
                   iOS ScrollViews (docs/mobile-spatial-presentation.md 4.2). */
              }
              <Markdown
                text={displayText}
                touchWrap={settings.markdownSoftWrap}
                frontmatter
                onLinkClick={onMarkdownLink}
              />
            </Box>
          )
          : (
            <Suspense
              fallback={
                <Box sx={{ display: "grid", placeItems: "center", height: 1 }}>
                  <CircularProgress size={24} />
                </Box>
              }
            >
              <CodeViewer
                sessionId={sessionId}
                text={displayText}
                kind={target.kind}
                path={target.path}
                softWrap={settings.softWrap}
                fontSize={settings.codeFontSize}
                revealLine={target.kind === "diff"
                  ? hunks[hunkIndex]
                  : target.revealLine}
                revealRange={target.kind === "source"
                  ? target.revealRange
                  : undefined}
                revealRequestId={target.kind === "source"
                  ? target.revealRequestId
                  : undefined}
                languageData={target.kind === "source"
                  ? usingOwned ? owned.language : languageData
                  : undefined}
                diagnostics={settings.diagnostics}
                inlayHints={settings.inlayHints}
                semanticHighlighting={settings.semanticHighlighting}
                onInspect={bufferMode && bufferMode !== "unavailable" &&
                    (target.kind === "source" ||
                      (target.kind === "diff" && (usingOwned
                        ? !!diff.projection && !!owned.identity
                        : target.scope === "unstaged")))
                  ? inspectCandidatesOrPoint
                  : undefined}
                mapDiffPoint={usingOwned ? diff.point : undefined}
                {...(onSendSelection
                  ? {
                    selection: lineSelection,
                    onToggleLine: toggleSelectedLine,
                  }
                  : {})}
                onVisibleLine={target.kind === "source"
                  ? persistVisibleLine
                  : undefined}
                scrollRestoreKey={editorScrollKey}
                savedScrollTop={savedScrollTop}
                onScrollTopChange={rememberScrollPosition}
              />
            </Suspense>
          )}

    </>
  );
}
