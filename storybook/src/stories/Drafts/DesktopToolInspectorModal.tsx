import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CheckCircleOutlineOutlined,
  ErrorOutlineOutlined,
  FormatQuoteOutlined,
  HourglassEmptyOutlined,
  KeyboardArrowDownOutlined,
  KeyboardArrowUpOutlined,
  TerminalOutlined,
  WidgetsOutlined,
} from "@mui/icons-material";
import { resultText } from "@cowboy/web/tools/result";
import type { RenderItem } from "@cowboy/web/components";
import {
  Action,
  Keycap,
  Overlay,
  Stack,
  StatusBadge,
  StatusDot,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import { RedesignedToolDetailPanel } from "./RedesignedTranscriptParts";
import { isBrowserChord, isKeyOwnedElsewhere } from "./desktopKeyOwnership";

export type ToolRenderItem = Extract<RenderItem, { kind: "tool" }>;

export interface WidgetCheckItem {
  readonly label: string;
  readonly scope: string;
  readonly value: string;
  readonly tone: "success" | "info" | "warning" | "error";
}

export interface ToolInspectPayload {
  readonly kind: "tool";
  readonly tools: readonly ToolRenderItem[];
  readonly initialIndex: number;
  readonly provider: string;
  readonly sessionLabel?: string | undefined;
}

export interface WidgetInspectPayload {
  readonly kind: "widget";
  readonly title: string;
  readonly summary: string;
  readonly handle: string;
  readonly age: string;
  readonly checks: readonly WidgetCheckItem[];
  readonly detailNote?: string | undefined;
}

export type InspectorPayload = ToolInspectPayload | WidgetInspectPayload;

export interface DesktopToolInspectorModalProps {
  payload: InspectorPayload;
  onQuoteToPrompt?: ((citation: string) => void) | undefined;
  onClose: () => void;
  onNotify?: ((msg: string) => void) | undefined;
}

function summarizeToolCitation(item: ToolRenderItem): string {
  const output = resultText(item.content).slice(0, 260);
  const cmd =
    item.rawInput && typeof item.rawInput === "object" && "command" in item.rawInput
      ? String((item.rawInput as Record<string, unknown>).command)
      : item.title;
  return `[Tool · ${item.toolName} · ${item.status}]\n${cmd}${output ? `\n---\n${output}` : ""}`;
}

/**
 * Zero-Reflow Keyboard-First Tool & Widget Inspector Modal:
 * - Replaces inline Transcript expansion (eliminating virtualizer height jumps
 *   and narrow-pane cramping in 1+2 / 2×2 tiling layouts).
 * - Navigate all tools in the turn via `j`/`k` (or `[`/`]`) without closing.
 * - Press `>` to quote the command/output directly into the active Prompt
 *   (bare `Q` is reserved: it becomes `⌘Q` while Command is released).
 */
export function DesktopToolInspectorModal({
  payload,
  onQuoteToPrompt,
  onClose,
  onNotify,
}: DesktopToolInspectorModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [toolIdx, setToolIdx] = useState(
    payload.kind === "tool"
      ? Math.max(0, Math.min(payload.tools.length - 1, payload.initialIndex))
      : 0,
  );
  const [widgetView, setWidgetView] = useState<"formatted" | "raw">("formatted");

  useEffect(() => {
    if (payload.kind === "tool") {
      setToolIdx(Math.max(0, Math.min(payload.tools.length - 1, payload.initialIndex)));
    }
  }, [payload]);

  const activeTool =
    payload.kind === "tool" ? (payload.tools[toolIdx] ?? payload.tools[0]) : undefined;

  const quoteActive = () => {
    if (!onQuoteToPrompt) return;
    if (payload.kind === "tool" && activeTool) {
      onQuoteToPrompt(summarizeToolCitation(activeTool));
      onNotify?.(`Quoted ${activeTool.toolName} output into Prompt`);
      onClose();
    } else if (payload.kind === "widget") {
      const summaryLines = payload.checks
        .map((c) => `- ${c.label} (${c.scope}): ${c.value}`)
        .join("\n");
      onQuoteToPrompt(`[Widget · #${payload.handle} · ${payload.title}]\n${summaryLines}`);
      onNotify?.(`Quoted #${payload.handle} summary into Prompt`);
      onClose();
    }
  };

  // K-06: the inspector takes DOM focus on open (nothing types into the
  // Prompt behind it) and hands it back on close.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const keysRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keysRef.current = (event: KeyboardEvent): void => {
    // R3-08/L82: the shared ownership rule — IME, and any layer opened above
    // the inspector (its own Overlay is not "above"), own the key.
    if (isKeyOwnedElsewhere(event, { owner: rootRef.current, ownsDescendantLayers: true, ignoreOwnRegions: true, yieldChordsInText: true }))
      return;
    // Browser/OS chords (`⇧Esc`, `⌘W`, …) always pass through.
    if (isBrowserChord(event)) return;
    if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    // C-03: browser/OS chords (⌘Q, ⌘W, ⌘R…) are never the inspector's.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const el = event.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;

    if (payload.kind === "tool" && payload.tools.length > 1) {
      if (event.key === "j" || event.key === "ArrowDown" || event.key === "]") {
        event.preventDefault();
        setToolIdx((prev) => (prev + 1) % payload.tools.length);
        return;
      }
      if (event.key === "k" || event.key === "ArrowUp" || event.key === "[") {
        event.preventDefault();
        setToolIdx((prev) => (prev - 1 + payload.tools.length) % payload.tools.length);
        return;
      }
    }
    if (payload.kind === "widget" && (event.code === "KeyV" || event.key.toLowerCase() === "v")) {
      event.preventDefault();
      setWidgetView((v) => (v === "formatted" ? "raw" : "formatted"));
      return;
    }
    if (event.key === ">" && onQuoteToPrompt) {
      event.preventDefault();
      quoteActive();
    }
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keysRef.current(event);
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const modalTitle =
    payload.kind === "tool"
      ? activeTool
        ? `${activeTool.toolName} · ${activeTool.title}`
        : "Tool Inspector"
      : payload.title;

  const modalSubtitle =
    payload.kind === "tool"
      ? `${payload.sessionLabel ?? payload.provider} · Tool ${String(toolIdx + 1)} of ${String(payload.tools.length)}`
      : `#${payload.handle} · ${payload.summary} · ${payload.age}`;

  return (
    <Box
      ref={rootRef}
      tabIndex={-1}
      data-ui-tool-inspector="open"
      data-ui-inspector-kind={payload.kind}
      sx={{ display: "flex", flexDirection: "column", maxWidth: "100%", maxHeight: "100%", outline: "none" }}
    >
      <Overlay
        intent="inspector"
        surface="desktop"
        title={modalTitle}
        subtitle={modalSubtitle}
        onClose={onClose}
        // The footer buttons carry j/k/> once each (C-07); no duplicate legend.
        shortcuts={[]}
        footer={
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              gap: uiSize(8),
            }}
          >
            <Stack direction="row" gap="xs" align="center">
              {payload.kind === "tool" && payload.tools.length > 1 ? (
                <>
                  <Action
                    variant="secondary"
                    shortcut="k"
                    icon={<KeyboardArrowUpOutlined sx={{ fontSize: uiSize(13.5) }} />}
                    onClick={() =>
                      setToolIdx((prev) => (prev - 1 + payload.tools.length) % payload.tools.length)
                    }
                  >
                    Prev
                  </Action>
                  <Action
                    variant="secondary"
                    shortcut="j"
                    icon={<KeyboardArrowDownOutlined sx={{ fontSize: uiSize(13.5) }} />}
                    onClick={() => setToolIdx((prev) => (prev + 1) % payload.tools.length)}
                  >
                    Next
                  </Action>
                  <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.sm, ml: uiSize(4) }}>
                    {`${String(toolIdx + 1)} / ${String(payload.tools.length)}`}
                  </Text>
                </>
              ) : null}
            </Stack>
            <Stack direction="row" gap="xs" align="center">
              {onQuoteToPrompt ? (
                <Action
                  variant="secondary"
                  shortcut=">"
                  icon={<FormatQuoteOutlined sx={{ fontSize: uiSize(13.5) }} />}
                  onClick={quoteActive}
                >
                  Quote to Prompt
                </Action>
              ) : null}
            </Stack>
          </Box>
        }
      >
        {payload.kind === "tool" && activeTool ? (
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns:
                payload.tools.length > 1 ? `${uiSize(236)} minmax(0, 1fr)` : "minmax(0, 1fr)",
              gridTemplateRows: "minmax(0, 1fr)",
              gap: uiSize(12),
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            {payload.tools.length > 1 ? (
              <Box
                data-ui-inspector-rail="true"
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  gap: uiSize(3),
                  pr: uiSize(8),
                  borderRight: `1px solid ${tokens.border.subtle}`,
                  overflowY: "auto",
                  minHeight: 0,
                }}
              >
                <Text role="overline" tone="muted" sx={{ px: uiSize(6), pb: uiSize(4) }}>
                  {`Turn Tools (${String(payload.tools.length)})`}
                </Text>
                {payload.tools.map((item, idx) => {
                  const selected = idx === toolIdx;
                  const statusTone =
                    item.status === "failed"
                      ? "error"
                      : item.status === "in_progress"
                        ? "info"
                        : "success";
                  return (
                    <ButtonBase
                      key={item.key}
                      data-ui-inspector-tool-row={item.key}
                      data-ui-inspector-selected={selected ? "true" : "false"}
                      onClick={() => setToolIdx(idx)}
                      sx={{
                        width: "100%",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: uiSize(7),
                        px: uiSize(8),
                        py: uiSize(6),
                        textAlign: "left",
                        borderRadius: `${String(UI_RADIUS.inset)}px`,
                        bgcolor: selected ? tokens.accent.softBg : "transparent",
                        border: `1px solid ${selected ? tokens.accent.softBorder : "transparent"}`,
                        transition: `background-color ${UI_MOTION.instant}`,
                        "&:hover": {
                          bgcolor: selected ? tokens.accent.softBg : tokens.surface.hover,
                        },
                      }}
                    >
                      <Box sx={{ mt: "2px", flexShrink: 0, display: "inline-flex" }}>
                        {item.status === "failed" ? (
                          <ErrorOutlineOutlined
                            sx={{ fontSize: UI_TYPE.base, color: tokens.tones.error.fg }}
                          />
                        ) : item.status === "in_progress" ? (
                          <HourglassEmptyOutlined
                            sx={{ fontSize: UI_TYPE.base, color: tokens.tones.info.fg }}
                          />
                        ) : (
                          <CheckCircleOutlineOutlined
                            sx={{ fontSize: UI_TYPE.base, color: tokens.tones.success.fg }}
                          />
                        )}
                      </Box>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" justify="space-between" align="center" gap="xs">
                          <Text
                            role="caption"
                            weight={selected ? 680 : 580}
                            tone={selected ? "accent" : "primary"}
                            truncate
                          >
                            {item.toolName}
                          </Text>
                          <StatusDot tone={statusTone} size={5} />
                        </Stack>
                        <Text
                          role="micro"
                          tone="muted"
                          truncate
                          sx={{
                            display: "block",
                            fontFamily: UI_FONT_FAMILY.mono,
                            fontSize: UI_TYPE.xs,
                          }}
                        >
                          {item.title}
                        </Text>
                      </Box>
                    </ButtonBase>
                  );
                })}
              </Box>
            ) : null}

            <Box sx={{ minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <RedesignedToolDetailPanel item={activeTool} provider={payload.provider} fill />
            </Box>
          </Box>
        ) : payload.kind === "widget" ? (
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: uiSize(12),
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: uiSize(8),
                flexWrap: "wrap",
              }}
            >
              <Stack direction="row" gap="xs" align="center">
                <WidgetsOutlined sx={{ fontSize: uiSize(15), color: tokens.accent.main }} />
                <StatusBadge label={payload.summary} tone="success" size="xs" />
                <Text
                  role="mono"
                  tone="muted"
                  sx={{ fontSize: UI_TYPE.sm }}
                >{`#${payload.handle}`}</Text>
              </Stack>
              <Box
                sx={{
                  display: "inline-flex",
                  p: "2px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: tokens.surface.subtle,
                  border: `1px solid ${tokens.border.subtle}`,
                }}
              >
                {(["formatted", "raw"] as const).map((m) => (
                  <ButtonBase
                    key={m}
                    onClick={() => setWidgetView(m)}
                    sx={{
                      height: uiSize(22),
                      px: uiSize(8),
                      borderRadius: `${String(UI_RADIUS.tail)}px`,
                      bgcolor: widgetView === m ? tokens.surface.elevated : "transparent",
                      color: widgetView === m ? tokens.text.primary : tokens.text.muted,
                      fontSize: UI_TYPE.sm,
                      fontWeight: widgetView === m ? 660 : 500,
                    }}
                  >
                    {m === "formatted" ? "Formatted" : "Raw JSON"}
                  </ButtonBase>
                ))}
                {/* K-11: `V` switches the view from the keyboard. */}
                <Keycap keys="V" size="xs" sx={{ alignSelf: "center", mx: uiSize(4) }} />
              </Box>
            </Box>

            {widgetView === "formatted" ? (
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                  gap: uiSize(8),
                }}
              >
                {payload.checks.map((c) => (
                  <Box
                    key={c.label}
                    sx={{
                      p: `${uiSize(10)} ${uiSize(12)}`,
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      bgcolor: tokens.surface.subtle,
                      border: `1px solid ${tokens.border.subtle}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: uiSize(10),
                    }}
                  >
                    <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
                      <StatusDot tone={c.tone} size={7} />
                      <Box sx={{ minWidth: 0 }}>
                        <Text role="caption" weight={640} as="div">
                          {c.label}
                        </Text>
                        <Text role="micro" tone="muted">
                          {c.scope}
                        </Text>
                      </Box>
                    </Stack>
                    <StatusBadge label={c.value} tone={c.tone} mono size="xs" />
                  </Box>
                ))}
              </Box>
            ) : (
              <Box
                component="pre"
                sx={{
                  m: 0,
                  p: uiSize(12),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  bgcolor: tokens.surface.canvas,
                  border: `1px solid ${tokens.border.subtle}`,
                  fontFamily: UI_FONT_FAMILY.mono,
                  fontSize: UI_TYPE.sm,
                  lineHeight: 1.55,
                  color: tokens.text.secondary,
                  overflow: "auto",
                }}
              >
                {JSON.stringify(
                  {
                    handle: payload.handle,
                    title: payload.title,
                    summary: payload.summary,
                    checks: payload.checks,
                  },
                  null,
                  2,
                )}
              </Box>
            )}

            {payload.detailNote ? (
              <Box
                sx={{
                  px: uiSize(10),
                  py: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: tokens.surface.subtle,
                  border: `1px solid ${tokens.border.subtle}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: uiSize(8),
                }}
              >
                <Stack direction="row" gap="xs" align="center">
                  <TerminalOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
                  <Text role="micro" tone="secondary">
                    {payload.detailNote}
                  </Text>
                </Stack>
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Overlay>
    </Box>
  );
}
