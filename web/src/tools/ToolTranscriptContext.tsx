import {
  Code,
  Construction,
  ExpandMore,
  ExtensionOutlined,
  Folder,
  Search,
  Terminal, CallSplitOutlined, ForwardToInboxOutlined } from "@mui/icons-material";
import {
  Box,
  ButtonBase,
  CircularProgress,
  keyframes,
  Stack,
  Typography,
} from "@mui/material";
import type React from "react";
import { useState } from "react";
import { type ContentChunk, isHumanPrompt, type RenderItem } from "../derive";
import { Markdown } from "../Markdown";
import { desktopSize } from "../surface/desktopSize";

export function toolIcon(kind: string, inheritColor = false): React.ReactElement {
  // The tool-card leading icon tracks the status color when inheritColor is
  // set (otherwise theme accent) and scales with the reading-size setting via
  // `fontSize="inherit"`.
  const props = inheritColor
    ? { fontSize: "inherit" as const }
    : { fontSize: "inherit" as const, color: "primary" as const };
  switch (kind) {
    case "read":
      return <Folder {...props} />;
    case "edit":
      return <Code {...props} />;
    case "execute":
      return <Terminal {...props} />;
    case "search":
      return <Search {...props} />;
    case "mcp":
      return <ExtensionOutlined {...props} />;
    // Link rows (v4 L69): a fork reads as a branch, a call/review/delegation
    // as a hand-off — never the generic wrench.
    case "fork":
      return <CallSplitOutlined {...props} />;
    case "call":
      return <ForwardToInboxOutlined {...props} />;
    default:
      return <Construction {...props} />;
  }
}

export type ToolContextBlock = {
  key: string;
  tone: "prose" | "thought" | "user";
  text: string;
};

export type FollowingToolPhase = "settled" | "running" | "ready";

export const nextToolArrival = keyframes`
  0% { opacity: .68; transform: translateY(3px); }
  100% { opacity: 1; transform: translateY(0); }
`;

export function toolContextBlocks(items: RenderItem[]): ToolContextBlock[] {
  const blocks: ToolContextBlock[] = [];
  for (const item of items) {
    let tone: ToolContextBlock["tone"] | null = null;
    let text = "";
    if (item.kind === "message") {
      tone = item.role === "user"
        ? (isHumanPrompt(item.origin) ? "user" : "thought")
        : "prose";
      text = item.chunks
        .filter((chunk): chunk is Extract<ContentChunk, { type: "text" }> =>
          chunk.type === "text"
        )
        .map((chunk) => chunk.text)
        .join("\n\n");
    } else if (item.kind === "thought") {
      tone = "thought";
      text = item.sections.join("\n\n");
    } else if (item.kind === "lifecycle" && item.detail) {
      tone = "thought";
      text = item.detail;
    }
    if (!tone || !text.trim()) continue;
    const previous = blocks.at(-1);
    if (previous?.tone === tone) {
      previous.text += `\n\n${text}`;
    } else {
      blocks.push({ key: item.key, tone, text });
    }
  }
  return blocks;
}

export function ToolTranscriptContext({
  items,
  position,
  phase = "settled",
  defaultOpen = false,
}: {
  items: RenderItem[];
  position: "before" | "after";
  phase?: FollowingToolPhase;
  defaultOpen?: boolean;
}): React.JSX.Element | null {
  const blocks = toolContextBlocks(items);
  const [open, setOpen] = useState(defaultOpen);
  const activeFollowing = position === "after" && phase !== "settled";
  if (blocks.length === 0 && !activeFollowing) return null;
  const label = position === "before" ? "Before this tool" : "After this tool";
  const preview = blocks
    .map((block) =>
      block.text
        .replace(/```[\s\S]*?```/gu, "Code")
        .replace(/[*_~`>#]/gu, "")
        .replaceAll("[", "")
        .replaceAll("]", "")
        .replace(/^[-+]\s+/gu, "")
        .replace(/\s+/gu, " ")
        .trim()
    )
    .filter(Boolean)
    .join(" · ");
  const statusText = phase === "running"
    ? "Working on the next step…"
    : phase === "ready"
    ? "Next tool ready"
    : "";
  const summary = preview || statusText;
  const canExpand = blocks.length > 0;
  return (
    <Box
      aria-label={`${
        position === "before" ? "Previous" : "Following"
      } transcript context`}
      sx={{
        border: 1,
        borderColor: open ? "divider" : "transparent",
        bgcolor: open ? "action.hover" : "transparent",
        borderRadius: 1.5,
        overflow: "hidden",
        transition: "background-color .18s ease, border-color .18s ease",
        ...(phase === "ready" &&
          { animation: `${nextToolArrival} .28s cubic-bezier(.2,.8,.2,1) 1` }),
      }}
    >
      <ButtonBase
        aria-expanded={open}
        disabled={!canExpand}
        onClick={(): void => setOpen((value) => !value)}
        sx={{
          width: "100%",
          minHeight: 48,
          px: 1.25,
          py: 0.75,
          display: "grid",
          gridTemplateColumns: "1fr auto",
          columnGap: 1,
          textAlign: "left",
          alignItems: "center",
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="overline"
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 0.625,
              color: "text.disabled",
              lineHeight: 1.35,
            }}
          >
            {label}
            {phase === "running" && (
              <CircularProgress size={desktopSize(10)} thickness={5} color="inherit" />
            )}
          </Typography>
          {!open && (
            <Typography
              variant="body2"
              sx={{
                mt: 0.25,
                color: "text.secondary",
                fontWeight: 600,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {summary}
            </Typography>
          )}
        </Box>
        {canExpand && (
          <ExpandMore
            sx={{
              color: "text.secondary",
              transform: open ? "rotate(180deg)" : "none",
              transition: "transform .2s cubic-bezier(.2,.8,.2,1)",
            }}
          />
        )}
      </ButtonBase>
      {open && (
        <Stack
          spacing={1}
          sx={{
            px: 1.25,
            pb: 1.25,
          }}
        >
          {blocks.map((block) => (
            <Box
              key={block.key}
              sx={block.tone === "user"
                ? {
                  bgcolor: "action.selected",
                  borderRadius: 1.25,
                  px: 1,
                  py: 0.5,
                  color: "text.primary",
                }
                : block.tone === "thought"
                ? { fontSize: "0.88em", color: "text.secondary" }
                : { color: "text.primary" }}
            >
              <Markdown text={block.text} />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}


