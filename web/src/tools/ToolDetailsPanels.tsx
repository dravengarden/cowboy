import { cssTint, tokenVar } from "../ui/themes/variables";
import { ScrollEdges } from "@cowboy/app-shell";
import { Box, ButtonBase, Skeleton, Stack, Typography } from "@mui/material";

import type { RefObject } from "react";
import { glyphSize } from "../surface/desktopSize";
import { UI_RADIUS } from "../ui/tokens/designTokens";
import { CodeView, Labeled } from "./blocks";
import { toolCopyText, toolHeading, toolVariantLabel } from "./presentation";
import { ToolBody, type ToolCtx } from "./registry";
import type { ToolItem, ToolRun } from "./runs";
import { ShellCommandPreview } from "./ShellCommandPreview";
import { extractRawShellCommand } from "./shellPreview";

export function ToolDetailsFormatBody({
  item,
  ctx,
  raw,
  rawOnly,
  running,
  desktop,
  detailReady,
  provider,
  providerVersion,
  providerDigest,
  onToggleRaw,
}: {
  item: ToolItem;
  ctx: ToolCtx;
  raw: boolean;
  rawOnly: boolean;
  running: boolean;
  desktop: boolean;
  detailReady: boolean;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  onToggleRaw: (isRaw: boolean) => void;
}): React.JSX.Element {
  return (
    <Box sx={{ borderTop: 1, borderColor: "divider", pt: 1 }}>
      {!rawOnly && (
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ mb: 0.75, flexWrap: "wrap", gap: 0.75 }}
        >
          <Typography variant="caption" color="text.disabled">
            {toolVariantLabel({
              provider,
              providerVersion,
              providerDigest,
              toolName: item.toolName,
              kind: item.toolKind,
              title: item.title,
              rawInput: item.rawInput,
            })}
          </Typography>
          <Stack direction="row" alignItems="center" spacing={0.25}>
            <Box
              role="group"
              aria-label="Tool detail view"
              sx={{
                display: "flex",
                p: 0.25,
                borderRadius: 1.25,
                bgcolor: "action.hover",
              }}
            >
              {[false, true].map((isRaw) => (
                <ButtonBase
                  key={String(isRaw)}
                  aria-pressed={raw === isRaw}
                  onClick={(): void => onToggleRaw(isRaw)}
                  sx={{
                    minHeight: 32,
                    "@media (pointer: coarse)": { minHeight: 44 },
                    px: 1,
                    borderRadius: 1,
                    fontSize: "0.6875rem",
                    fontWeight: raw === isRaw ? 700 : 500,
                    color: raw === isRaw ? "text.primary" : "text.disabled",
                    bgcolor: raw === isRaw ? "background.paper" : "transparent",
                    boxShadow: raw === isRaw ? 1 : 0,
                  }}
                >
                  {isRaw ? "Raw" : "Formatted"}
                </ButtonBase>
              ))}
            </Box>
          </Stack>
        </Stack>
      )}
      {!detailReady ? (
        // The tool inspector is also a touch reading surface: keep its
        // short text lines at the shared 16px-root reading scale.
        <Stack spacing={0.75} role="status" aria-label="Loading tool details">
          {["92%", "78%", "86%"].map((width) => (
            <Skeleton
              key={width}
              aria-hidden
              variant="rounded"
              animation="wave"
              width={width}
              height={glyphSize(12)}
              sx={{ borderRadius: `${UI_RADIUS.inset}px`, flexShrink: 0 }}
            />
          ))}
        </Stack>
      ) : raw ? (
        <Stack spacing={1}>
          {item.rawInput !== undefined && (
            <Labeled label="Input">
              <CodeView
                code={JSON.stringify(item.rawInput, null, 2) ?? String(item.rawInput)}
                lang="json"
                maxHeight={desktop ? 640 : 360}
                touchWrap={!rawOnly}
              />
            </Labeled>
          )}
          {item.content !== undefined && (
            <Labeled label="Output">
              <CodeView
                code={JSON.stringify(item.content, null, 2) ?? String(item.content)}
                lang="json"
                maxHeight={desktop ? 640 : 360}
                touchWrap={!rawOnly}
              />
            </Labeled>
          )}
          {item.content === undefined && (
            <Typography variant="body2" color="text.secondary" role="status">
              {running ? "Waiting for tool result…" : "No result was recorded for this call."}
            </Typography>
          )}
        </Stack>
      ) : (
        <Box>
          <ToolBody key={item.key} ctx={ctx} />
        </Box>
      )}
    </Box>
  );
}

