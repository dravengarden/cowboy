// Cockpit v4 transcript states: the empty conversation (Ready / Preparing /
// Blocked / Cleared share one layout), the restoring skeleton and the
// scrollback rows. Structure-true placeholders mirror the real rows (bubble
// radius and tail, FirstLineGlyph slot, tool-row height) at hairline
// contrast; the shimmer stops under prefers-reduced-motion.

import React, { useState } from "react";
import { Box, ButtonBase, keyframes } from "@mui/material";
import {
  AccountCircleOutlined,
  AccountTreeOutlined,
  DescriptionOutlined,
  ExtensionOutlined,
  MemoryOutlined,
  RefreshOutlined,
  SwapHorizOutlined,
  TuneOutlined,
  DnsOutlined,
} from "@mui/icons-material";
import { ProviderMark, type ConversationEmptyContext, type ConversationEmptyKind } from "@cowboy/web/components";
import {
  ChromeAction,
  FirstLineGlyph,
  Keycap,
  LoadingMark,
  RunConfigStrip,
  StatusGlyph,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type GlyphStatus,
  type RunConfigSummaryItem,
} from "@cowboy/web/ui";
import type { ProviderUiManifest } from "@cowboy/provider-ui";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import { PROVIDER_MANIFESTS } from "../../fixtures/providers";
import { COCKPIT_BRANCH } from "../../runtime/cockpitWireFixtures";
import { DisclosureChevron } from "./RedesignedTranscriptParts";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";

function providerFacts(provider: string): { manifest: ProviderUiManifest; name: string; account: string } {
  if (isDemoProvider(provider)) {
    const facts = DEMO_PROVIDERS[provider];
    return { manifest: facts.manifest, name: facts.manifest.display.name, account: facts.accountLabel };
  }
  return { manifest: PROVIDER_MANIFESTS.codex, name: provider, account: "Default account" };
}

// ---------------------------------------------------------------------------
// Empty conversation

interface DetailRow {
  readonly id: string;
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean | undefined;
  readonly status?: GlyphStatus | undefined;
  readonly statusLabel?: string | undefined;
}

export interface DesktopEmptyConversationProps {
  readonly kind: ConversationEmptyKind;
  readonly context: ConversationEmptyContext;
  /** The session's run config summary (same items as the Prompt's `␣TR` strip). */
  readonly runConfig?: readonly RunConfigSummaryItem[] | undefined;
  readonly crashDetail?: string | null | undefined;
  readonly onOpenRunConfig?: (() => void) | undefined;
  readonly onNotify?: ((msg: string) => void) | undefined;
}

