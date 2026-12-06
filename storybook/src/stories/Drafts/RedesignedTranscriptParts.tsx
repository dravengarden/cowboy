import React, { useEffect, useState } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import {
  AutoAwesomeOutlined,
  CheckOutlined,
  CleaningServicesOutlined,
  ContentCopyOutlined,
  ErrorOutlineOutlined,
  ChevronRightRounded,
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
  OpensChevron,
  type CowboyUiTokens,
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
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import { toolResult } from "@cowboy/web/tools/result";
import { DEFAULT_HOST_CONTEXT } from "../../fixtures/providers";

/**
 * The one in-place disclosure chevron of the Drafts (D-06): `›` that turns
 * down while its section is open. Dropdown lists use `DropdownCaret`; controls
 * that open a layer use `OpensChevron`.
 */
export function DisclosureChevron({ open }: { open: boolean }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ChevronRightRounded
      aria-hidden
      sx={{
        fontSize: uiSize(14),
        color: tokens.text.muted,
        flexShrink: 0,
        transform: open ? "rotate(90deg)" : "none",
        transition: "transform 120ms",
      }}
    />
  );
}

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
              height: uiSize(19),
              px: uiSize(7),
              borderRadius: `${String(UI_RADIUS.tail)}px`,
              bgcolor: active ? tokens.surface.elevated : "transparent",
              color: active ? tokens.text.primary : tokens.text.muted,
              fontSize: UI_TYPE.xs,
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
        width: uiSize(21),
        height: uiSize(21),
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
        <CheckOutlined sx={{ fontSize: uiSize(11.5) }} />
      ) : (
        <ContentCopyOutlined sx={{ fontSize: uiSize(10.5) }} />
      )}
    </ButtonBase>
  );
}

