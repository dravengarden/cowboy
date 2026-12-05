import React, { useEffect, useState } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import {
  AutoAwesomeOutlined,
  CheckOutlined,
  CleaningServicesOutlined,
  ContentCopyOutlined,
  ErrorOutlineOutlined,
  ExpandLessOutlined,
  ExpandMoreOutlined,
  ExtensionOutlined,
  MemoryOutlined,
  OpenInFullRounded,
  RefreshOutlined,
  TerminalOutlined,
  TuneOutlined,
  WidgetsOutlined,
} from "@mui/icons-material";
import type { ProviderHostContext, ProviderUiManifest } from "@cowboy/provider-ui";
import {
  ProviderSurface,
  type ConversationEmptyContext,
  type ConversationEmptyKind,
  type RenderItem,
} from "@cowboy/web/components";
import {
  Action,
  Keycap,
  LoadingMark,
  Stack,
  StatusBadge,
  StatusGlyph,
  glyphStatusFromWord,
  StatusDot,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
} from "@cowboy/web/ui";
import { toolResult } from "@cowboy/web/tools/result";
import { DEFAULT_HOST_CONTEXT } from "../../fixtures/providers";

/**
 * Provider-authentic animated loading indicator rendered directly from the
 * provider's plugin manifest (`surfaces.loading` — Antigravity levitate mark,
 * Claude glyph cycle, Codex terminal prompt, DeepSeek pulse, Grok signal)
 * plus a live elapsed timer caption matching production `ThinkingIndicator`.
 */
export function ProviderThinkingIndicator({
  manifest,
  activityKey,
  host = DEFAULT_HOST_CONTEXT,
  initialElapsedSec = 14,
}: {
  manifest: ProviderUiManifest;
  activityKey: string;
  host?: ProviderHostContext | undefined;
  initialElapsedSec?: number | undefined;
}): React.JSX.Element {
  const [elapsed, setElapsed] = useState(initialElapsedSec);

  useEffect(() => {
    setElapsed(initialElapsedSec);
    const timer = globalThis.setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1_000);
    return () => globalThis.clearInterval(timer);
  }, [activityKey, initialElapsedSec]);

  return (
    <Box
      data-provider-loading-mark={manifest.id}
      sx={{ display: "flex", flexDirection: "column", gap: "2px", alignSelf: "flex-start" }}
    >
      <ProviderSurface manifest={manifest} slot="loading" host={host} />
      <Typography data-agent-waiting-label="true" variant="caption" color="text.secondary">
        {`Waiting for ${manifest.display.name} · ${String(elapsed)}s`}
      </Typography>
    </Box>
  );
}

function MicroSegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
  ariaLabel: string;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      role="group"
      aria-label={ariaLabel}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        p: "1.5px",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
        flexShrink: 0,
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <ButtonBase
            key={opt.value}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            sx={{
              height: "19px",
              px: "7px",
              borderRadius: `${String(UI_RADIUS.tail)}px`,
              bgcolor: active ? tokens.surface.elevated : "transparent",
              color: active ? tokens.text.primary : tokens.text.muted,
              fontSize: "0.65rem",
              fontWeight: active ? 660 : 500,
              lineHeight: 1,
              whiteSpace: "nowrap",
              boxShadow: active ? tokens.shadow.control : "none",
              transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
              "&:hover": { color: tokens.text.primary },
            }}
          >
            {opt.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function MicroCopyButton({ text, label }: { text: string; label: string }): React.JSX.Element {
  const tokens = useUiTokens();
  const [copied, setCopied] = useState(false);
  return (
    <ButtonBase
      aria-label={`Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
      onClick={() => {
        if (typeof navigator !== "undefined" && navigator.clipboard) {
          void navigator.clipboard.writeText(text).catch(() => {});
        }
        setCopied(true);
        globalThis.setTimeout(() => setCopied(false), 1200);
      }}
      sx={{
        width: "21px",
        height: "21px",
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        border: `1px solid ${copied ? tokens.tones.success.border : tokens.border.subtle}`,
        bgcolor: copied ? tokens.tones.success.bg : "transparent",
        color: copied ? tokens.tones.success.fg : tokens.text.muted,
        flexShrink: 0,
        transition: `color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}`,
        "&:hover": {
          borderColor: tokens.border.strong,
          color: tokens.text.primary,
          bgcolor: tokens.surface.hover,
        },
      }}
    >
      {copied ? (
        <CheckOutlined sx={{ fontSize: "0.78rem" }} />
      ) : (
        <ContentCopyOutlined sx={{ fontSize: "0.74rem" }} />
      )}
    </ButtonBase>
  );
}

function highlightShellLine(line: string, dark: boolean): React.ReactNode {
  const trimmed = line.trim();
  if (!trimmed) return "\u00a0";
  if (trimmed.startsWith("#")) {
    return (
      <Box component="span" sx={{ color: dark ? "#7e8596" : "#6c7382", fontStyle: "italic" }}>
        {line}
      </Box>
    );
  }
  const tokens = line.split(/(\s+)/);
  let seenCmd = false;
  return tokens.map((tok, i) => {
    if (/^\s+$/.test(tok)) return tok;
    if (!seenCmd) {
      seenCmd = true;
      return (
        <Box key={i} component="span" sx={{ color: dark ? "#8cc4ff" : "#1d4ed8", fontWeight: 620 }}>
          {tok}
        </Box>
      );
    }
    if (tok.startsWith("-")) {
      return (
        <Box key={i} component="span" sx={{ color: dark ? "#e5b567" : "#9a5b13" }}>
          {tok}
        </Box>
      );
    }
    if (tok.includes("/") || tok.endsWith(".ts") || tok.endsWith(".tsx") || tok.endsWith(".md")) {
      return (
        <Box key={i} component="span" sx={{ color: dark ? "#86d3c1" : "#1d6f5f" }}>
          {tok}
        </Box>
      );
    }
    if (tok === "&&" || tok === "||" || tok === "|") {
      seenCmd = false;
      return (
        <Box key={i} component="span" sx={{ color: dark ? "#c792ea" : "#7e22ce", fontWeight: 600 }}>
          {tok}
        </Box>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function CodeSectionFrame({
  label,
  code,
  isShell = false,
  isError = false,
}: {
  label: string;
  code: string;
  isShell?: boolean | undefined;
  isError?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [shellMode, setShellMode] = useState<"readable" | "source">("readable");
  const [wrapMode, setWrapMode] = useState<"scroll" | "wrap">("scroll");
  const displayCode =
    isShell && shellMode === "readable"
      ? code.replace(/\s*&&\s*/g, " &&\n  ").replace(/\s*;\s*/g, ";\n")
      : code;
  const wrapped = wrapMode === "wrap";

  return (
    <Box
      data-ui-tool-code-frame={label.toLowerCase()}
      sx={{
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        border: `1px solid ${isError ? tokens.tones.error.border : tokens.border.subtle}`,
        bgcolor: tokens.surface.canvas,
        overflow: "hidden",
        minWidth: 0,
      }}
    >
      {/* Unified 26px single-row code block header — zero stacked fat pill towers */}
      <Box
        sx={{
          height: "26px",
          px: "8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          bgcolor: isError ? tokens.tones.error.bg : tokens.surface.subtle,
          borderBottom: `1px solid ${isError ? tokens.tones.error.border : tokens.border.subtle}`,
        }}
      >
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: "0.62rem",
            fontWeight: 700,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: isError ? tokens.tones.error.fg : tokens.text.muted,
          }}
        >
          {label}
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: "5px", flexShrink: 0 }}>
          {isShell ? (
            <MicroSegmentedControl
              ariaLabel={`${label} presentation`}
              value={shellMode}
              onChange={setShellMode}
              options={[
                { value: "readable", label: "Readable" },
                { value: "source", label: "Source" },
              ]}
            />
          ) : null}
          <MicroSegmentedControl
            ariaLabel={`${label} line layout`}
            value={wrapMode}
            onChange={setWrapMode}
            options={[
              { value: "scroll", label: "Scroll" },
              { value: "wrap", label: "Wrap" },
            ]}
          />
          <MicroCopyButton text={code} label={label} />
        </Box>
      </Box>

      <Box
        component="pre"
        sx={{
          m: 0,
          px: "10px",
          py: "8px",
          maxHeight: "220px",
          overflowX: wrapped ? "hidden" : "auto",
          overflowY: "auto",
          whiteSpace: wrapped ? "pre-wrap" : "pre",
          overflowWrap: wrapped ? "anywhere" : "normal",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: "0.73rem",
          lineHeight: 1.55,
          color: isError ? tokens.tones.error.fg : tokens.text.primary,
        }}
      >
        {isShell
          ? displayCode.split("\n").map((line, idx) => (
              <Box key={idx} component="div">
                {highlightShellLine(line, tokens.mode === "dark")}
              </Box>
            ))
          : displayCode}
      </Box>
    </Box>
  );
}

/**
 * High-density technical Tool Detail Panel:
 * Replaces stacked double-row bloated pills with a single crisp 28px header bar
 * + integrated 26px micro-header code blocks aligned to Cowboy's hairline grid.
 */
export function RedesignedToolDetailPanel({
  item,
  provider,
}: {
  item: Extract<RenderItem, { kind: "tool" }>;
  provider: string;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [viewMode, setViewMode] = useState<"formatted" | "raw">("formatted");
  const rawInputObj =
    item.rawInput && typeof item.rawInput === "object"
      ? (item.rawInput as Record<string, unknown>)
      : {};
  const commandStr =
    typeof rawInputObj.command === "string"
      ? rawInputObj.command
      : typeof rawInputObj.cmd === "string"
        ? rawInputObj.cmd
        : null;
  // Native tool results can contain stdout/stderr, a structured MCP
  // result or an ACP diff. Keep Raw byte-faithful; format the actual payload.
  const outputText = toolResult(item.content)
    .blocks.map((block) => {
      if (
        block.kind === "data" &&
        block.value &&
        typeof block.value === "object" &&
        !Array.isArray(block.value)
      ) {
        const result = block.value as Record<string, unknown>;
        if (typeof result.stdout === "string" || typeof result.stderr === "string") {
          return [
            result.stdout,
            result.stderr,
            typeof result.exitCode === "number" ? `Exit code: ${result.exitCode}` : "",
            typeof result.duration_ms === "number"
              ? `Duration: ${(result.duration_ms / 1000).toFixed(2)}s`
              : "",
          ]
            .filter(Boolean)
            .join("\n");
        }
      }
      if (block.kind === "text") return block.text;
      if (block.kind === "data") return JSON.stringify(block.value, null, 2);
      if (block.kind === "diff")
        return [
          block.value.path,
          "--- before",
          block.value.oldText,
          "+++ after",
          block.value.newText,
        ]
          .filter(Boolean)
          .join("\n");
      return JSON.stringify(block.value, null, 2);
    })
    .join("\n")
    .trim();
  const isError = item.status === "failed";
  const statusLabel =
    item.status === "completed"
      ? "Done"
      : item.status === "failed"
        ? "Failed"
        : item.status === "interrupted"
          ? "Interrupted"
          : item.status === "pending"
            ? "Pending"
            : "Doing";
  const statusTone =
    item.status === "completed" ? "success" : item.status === "failed" ? "error" : "accent";

  const rawJson = JSON.stringify(
    { tool: item.toolName, status: item.status, input: item.rawInput, output: item.content },
    null,
    2,
  );

  return (
    <Box
      data-ui-tool-detail={item.key}
      sx={{
        borderRadius: `${String(UI_RADIUS.control)}px`,
        border: `1px solid ${isError ? tokens.tones.error.border : tokens.border.subtle}`,
        bgcolor: tokens.surface.panel,
        overflow: "hidden",
        minWidth: 0,
      }}
    >
      {/* Single crisp 28px Tool Detail Header */}
      <Box
        sx={{
          height: "28px",
          px: "10px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
          <TerminalOutlined sx={{ fontSize: "0.82rem", color: tokens.text.muted, flexShrink: 0 }} />
          <Text role="mono" tone="secondary" truncate sx={{ fontSize: "0.68rem" }}>
            {`${provider} · ${item.toolName}`}
          </Text>
          <StatusGlyph status={glyphStatusFromWord(statusLabel) ?? "waiting"} label={statusLabel} />
        </Stack>

        <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
          <MicroSegmentedControl
            ariaLabel="Tool detail format"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "formatted", label: "Formatted" },
              { value: "raw", label: "Raw" },
            ]}
          />
          <MicroCopyButton
            text={viewMode === "raw" ? rawJson : (commandStr ?? outputText)}
            label="tool payload"
          />
        </Stack>
      </Box>

      {/* Compact Content Area */}
      <Box
        sx={{ p: "8px 10px", display: "flex", flexDirection: "column", gap: "8px", minWidth: 0 }}
      >
        {viewMode === "raw" ? (
          <CodeSectionFrame label="Raw JSON" code={rawJson} />
        ) : (
          <>
            {commandStr ? (
              <CodeSectionFrame label="Command" code={commandStr} isShell />
            ) : Object.keys(rawInputObj).length > 0 ? (
              <CodeSectionFrame label="Input" code={JSON.stringify(rawInputObj, null, 2)} />
            ) : null}
            {outputText ? (
              <CodeSectionFrame label="Output" code={outputText} isError={isError} />
            ) : (
              <Text role="caption" tone="muted" sx={{ px: "2px" }}>
                {item.status === "in_progress" ? "Streaming output…" : "No output recorded."}
              </Text>
            )}
          </>
        )}
      </Box>
    </Box>
  );
}

/**
 * Calm, borderless Empty Session Canvas:
 * Replaces the heavy enclosed grey box + awkward rule with a refined centered
 * zero-box composition aligned with Cowboy's keyboard-first cockpit grammar.
 */
export function RedesignedEmptyState({
  kind,
  context,
  crashDetail,
  onOpenRunConfig,
  onNotify,
}: {
  kind: ConversationEmptyKind;
  context: ConversationEmptyContext;
  crashDetail?: string | null | undefined;
  onOpenRunConfig?: (() => void) | undefined;
  onNotify?: ((msg: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [toolsExpanded, setToolsExpanded] = useState(false);

  const meta =
    kind === "preparing"
      ? {
          icon: <LoadingMark tone="accent" size={18} />,
          title: "Preparing isolated session…",
          subtitle: `Starting ${context.provider} worker on ${context.machine ?? "hawk"} and syncing workspace state.`,
          tone: "accent" as const,
          badge: "Bootstrapping",
        }
      : kind === "blocked"
        ? {
            icon: (
              <ErrorOutlineOutlined sx={{ fontSize: "1.1rem", color: tokens.tones.error.fg }} />
            ),
            title: "Session blocked before bootstrap",
            subtitle: crashDetail ?? "Provider credentials expired on the target machine.",
            tone: "error" as const,
            badge: "Action required",
          }
        : kind === "cleared"
          ? {
              icon: (
                <CleaningServicesOutlined
                  sx={{ fontSize: "1.05rem", color: tokens.tones.info.fg }}
                />
              ),
              title: "Conversation cleared",
              subtitle:
                "Fresh context window ready — workspace files, Run Config, and memory remain intact.",
              tone: "info" as const,
              badge: "Clean context",
            }
          : {
              icon: <AutoAwesomeOutlined sx={{ fontSize: "1.05rem", color: tokens.accent.main }} />,
              title: "Start a conversation",
              subtitle: "Write in the Prompt pane or stage a doc/citation from any surface tab.",
              tone: "accent" as const,
              badge: "Ready",
            };

  const capabilities = [
    {
      label: "Cowboy MCP",
      detail: "16 tools · active",
      icon: <ExtensionOutlined sx={{ fontSize: "0.82rem" }} />,
    },
    {
      label: "Matrix Memory",
      detail: "Auto-recall enabled",
      icon: <MemoryOutlined sx={{ fontSize: "0.82rem" }} />,
    },
    {
      label: "Target Shell",
      detail: `${context.machine ?? "hawk"} · isolated worktree`,
      icon: <TerminalOutlined sx={{ fontSize: "0.82rem" }} />,
    },
  ];

  return (
    <Box
      data-ui-empty-canvas={kind}
      sx={{
        minHeight: "340px",
        py: "44px",
        px: "20px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        gap: "14px",
        position: "relative",
      }}
    >
      {/* Subtle radial ambient glow behind emblem — zero heavy outer box */}
      <Box
        sx={{
          width: "42px",
          height: "42px",
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          display: "grid",
          placeItems: "center",
          bgcolor:
            meta.tone === "error"
              ? tokens.tones.error.bg
              : meta.tone === "info"
                ? tokens.tones.info.bg
                : tokens.accent.softBg,
          border: `1px solid ${
            meta.tone === "error"
              ? tokens.tones.error.border
              : meta.tone === "info"
                ? tokens.tones.info.border
                : tokens.accent.softBorder
          }`,
          boxShadow: meta.tone === "accent" ? `0 0 28px ${tokens.accent.focusFill}` : "none",
        }}
      >
        {meta.icon}
      </Box>

      <Stack gap="xxs" align="center" sx={{ maxWidth: "460px" }}>
        <Stack direction="row" gap="xs" align="center">
          <Text role="section" weight={660} sx={{ fontSize: "1.02rem" }}>
            {meta.title}
          </Text>
          <StatusBadge label={meta.badge} tone={meta.tone} size="xs" />
        </Stack>
        <Text role="caption" tone="muted" sx={{ lineHeight: 1.55 }}>
          {meta.subtitle}
        </Text>
      </Stack>

      {/* Crisp inline execution context bar + direct Run Config [␣TR] trigger */}
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "center",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: "6px",
          px: "10px",
          py: "5px",
          borderRadius: "999px",
          bgcolor: tokens.surface.subtle,
          border: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <StatusDot tone={meta.tone === "error" ? "error" : "success"} size={6} />
        <Text role="mono" tone="secondary" sx={{ fontSize: "0.7rem" }}>
          {[context.provider, context.project, context.machine].filter(Boolean).join(" · ")}
        </Text>
        <Box sx={{ width: "1px", height: "12px", bgcolor: tokens.border.subtle, mx: "2px" }} />
        <ButtonBase
          onClick={() =>
            onOpenRunConfig ? onOpenRunConfig() : onNotify?.("Opened Run Configuration (␣TR)")
          }
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            px: "6px",
            height: "20px",
            borderRadius: "999px",
            color: tokens.accent.main,
            fontSize: "0.68rem",
            fontWeight: 620,
            "&:hover": { bgcolor: tokens.accent.softBg },
          }}
        >
          <TuneOutlined sx={{ fontSize: "0.82rem" }} />
          <span>Run Config</span>
          <Keycap keys="␣TR" size="xs" />
        </ButtonBase>
      </Box>

      {/* State-specific quick actions */}
      {kind === "blocked" ? (
        <Stack direction="row" gap="xs" align="center">
          <Action
            variant="primary"
            shortcut="r"
            icon={<RefreshOutlined sx={{ fontSize: "0.9rem" }} />}
            onClick={() => onNotify?.("Re-authenticating provider account on hawk…")}
          >
            Re-authenticate
          </Action>
          <Action
            variant="secondary"
            shortcut="␣TR"
            onClick={() => (onOpenRunConfig ? onOpenRunConfig() : onNotify?.("Opened Run Config"))}
          >
            Switch Provider
          </Action>
        </Stack>
      ) : null}

      {/* Sleek collapsible Tools & Memory disclosure — no floating giant divider line */}
      <Box sx={{ width: "100%", maxWidth: "460px", mt: "4px" }}>
        <ButtonBase
          aria-expanded={toolsExpanded}
          onClick={() => setToolsExpanded((v) => !v)}
          sx={{
            height: "26px",
            px: "10px",
            gap: "5px",
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            color: tokens.text.muted,
            fontSize: "0.72rem",
            fontWeight: 560,
            "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
          }}
        >
          <span>Tools &amp; memory</span>
          <Box
            component="span"
            sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: "0.64rem", opacity: 0.75 }}
          >
            3 active
          </Box>
          {toolsExpanded ? (
            <ExpandLessOutlined sx={{ fontSize: "0.92rem" }} />
          ) : (
            <ExpandMoreOutlined sx={{ fontSize: "0.92rem" }} />
          )}
        </ButtonBase>

        {toolsExpanded ? (
          <Box
            sx={{
              mt: "8px",
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(136px, 1fr))",
              gap: "6px",
              textAlign: "left",
            }}
          >
            {capabilities.map((cap) => (
              <Box
                key={cap.label}
                sx={{
                  px: "9px",
                  py: "7px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: tokens.surface.panel,
                  border: `1px solid ${tokens.border.subtle}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                }}
              >
                <Stack direction="row" gap="xxs" align="center" sx={{ color: tokens.text.primary }}>
                  <Box component="span" sx={{ color: tokens.accent.main, display: "inline-flex" }}>
                    {cap.icon}
                  </Box>
                  <Text role="caption" weight={640}>
                    {cap.label}
                  </Text>
                </Stack>
                <Text role="micro" tone="muted">
                  {cap.detail}
                </Text>
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

/**
 * High-density structured Widget Card:
 * Replaces the flat monotonous empty card with a crisp header band, structured
 * telemetry rows, and keyboard-hinted Open inspector control.
 */
export function RedesignedWidgetCard({
  title,
  summary,
  handle,
  age,
  open = false,
  onToggleOpen,
  checks,
}: {
  title: string;
  summary: string;
  handle: string;
  age: string;
  open?: boolean | undefined;
  onToggleOpen: () => void;
  checks: readonly {
    label: string;
    scope: string;
    value: string;
    tone: "success" | "info" | "warning" | "error";
  }[];
}): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-cowboy-widget="redesigned"
      sx={{
        borderRadius: `${String(UI_RADIUS.control)}px`,
        border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
        bgcolor: tokens.surface.panel,
        overflow: "hidden",
        minWidth: 0,
      }}
    >
      {/* Crisp 36px elevated widget header strip */}
      <Box
        sx={{
          minHeight: "36px",
          px: "10px",
          py: "6px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          flexWrap: "wrap",
        }}
      >
        <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
          <Box
            sx={{
              width: "22px",
              height: "22px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.accent.softBg,
              border: `1px solid ${tokens.accent.softBorder}`,
              color: tokens.accent.main,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <WidgetsOutlined sx={{ fontSize: "0.86rem" }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" gap="xs" align="center">
              <Text role="caption" weight={660} truncate>
                {title}
              </Text>
              <StatusBadge label={summary} tone="success" size="xs" />
            </Stack>
          </Box>
        </Stack>

        <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
          <Text role="mono" tone="muted" sx={{ fontSize: "0.66rem" }}>
            {`#${handle}`}
          </Text>
          <Text role="micro" tone="muted">
            {age}
          </Text>
          <ButtonBase
            aria-expanded={open}
            onClick={onToggleOpen}
            sx={{
              height: "22px",
              px: "7px",
              gap: "4px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: open ? tokens.accent.softBg : tokens.surface.panel,
              border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
              color: open ? tokens.accent.main : tokens.text.secondary,
              fontSize: "0.68rem",
              fontWeight: 620,
              "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
            }}
          >
            <OpenInFullRounded sx={{ fontSize: "0.76rem" }} />
            <span>{open ? "Fold" : "Inspect"}</span>
            <Keycap keys="o" size="xs" />
          </ButtonBase>
        </Stack>
      </Box>

      {/* Dense structured check grid — zero dead vertical void */}
      <Box sx={{ p: "8px 10px", display: "flex", flexDirection: "column", gap: "6px" }}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "6px",
          }}
        >
          {checks.map((c) => (
            <Box
              key={c.label}
              sx={{
                px: "8px",
                py: "6px",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.canvas,
                border: `1px solid ${tokens.border.subtle}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
                <StatusDot tone={c.tone} size={6} />
                <Box sx={{ minWidth: 0 }}>
                  <Text role="caption" weight={600} as="div" truncate>
                    {c.label}
                  </Text>
                  <Text role="micro" tone="muted" truncate>
                    {c.scope}
                  </Text>
                </Box>
              </Stack>
              <Text
                role="mono"
                tone={c.tone === "success" ? "secondary" : "muted"}
                sx={{ fontSize: "0.68rem", fontWeight: 650, flexShrink: 0 }}
              >
                {c.value}
              </Text>
            </Box>
          ))}
        </Box>

        {open ? (
          <Box
            sx={{
              px: "9px",
              py: "7px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${tokens.border.subtle}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            <Text role="micro" tone="secondary">
              Sandboxed host widget · inherits Curlseal theme tokens via SerializableGuestTheme ·
              zero guest JS leakage
            </Text>
            <StatusBadge label="Verified Guest IR" tone="accent" size="xs" />
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}
