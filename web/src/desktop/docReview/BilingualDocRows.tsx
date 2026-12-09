import { useMemo } from "react";
import { Box, Stack } from "@mui/material";
import { Markdown } from "../../Markdown";
import { Notice, useUiTokens } from "../../ui";
import { BilingualTable } from "./BilingualTable";
import { CanonicalBlock, TranslatedCell, type BlockRenderContext } from "./BlockMarkdown";
import type { useDocReviewController } from "./useDocReviewController";
import { blockId, blockTranslation } from "./translationModel";
import type { DocumentBlock } from "./blockSegmenter";
import type { ReadingMode } from "./annotations";

type ReviewController = ReturnType<typeof useDocReviewController>;
type Controller = Pick<ReviewController, "viewport" | "translation" | "parsed" | "blocks" | "reviewed" | "current" | "move"> & {
  reading: Pick<ReviewController["reading"], "mode">;
};
function DocBlock({
  block,
  c,
  context,
  mode,
}: {
  block: DocumentBlock;
  c: Controller;
  context: BlockRenderContext;
  mode: ReadingMode;
}) {
  if (block.table)
    return (
      <BilingualTable
        block={block}
        mode={mode}
        wide={c.viewport.wide}
        results={c.translation.results}
        context={context}
        retry={() => c.translation.retry(block.index)}
      />
    );
  if (!block.translatable || mode === "en")
    return <CanonicalBlock block={block} context={context} />;
  const translated = (
    <TranslatedCell
      enMarkdown={block.enMarkdown}
      state={blockTranslation(c.translation.results, blockId(block.index))}
      context={context}
      retry={() => c.translation.retry(block.index)}
      englishVisible={mode === "bilingual"}
    />
  );
  return (
    <Box
      data-doc-pair
      sx={{
        display: "grid",
        gridTemplateColumns:
          mode === "bilingual" && c.viewport.wide
            ? "minmax(0, 1fr) minmax(0, 1fr)"
            : "minmax(0, 1fr)",
        gap: 1,
        minWidth: 0,
      }}
    >
      {mode === "bilingual" && (
        <Box lang="en" sx={{ minWidth: 0 }}>
          <CanonicalBlock block={block} context={context} />
        </Box>
      )}
      <Box
        lang="zh-CN"
        sx={{
          minWidth: 0,
          ...(mode === "bilingual"
            ? {
                bgcolor: "action.hover",
                p: 0.75,
                ...(c.viewport.wide ? {} : { borderLeft: "2px solid", borderColor: "divider" }),
              }
            : {}),
        }}
      >
        {translated}
      </Box>
    </Box>
  );
}

export function BilingualDocRows({
  c,
  openPath,
}: {
  c: Controller;
  openPath?: (path: string) => void;
}) {
  const tokens = useUiTokens();
  const definitions = c.parsed?.document?.definitions;
  const context = useMemo<BlockRenderContext>(
    () => ({
      definitions: definitions ?? [],
      onLinkClick: (href) => {
        const footnote = /^#doc-footnote-(\d+)$/.exec(href);
        if (footnote) {
          c.viewport.rowRefs.current[Number(footnote[1])]?.scrollIntoView({ block: "nearest" });
          return true;
        }
        return false;
      },
      ...(openPath ? { openPath } : {}),
    }),
    [definitions, openPath, c.viewport.rowRefs],
  );
  const mode = c.translation.degradedReason ? "en" : c.reading.mode;
  if (!c.parsed?.document)
    return (
      <>
        {c.parsed?.error && (
          <Notice tone="warning">
            Block indexing unavailable; showing English. {c.parsed.error}
          </Notice>
        )}
        <Markdown text={c.reviewed.text} />
      </>
    );
  return (
    <Stack ref={c.viewport.contentRef} gap={0.5} sx={{ minWidth: 0 }}>
      {c.blocks.map((block) => (
        <Box
          key={`${block.blockHash}:${block.occurrence}`}
          data-doc-block-index={block.index}
          data-doc-block-kind={block.kind}
          data-doc-current={block.index === c.current ? "true" : undefined}
          id={block.kind === "definition" ? `doc-footnote-${block.index}` : undefined}
          ref={(el) => {
            c.viewport.rowRefs.current[block.index] = el as HTMLElement | null;
          }}
          onClick={() => c.move(block.index, false)}
          sx={{
            p: 0.5,
            minWidth: 0,
            overflowWrap: "anywhere",
            bgcolor: block.index === c.current ? tokens.surface.subtle : undefined,
          }}
        >
          <DocBlock block={block} c={c} context={context} mode={mode} />
        </Box>
      ))}
    </Stack>
  );
}