export function DesktopEmptyConversation({
  kind,
  context,
  runConfig,
  crashDetail,
  onOpenRunConfig,
  onNotify,
}: DesktopEmptyConversationProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [expanded, setExpanded] = useState(true);
  const [owns, setOwns] = useState(false);
  const pendingZ = usePendingG();
  const facts = providerFacts(context.provider);
  const machine = context.machine ?? "hawk";
  const project = context.project ?? "cardea";
  const version = context.providerVersion ?? facts.manifest.version;

  const head =
    kind === "preparing"
      ? {
          title: `Preparing ${facts.name}`,
          body: `Starting the worker on ${machine} and syncing the ${project} worktree. You can write in the Prompt now; it sends when the session is ready.`,
          status: "running" as GlyphStatus,
          statusLabel: "Preparing",
        }
      : kind === "blocked"
        ? {
            title: "This session can't start",
            body: crashDetail ?? `${facts.name} credentials expired on ${machine}.`,
            status: "failed" as GlyphStatus,
            statusLabel: "Blocked",
          }
        : kind === "cleared"
          ? {
              title: "Conversation cleared",
              body: "A fresh context window. Workspace files, run configuration and memory stay; earlier turns remain in History.",
              status: "done" as GlyphStatus,
              statusLabel: "Cleared",
            }
          : {
              title: "Start a conversation",
              // The key is a keycap, never a literal `␣` in prose (V-05).
              body: "Write in the Prompt, or stage a Doc, a code selection or a citation from any tab.",
              bodyKey: "␣I",
              status: undefined,
              statusLabel: "Ready",
            };

  const items: readonly RunConfigSummaryItem[] = runConfig ?? [
    { id: "access", label: "Access", value: "Workspace write" },
    { id: "model", label: "Model", value: context.model ?? facts.manifest.configuration.presets[0]?.name ?? "Default" },
    { id: "effort", label: "Effort", value: context.reasoning ?? "Default" },
  ];

  const rows: DetailRow[] = [
    {
      id: "provider",
      icon: <ProviderMark manifest={facts.manifest} role="icon" size={13} scaleWithFont="ui" />,
      label: "Provider",
      value: `${facts.name} ${version}`,
      status: kind === "blocked" ? "failed" : kind === "preparing" ? "running" : "done",
      statusLabel: kind === "blocked" ? "Sign-in expired" : kind === "preparing" ? "Starting" : "Signed in",
    },
    {
      id: "account",
      icon: <AccountCircleOutlined fontSize="inherit" />,
      label: "Account",
      value: facts.account,
      status: kind === "blocked" ? "failed" : "done",
      statusLabel: kind === "blocked" ? "Re-authenticate" : "Ready",
    },
    {
      id: "machine",
      icon: <DnsOutlined fontSize="inherit" />,
      label: "Machine",
      value: `${machine} · ${kind === "preparing" ? "starting worker" : "online"}`,
      status: kind === "preparing" ? "running" : "done",
      statusLabel: kind === "preparing" ? "Starting" : "Online",
    },
    {
      id: "worktree",
      icon: <AccountTreeOutlined fontSize="inherit" />,
      label: "Worktree",
      value: `${project}/${COCKPIT_BRANCH}`,
      mono: true,
      status: kind === "preparing" ? "running" : "done",
      statusLabel: kind === "preparing" ? "Syncing" : "Isolated worktree",
    },
    {
      id: "tools",
      icon: <ExtensionOutlined fontSize="inherit" />,
      label: "Tools",
      value: "Cowboy MCP · 16 tools, shell (isolated)",
      status: "done",
      statusLabel: "Active",
    },
    {
      id: "memory",
      icon: <MemoryOutlined fontSize="inherit" />,
      label: "Memory",
      value: kind === "cleared" ? "Matrix recall · kept across clear" : "Matrix recall · automatic",
      status: "done",
      statusLabel: "On",
    },
    {
      id: "instructions",
      icon: <DescriptionOutlined fontSize="inherit" />,
      label: "Instructions",
      value: "AGENTS.md · 3 files",
      status: "done",
      statusLabel: "Loaded",
    },
  ];

  const openRunConfig = () => (onOpenRunConfig ? onOpenRunConfig() : onNotify?.("Opened Run Configuration (␣TR)"));

  return (
    <Box
      data-ui-empty-canvas={kind}
      tabIndex={0}
      data-desktop-keys="own"
      aria-label={`${head.title}. ${head.body}`}
      onFocus={() => setOwns(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOwns(false);
      }}
      onKeyDown={(e) => {
        if (document.documentElement.dataset.desktopLeader === "armed" || e.metaKey || e.ctrlKey || e.altKey) return;
        if (isBareModifierKey(e.key)) return;
        // `za` within timeoutlen; any other continuation is consumed (K-09).
        const z = pendingZ.take();
        let handled = true;
        if (z) {
          if (e.key === "a") setExpanded((v) => !v);
        } else if (e.key === "z") pendingZ.arm();
        else if (kind === "blocked" && (e.key === "r" || e.key === "R")) onNotify?.(`Re-authenticating ${facts.name} on ${machine}…`);
        else handled = false;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      sx={{
        flex: 1,
        minHeight: "100%",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        py: uiSize(24),
        px: uiSize(16),
        outline: "none",
      }}
    >
      <Box sx={{ width: "100%", maxWidth: uiSize(520), display: "flex", flexDirection: "column", gap: uiSize(14) }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(12) }}>
          <Box
            sx={{
              position: "relative",
              width: uiSize(44),
              height: uiSize(44),
              flexShrink: 0,
              display: "grid",
              placeItems: "center",
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${kind === "blocked" ? tokens.tones.error.border : tokens.border.subtle}`,
            }}
          >
            <ProviderMark manifest={facts.manifest} role="icon" size={26} scaleWithFont="ui" />
            {head.status ? (
              <Box
                sx={{
                  position: "absolute",
                  right: uiSize(-5),
                  bottom: uiSize(-5),
                  display: "grid",
                  placeItems: "center",
                  width: uiSize(18),
                  height: uiSize(18),
                  borderRadius: "50%",
                  bgcolor: tokens.surface.panel,
                  border: `1px solid ${tokens.border.subtle}`,
                }}
              >
                <StatusGlyph status={head.status} label={head.statusLabel} size={11} />
              </Box>
            ) : null}
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Text as="div" role="section" sx={{ fontSize: UI_TYPE.xl, lineHeight: 1.35 }}>
              {head.title}
            </Text>
            <Text as="div" role="body" tone="secondary" sx={{ fontSize: UI_TYPE.base, lineHeight: 1.55, mt: uiSize(2) }}>
              {head.body}
              {"bodyKey" in head && head.bodyKey ? (
                <Box component="span" sx={{ display: "inline-flex", verticalAlign: "middle", ml: uiSize(6) }}>
                  <Keycap keys={head.bodyKey} size="xs" />
                </Box>
              ) : null}
            </Text>
          </Box>
        </Box>

        {/* One ␣TR on screen (C-07): blocked, the Switch provider action carries it. */}
        <RunConfigStrip
          items={items}
          density="bar"
          icon={<TuneOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut={kind === "blocked" ? "" : "␣TR"}
          onOpen={openRunConfig}
        />

        {kind === "blocked" ? (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(6) }}>
            <ChromeAction
              label={`Re-authenticate ${facts.name} on ${machine}`}
              icon={<RefreshOutlined fontSize="inherit" />}
              text="Re-authenticate"
              shortcut="R"
              tone="primary"
              inScope={owns}
              onClick={() => onNotify?.(`Re-authenticating ${facts.name} on ${machine}…`)}
            />
            <ChromeAction
              label="Switch provider or account (Run Configuration)"
              icon={<SwapHorizOutlined fontSize="inherit" />}
              text="Switch provider"
              shortcut="␣TR"
              onClick={openRunConfig}
            />
          </Box>
        ) : null}

        <Box sx={{ borderTop: `1px solid ${tokens.border.subtle}`, pt: uiSize(8) }}>
          <ButtonBase
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            sx={{
              display: "flex",
              width: "100%",
              justifyContent: "flex-start",
              alignItems: "center",
              gap: uiSize(6),
              height: uiSize(24),
              px: uiSize(2),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              color: tokens.text.muted,
              fontSize: UI_TYPE.sm,
              fontWeight: 620,
              "&:hover": { color: tokens.text.primary },
            }}
          >
            <DisclosureChevron open={expanded} />
            Session
            <Box component="span" sx={{ flex: 1 }} />
            <Keycap keys="za" size="xs" state={owns ? "available" : "inactive"} />
          </ButtonBase>
          {expanded ? (
            <Box
              sx={{
                mt: uiSize(4),
                display: "grid",
                gridTemplateColumns: `${uiSize(16)} minmax(${uiSize(72)}, max-content) minmax(0, 1fr) auto`,
                columnGap: uiSize(8),
                rowGap: uiSize(5),
                alignItems: "baseline",
                fontSize: UI_TYPE.md,
              }}
            >
              {rows.map((row) => (
                <React.Fragment key={row.id}>
                  <FirstLineGlyph linePx={11.5} lineHeight={1.45} sx={{ color: tokens.text.muted, fontSize: UI_TYPE.base, alignSelf: "start" }}>
                    {row.icon}
                  </FirstLineGlyph>
                  <Box sx={{ color: tokens.text.muted, lineHeight: 1.45 }}>{row.label}</Box>
                  <Box
                    title={row.value}
                    sx={{
                      color: tokens.text.primary,
                      lineHeight: 1.45,
                      minWidth: 0,
                      overflowWrap: "anywhere",
                      fontFamily: row.mono ? UI_FONT_FAMILY.mono : undefined,
                      fontSize: row.mono ? UI_TYPE.sm : undefined,
                    }}
                  >
                    {row.value}
                  </Box>
                  <Box sx={{ alignSelf: "center", display: "inline-flex" }}>
                    {row.status ? <StatusGlyph status={row.status} label={row.statusLabel} size={11} /> : null}
                  </Box>
                </React.Fragment>
              ))}
            </Box>
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Skeletons

const shimmer = keyframes`
  0% { background-position: 120% 0; }
  100% { background-position: -20% 0; }
`;

function useBoneSx(): Record<string, unknown> {
  const tokens = useUiTokens();
  return {
    bgcolor: tokens.border.subtle,
    backgroundImage: `linear-gradient(90deg, transparent 0%, ${tokens.surface.hover} 50%, transparent 100%)`,
    backgroundSize: "40% 100%",
    backgroundRepeat: "no-repeat",
    animation: `${shimmer} 1.8s ease-in-out infinite`,
    "@media (prefers-reduced-motion: reduce)": { animation: "none", backgroundImage: "none" },
  };
}

/** One text line at the transcript's reading rhythm (UI_TYPE.lg × 1.6). */
function BoneLine({ width, line = 13.5 }: { width: string; line?: number }): React.JSX.Element {
  const bone = useBoneSx();
  return (
    <Box sx={{ height: uiSize(line * 1.6), display: "flex", alignItems: "center" }}>
      <Box sx={{ ...bone, width, height: uiSize(line * 0.62), borderRadius: `${String(UI_RADIUS.tail)}px` }} />
    </Box>
  );
}

/** "Restoring <provider> conversation": the session opens before its rows. */
export function DesktopTranscriptSkeleton({ provider }: { provider: string }): React.JSX.Element {
  const tokens = useUiTokens();
  const bone = useBoneSx();
  const facts = providerFacts(provider);
  const frame = { border: `1px solid ${tokens.border.subtle}`, bgcolor: tokens.surface.subtle };
  return (
    <Box
      role="status"
      aria-busy="true"
      aria-label={`Restoring ${facts.name} conversation`}
      data-ui-transcript-skeleton=""
      sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), minWidth: 0 }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), color: tokens.text.muted, fontSize: UI_TYPE.sm }}>
        <ProviderMark manifest={facts.manifest} role="icon" size={14} scaleWithFont="ui" />
        <span>{`Restoring ${facts.name} conversation`}</span>
        <LoadingMark tone="accent" size={10} label="Restoring" />
      </Box>

      {/* User bubble: right-aligned, bubble radius with the speaker-side tail. */}
      <Box
        sx={{
          alignSelf: "flex-end",
          width: "min(46%, 100%)",
          px: uiSize(12),
          py: uiSize(8),
          borderRadius: `${String(UI_RADIUS.bubble)}px ${String(UI_RADIUS.bubble)}px ${String(UI_RADIUS.tail)}px ${String(UI_RADIUS.bubble)}px`,
          ...frame,
        }}
      >
        <BoneLine width="92%" />
        <BoneLine width="58%" />
      </Box>

      {/* Thought row: leading glyph on the first line, two lines of text. */}
      <Box sx={{ display: "flex", gap: uiSize(8), px: uiSize(10), py: uiSize(6), borderRadius: `${String(UI_RADIUS.control)}px`, ...frame }}>
        <FirstLineGlyph linePx={11.5} lineHeight={1.6}>
          <Box sx={{ ...bone, width: uiSize(12), height: uiSize(12), borderRadius: "50%" }} />
        </FirstLineGlyph>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <BoneLine width="64%" line={11.5} />
          <BoneLine width="36%" line={11.5} />
        </Box>
      </Box>

      {/* Tool rows: icon slot, one line, status at the end. */}
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
        {["48%", "62%"].map((w) => (
          <Box
            key={w}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(8),
              height: uiSize(30),
              px: uiSize(10),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              ...frame,
            }}
          >
            <Box sx={{ ...bone, width: uiSize(12), height: uiSize(12), borderRadius: `${String(UI_RADIUS.tail)}px` }} />
            <Box sx={{ ...bone, width: w, height: uiSize(7), borderRadius: `${String(UI_RADIUS.tail)}px` }} />
            <Box sx={{ flex: 1 }} />
            <Box sx={{ ...bone, width: uiSize(10), height: uiSize(10), borderRadius: "50%" }} />
          </Box>
        ))}
      </Box>

      {/* Assistant reply: full width, tail on the agent's side. */}
      <Box
        sx={{
          px: uiSize(12),
          py: uiSize(8),
          borderRadius: `${String(UI_RADIUS.bubble)}px ${String(UI_RADIUS.bubble)}px ${String(UI_RADIUS.bubble)}px ${String(UI_RADIUS.tail)}px`,
          ...frame,
        }}
      >
        <BoneLine width="94%" />
        <BoneLine width="88%" />
        <BoneLine width="96%" />
        <BoneLine width="52%" />
      </Box>
    </Box>
  );
}

/** The top of the history while older turns page in, or after that failed. */
export function ScrollbackRow({
  state,
  detail,
  live,
  onRetry,
}: {
  state: "loading" | "failed";
  detail?: string | undefined;
  /** The transcript owns focus, so `R` runs. */
  live?: boolean | undefined;
  onRetry?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  if (state === "loading")
    return (
      <Box role="status" aria-live="polite" sx={{ display: "flex", alignItems: "center", gap: uiSize(10), minWidth: 0, minHeight: uiSize(26) }}>
        <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), color: tokens.text.muted, fontSize: UI_TYPE.sm, flexShrink: 0 }}>
          <LoadingMark tone="accent" size={10} label="Loading older turns" />
          {detail ?? "Loading older turns"}
        </Box>
        <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
      </Box>
    );
  return (
    <Box
      role="alert"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        minHeight: uiSize(30),
        px: uiSize(10),
        py: uiSize(3),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.tones.error.bg,
        border: `1px solid ${tokens.tones.error.border}`,
        minWidth: 0,
      }}
    >
      <StatusGlyph status="failed" label="Older turns failed to load" size={12} />
      <Text as="div" role="caption" sx={{ flex: 1, minWidth: 0, color: tokens.text.primary }}>
        {detail ?? "Older turns didn't load"}
      </Text>
      <ChromeAction label="Retry loading older turns" icon={<RefreshOutlined fontSize="inherit" />} text="Retry" shortcut="R" inScope={live} onClick={() => onRetry?.()} />
    </Box>
  );
}