export function ToolDetailsHistoryRail({
  historyRef,
  runs,
  runIndex,
  historyComplete,
  provider,
  onSelect,
}: {
  historyRef: RefObject<HTMLElement | null>;
  runs: ToolRun[];
  runIndex: number;
  historyComplete: boolean;
  provider: string;
  onSelect: (tool: ToolItem) => void;
}): React.JSX.Element {
  return (
    <Box
      component="nav"
      ref={historyRef}
      aria-label="Tool run history"
      sx={{
        minWidth: 0,
        minHeight: 0,
        overflowY: "auto",
        borderRight: 1,
        borderColor: "divider",
        bgcolor: cssTint(tokenVar("surface.canvas"), 0.52),
        userSelect: "none",
      }}
    >
      <Box
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 1,
          px: 1.5,
          py: 1.25,
          bgcolor: "background.paper",
          borderBottom: 1,
          borderColor: "divider",
        }}
      >
        <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 800 }}>
          Agent history
        </Typography>
        <Typography variant="caption" display="block" color="text.disabled">
          {runs.length} runs{historyComplete ? "" : "+"} · newest agent activity last
        </Typography>
      </Box>
      <Stack sx={{ py: 0.5 }}>
        {runs.map((candidate, candidateIndex) => {
          const active = candidateIndex === runIndex;
          const candidateTool = candidate.tools[0];
          if (!candidateTool) return null;
          const candidateHeading = toolHeading({
            provider,
            toolName: candidateTool.toolName,
            kind: candidateTool.toolKind,
            title: candidateTool.title,
            rawInput: candidateTool.rawInput,
          });
          const candidateShellCommand =
            !candidate.server && candidateTool.toolKind === "execute"
              ? extractRawShellCommand(candidateTool.rawInput)
              : null;
          const candidateSummary = candidateShellCommand
            ? ""
            : toolCopyText({
                title: candidateTool.title,
                toolName: candidateTool.toolName,
                rawInput: candidateTool.rawInput,
              })
                .split("\n", 1)[0]
                ?.replace(/\s+/g, " ")
                .trim() || candidateHeading;
          return (
            <ButtonBase
              key={candidate.key}
              data-tool-run-index={candidateIndex}
              aria-current={active ? "step" : undefined}
              onClick={(): void => onSelect(candidateTool)}
              sx={{
                minHeight: 50,
                px: 1.5,
                py: 0.75,
                display: "grid",
                gridTemplateColumns: "32px minmax(0, 1fr) auto",
                gap: 1,
                alignItems: "center",
                textAlign: "left",
                bgcolor: active ? "action.selected" : "transparent",
                "&:hover": { bgcolor: "action.hover" },
                "&:focus-visible": {
                  outline: "2px solid",
                  outlineColor: "primary.main",
                  outlineOffset: -2,
                },
              }}
            >
              <Typography
                variant="caption"
                color={active ? "primary.main" : "text.disabled"}
                sx={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
              >
                {candidateIndex + 1}
              </Typography>
              <Box sx={{ minWidth: 0 }}>
                {candidateShellCommand ? (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{ fontWeight: active ? 600 : 400 }}
                  >
                    <ShellCommandPreview command={candidateShellCommand} maxLines={2} />
                  </Typography>
                ) : (
                  <Typography
                    variant="body2"
                    noWrap
                    sx={{
                      fontFamily:
                        candidateTool.toolKind === "execute"
                          ? "ui-monospace, SFMono-Regular, Menlo, monospace"
                          : "inherit",
                      fontWeight: active ? 750 : 550,
                    }}
                  >
                    {candidateSummary}
                  </Typography>
                )}
                <Typography variant="caption" color="text.disabled" display="block" noWrap>
                  {candidateHeading}
                  {candidate.tools.length > 1 ? ` · ${candidate.tools.length} calls` : ""}
                </Typography>
              </Box>
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  bgcolor:
                    candidateTool.status === "failed"
                      ? "error.main"
                      : candidateTool.status === "in_progress" ||
                          candidateTool.status === "pending"
                        ? "warning.main"
                        : "success.main",
                }}
              />
            </ButtonBase>
          );
        })}
      </Stack>
      <ScrollEdges top={false} />
    </Box>
  );
}