/** Shell colouring from the theme's syntax roles (L58: no colour literals). */
function highlightShellLine(line: string, tokens: CowboyUiTokens): React.ReactNode {
  const trimmed = line.trim();
  if (!trimmed) return "\u00a0";
  if (trimmed.startsWith("#")) {
    return (
      <Box component="span" sx={{ color: tokens.syntax.comment, fontStyle: "italic" }}>
        {line}
      </Box>
    );
  }
  const words = line.split(/(\s+)/);
  let seenCmd = false;
  return words.map((tok, i) => {
    if (/^\s+$/.test(tok)) return tok;
    if (!seenCmd) {
      seenCmd = true;
      return (
        <Box key={i} component="span" sx={{ color: tokens.syntax.function, fontWeight: 620 }}>
          {tok}
        </Box>
      );
    }
    if (tok.startsWith("-")) {
      return (
        <Box key={i} component="span" sx={{ color: tokens.syntax.attribute }}>
          {tok}
        </Box>
      );
    }
    if (tok.includes("/") || tok.endsWith(".ts") || tok.endsWith(".tsx") || tok.endsWith(".md")) {
      return (
        <Box key={i} component="span" sx={{ color: tokens.syntax.string }}>
          {tok}
        </Box>
      );
    }
    if (tok === "&&" || tok === "||" || tok === "|") {
      seenCmd = false;
      return (
        <Box key={i} component="span" sx={{ color: tokens.syntax.operator, fontWeight: 600 }}>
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
  grow = false,
}: {
  label: string;
  code: string;
  isShell?: boolean | undefined;
  isError?: boolean | undefined;
  /** Fill the remaining height of a sized container and scroll inside. */
  grow?: boolean | undefined;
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
        ...(grow ? { flex: "1 1 auto", minHeight: uiSize(120), display: "flex", flexDirection: "column" } : {}),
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
          height: uiSize(26),
          px: uiSize(8),
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          bgcolor: isError ? tokens.tones.error.bg : tokens.surface.subtle,
          borderBottom: `1px solid ${isError ? tokens.tones.error.border : tokens.border.subtle}`,
        }}
      >
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.xs,
            fontWeight: 700,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: isError ? tokens.tones.error.fg : tokens.text.muted,
          }}
        >
          {label}
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(5), flexShrink: 0 }}>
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
          px: uiSize(10),
          py: uiSize(8),
          ...(grow ? { flex: 1, minHeight: 0 } : { maxHeight: uiSize(220) }),
          overflowX: wrapped ? "hidden" : "auto",
          overflowY: "auto",
          whiteSpace: wrapped ? "pre-wrap" : "pre",
          overflowWrap: wrapped ? "anywhere" : "normal",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.sm,
          lineHeight: 1.55,
          color: isError ? tokens.tones.error.fg : tokens.text.primary,
        }}
      >
        {isShell
          ? displayCode.split("\n").map((line, idx) => (
              <Box key={idx} component="div">
                {highlightShellLine(line, tokens)}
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
  fill = false,
}: {
  item: Extract<RenderItem, { kind: "tool" }>;
  provider: string;
  /** Fill a sized parent (the inspector modal): the output grows and scrolls inside. */
  fill?: boolean | undefined;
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
        ...(fill ? { height: "100%", display: "flex", flexDirection: "column" } : {}),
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
          height: uiSize(28),
          px: uiSize(10),
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
          <TerminalOutlined
            sx={{ fontSize: UI_TYPE.md, color: tokens.text.muted, flexShrink: 0 }}
          />
          <Text role="mono" tone="secondary" truncate sx={{ fontSize: UI_TYPE.xs }}>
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
        sx={{
          p: `${uiSize(8)} ${uiSize(10)}`,
          display: "flex",
          flexDirection: "column",
          gap: uiSize(8),
          minWidth: 0,
          ...(fill ? { flex: 1, minHeight: 0, overflowY: "auto" } : {}),
        }}
      >
        {viewMode === "raw" ? (
          <CodeSectionFrame label="Raw JSON" code={rawJson} grow={fill} />
        ) : (
          <>
            {commandStr ? (
              <CodeSectionFrame label="Command" code={commandStr} isShell />
            ) : Object.keys(rawInputObj).length > 0 ? (
              <CodeSectionFrame label="Input" code={JSON.stringify(rawInputObj, null, 2)} grow={fill && !outputText} />
            ) : null}
            {outputText ? (
              <CodeSectionFrame label="Output" code={outputText} isError={isError} grow={fill} />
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
              <ErrorOutlineOutlined sx={{ fontSize: uiSize(15), color: tokens.tones.error.fg }} />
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
                  sx={{ fontSize: UI_TYPE.xl, color: tokens.tones.info.fg }}
                />
              ),
              title: "Conversation cleared",
              subtitle:
                "Fresh context window ready — workspace files, Run Config, and memory remain intact.",
              tone: "info" as const,
              badge: "Clean context",
            }
          : {
              icon: (
                <AutoAwesomeOutlined sx={{ fontSize: uiSize(15), color: tokens.accent.main }} />
              ),
              title: "Start a conversation",
              subtitle: "Write in the Prompt pane or stage a doc/citation from any surface tab.",
              tone: "accent" as const,
              badge: "Ready",
            };

  const capabilities = [
    {
      label: "Cowboy MCP",
      detail: "16 tools · active",
      icon: <ExtensionOutlined sx={{ fontSize: uiSize(11.5) }} />,
    },
    {
      label: "Matrix Memory",
      detail: "Auto-recall enabled",
      icon: <MemoryOutlined sx={{ fontSize: uiSize(11.5) }} />,
    },
    {
      label: "Target Shell",
      detail: `${context.machine ?? "hawk"} · isolated worktree`,
      icon: <TerminalOutlined sx={{ fontSize: uiSize(11.5) }} />,
    },
  ];

  return (
    <Box
      data-ui-empty-canvas={kind}
      sx={{
        minHeight: uiSize(340),
        py: uiSize(44),
        px: uiSize(20),
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        gap: uiSize(14),
        position: "relative",
      }}
    >
      {/* Subtle radial ambient glow behind emblem — zero heavy outer box */}
      <Box
        sx={{
          width: uiSize(42),
          height: uiSize(42),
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

      <Stack gap="xxs" align="center" sx={{ maxWidth: uiSize(460) }}>
        <Stack direction="row" gap="xs" align="center">
          <Text role="section" weight={660} sx={{ fontSize: UI_TYPE.xl }}>
            {meta.title}
          </Text>
          {/* The glyph above carries the state; its word is a caption, not a pill (D-07). */}
          <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
            {meta.badge}
          </Text>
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
          gap: uiSize(6),
          px: uiSize(10),
          py: uiSize(5),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.subtle,
          border: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <StatusDot tone={meta.tone === "error" ? "error" : "success"} size={6} />
        <Text role="mono" tone="secondary" sx={{ fontSize: UI_TYPE.sm }}>
          {[context.provider, context.project, context.machine].filter(Boolean).join(" · ")}
        </Text>
        <Box sx={{ width: "1px", height: uiSize(12), bgcolor: tokens.border.subtle, mx: "2px" }} />
        <ButtonBase
          onClick={() =>
            onOpenRunConfig ? onOpenRunConfig() : onNotify?.("Opened Run Configuration (␣TR)")
          }
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            px: uiSize(6),
            height: uiSize(20),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            color: tokens.accent.main,
            fontSize: UI_TYPE.xs,
            fontWeight: 620,
            "&:hover": { bgcolor: tokens.accent.softBg },
          }}
        >
          <TuneOutlined sx={{ fontSize: uiSize(11.5) }} />
          <span>Run Config</span>
          <Keycap keys="␣TR" size="xs" />
        </ButtonBase>
      </Box>

      {/* State-specific quick actions */}
      {kind === "blocked" ? (
        <Stack direction="row" gap="xs" align="center">
          <Action
            variant="primary"
            icon={<RefreshOutlined sx={{ fontSize: uiSize(13.5) }} />}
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
      <Box sx={{ width: "100%", maxWidth: uiSize(460), mt: uiSize(4) }}>
        <ButtonBase
          aria-expanded={toolsExpanded}
          onClick={() => setToolsExpanded((v) => !v)}
          sx={{
            height: uiSize(26),
            px: uiSize(10),
            gap: uiSize(5),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            color: tokens.text.muted,
            fontSize: UI_TYPE.sm,
            fontWeight: 560,
            "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
          }}
        >
          <span>Tools &amp; memory</span>
          <Box
            component="span"
            sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.xs, opacity: 0.75 }}
          >
            3 active
          </Box>
          <DisclosureChevron open={toolsExpanded} />
        </ButtonBase>

        {toolsExpanded ? (
          <Box
            sx={{
              mt: uiSize(8),
              display: "grid",
              gridTemplateColumns: `repeat(auto-fit, minmax(${uiSize(136)}, 1fr))`,
              gap: uiSize(6),
              textAlign: "left",
            }}
          >
            {capabilities.map((cap) => (
              <Box
                key={cap.label}
                sx={{
                  px: uiSize(9),
                  py: uiSize(7),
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
          minHeight: uiSize(36),
          px: uiSize(10),
          py: uiSize(6),
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          flexWrap: "wrap",
        }}
      >
        <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
          <Box
            sx={{
              width: uiSize(22),
              height: uiSize(22),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.accent.softBg,
              border: `1px solid ${tokens.accent.softBorder}`,
              color: tokens.accent.main,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <WidgetsOutlined sx={{ fontSize: uiSize(12.5) }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" gap="xs" align="center">
              <Text role="caption" weight={660} truncate>
                {title}
              </Text>
              {summary ? <StatusBadge label={summary} tone="success" size="xs" /> : null}
            </Stack>
          </Box>
        </Stack>

        <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
          <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>
            {`#${handle}`}
          </Text>
          <Text role="micro" tone="muted">
            {age}
          </Text>
          <ButtonBase
            aria-expanded={open}
            onClick={onToggleOpen}
            sx={{
              height: uiSize(22),
              px: uiSize(7),
              gap: uiSize(4),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: open ? tokens.accent.softBg : tokens.surface.panel,
              border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
              color: open ? tokens.accent.main : tokens.text.secondary,
              fontSize: UI_TYPE.xs,
              fontWeight: 620,
              "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
            }}
          >
            <OpenInFullRounded sx={{ fontSize: uiSize(11.5) }} />
            <span>{open ? "Fold" : "Inspect"}</span>
            {/* Opens the inspector modal (›); the reader's ↵ / l open a selected widget. */}
            {open ? null : <OpensChevron />}
          </ButtonBase>
        </Stack>
      </Box>

      {/* Dense structured check grid — zero dead vertical void */}
      <Box
        sx={{
          p: `${uiSize(8)} ${uiSize(10)}`,
          display: "flex",
          flexDirection: "column",
          gap: uiSize(6),
        }}
      >
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fit, minmax(${uiSize(200)}, 1fr))`,
            gap: uiSize(6),
          }}
        >
          {checks.map((c) => (
            <Box
              key={c.label}
              sx={{
                px: uiSize(8),
                py: uiSize(6),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.canvas,
                border: `1px solid ${tokens.border.subtle}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: uiSize(8),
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
                sx={{ fontSize: UI_TYPE.xs, fontWeight: 650, flexShrink: 0 }}
              >
                {c.value}
              </Text>
            </Box>
          ))}
        </Box>

        {open ? (
          <Box
            sx={{
              px: uiSize(9),
              py: uiSize(7),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${tokens.border.subtle}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: uiSize(8),
              flexWrap: "wrap",
            }}
          >
            <Text role="micro" tone="secondary">
              Sandboxed host widget · inherits the active theme's tokens via SerializableGuestTheme ·
              zero guest JS leakage
            </Text>
            <Text role="micro" tone="accent" weight={620} sx={{ whiteSpace: "nowrap" }}>
              Verified Guest IR
            </Text>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}
