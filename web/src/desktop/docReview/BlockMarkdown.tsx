import { memo, useMemo, useState } from "react";
import { Box, Chip, Skeleton, Stack } from "@mui/material";
import { Markdown } from "../../Markdown";
import { Action, Keycap, Text, UI_FONT_FAMILY, uiSize } from "../../ui";
import type { DocumentBlock, DocumentDefinition } from "./blockSegmenter";
import { markdownWithDefinitions, verificationAnchors } from "./blockReferences";
import { type TranslationState, translationFailureReason } from "./translationModel";

export interface BlockRenderContext {
  definitions: readonly DocumentDefinition[];
  onLinkClick: (href: string, event: React.MouseEvent) => boolean;
  openPath?: (path: string) => void;
}

export const BlockMarkdown = memo(function BlockMarkdown({
  text,
  context,
}: {
  text: string;
  context: BlockRenderContext;
}) {
  const markdown = useMemo(
    () => markdownWithDefinitions(text, context.definitions),
    [text, context.definitions],
  );
  return <Markdown text={markdown} onLinkClick={context.onLinkClick} />;
});

export function CanonicalBlock({
  block,
  context,
}: {
  block: DocumentBlock;
  context: BlockRenderContext;
}) {
  if (
    ["frontmatter", "html", "definition"].includes(block.kind) ||
    (!block.translatable && context.definitions.some((d) => d.index === block.index))
  ) {
    return (
      <Box
        component="pre"
        sx={{
          m: 0,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          fontFamily: UI_FONT_FAMILY.mono,
          color: "text.secondary",
        }}
      >
        {block.enMarkdown}
      </Box>
    );
  }
  // Do not append definitions to a fenced or truncated code/math block.
  // Those opaque slices must render from their exact source once.
  if (["code", "math", "thematicBreak"].includes(block.kind))
    return <Markdown text={block.enMarkdown} />;
  const anchors = block.translatable ? verificationAnchors(block.enMarkdown) : [];
  return (
    <>
      <BlockMarkdown text={block.enMarkdown} context={context} />
      {anchors.length > 0 && (
        <Stack direction="row" gap={0.5} flexWrap="wrap" aria-label="Declared verification anchors">
          {anchors.map((a, i) => (
            <Chip
              key={i}
              size="small"
              variant="outlined"
              label={`${a.kind}: ${a.identity}`}
              title="Declared verification anchor (not executed by the reader)"
              {...(a.path && context.openPath
                ? { onClick: () => context.openPath?.(a.path!) }
                : {})}
            />
          ))}
        </Stack>
      )}
    </>
  );
}

export function TranslatedCell({
  enMarkdown,
  state,
  context,
  retry,
  englishVisible,
}: {
  enMarkdown: string;
  state: TranslationState;
  context: BlockRenderContext;
  retry: () => void;
  englishVisible: boolean;
}) {
  const [inspectEnglish, setInspectEnglish] = useState(false);
  if (state.status === "pending")
    return (
      <Box aria-label="Translation pending" aria-busy sx={{ p: 0.5 }}>
        {!englishVisible && <BlockMarkdown text={enMarkdown} context={context} />}
        <Skeleton animation="wave" width="85%" />
        <Skeleton animation="wave" width="62%" />
      </Box>
    );
  if (state.status === "failed") {
    const reason = translationFailureReason(state);
    return (
      <Stack gap={0.5} alignItems="flex-start">
        {!englishVisible && <BlockMarkdown text={enMarkdown} context={context} />}
        <Action
          variant="ghost"
          onClick={retry}
          dataAttributes={{ "data-doc-translation-failure": state.failure_code ?? "upstream" }}
          sx={{ color: "text.secondary", whiteSpace: "normal", textAlign: "left" }}
        >
          Translation failed · {reason} <Keycap keys="R" />
        </Action>
      </Stack>
    );
  }
  return (
    <Stack gap={0.5}>
      {state.status === "unverified" && (
        <Stack direction="row" gap={uiSize(4)} alignItems="center" flexWrap="wrap">
          <Chip
            size="small"
            color="warning"
            variant="outlined"
            label="Unverified"
            title={state.unverified_reason ?? "Preservation could not be verified"}
          />
          <Action variant="ghost" onClick={() => setInspectEnglish((v) => !v)}>
            {inspectEnglish ? "ZH" : "EN"}
          </Action>
          <Action variant="ghost" onClick={retry}>
            Retry <Keycap keys="R" />
          </Action>
        </Stack>
      )}
      <BlockMarkdown
        text={
          inspectEnglish && state.status === "unverified"
            ? enMarkdown
            : state.translated_md || enMarkdown
        }
        context={context}
      />
      {state.status === "verified" && (
        <Text tone="muted" sx={{ fontSize: "0.7em" }}>
          Verified
        </Text>
      )}
    </Stack>
  );
}
