import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AlternateEmailOutlined,
  ArrowBackOutlined,
  AttachFileOutlined,
  ChecklistOutlined,
  CleaningServicesOutlined,
  CodeOutlined,
  DataObjectOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  DragIndicatorOutlined,
  EditNoteOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  FormatBoldOutlined,
  FormatItalicOutlined,
  FormatListBulletedOutlined,
  FormatQuoteOutlined,
  KeyboardArrowDownOutlined,
  LinkOutlined,
  LockOpenOutlined,
  LockOutlined,
  NotesOutlined,
  OpenInNewOutlined,
  QuickreplyOutlined,
  RefreshOutlined,
  ScheduleOutlined,
  SendRounded,
  StopRounded,
  TitleOutlined,
  TuneOutlined,
  UndoOutlined,
} from "@mui/icons-material";
import {
  Action,
  ChoiceMenu,
  ChromeAction,
  Divider,
  Keycap,
  PaneHeader,
  Progress,
  RunConfigStrip,
  Stack,
  StatusBadge,
  StatusDot,
  Surface,
  SurfaceHost,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
  type RunConfigSummaryItem,
} from "@cowboy/web/ui";
import {
  INITIAL_PLAN_STEPS,
  type PendingPromptItem,
  type PlanStepItem,
  type PromptTarget,
} from "./cockpitFixtures";
import { DND_SESSION_DRAFT } from "./DesktopWorkspaceSidebar";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { ShortcutTooltip } from "./ShortcutTooltip";

const DND_PENDING_ITEM = "application/x-cowboy-pending-item";

type ActivePromptBuffer =
  | { kind: "prompt" }
  | { kind: "queued"; item: PendingPromptItem }
  | { kind: "draft"; item: PendingPromptItem };

export interface PromptTargetOption {
  readonly id: PromptTarget;
  readonly slotNumber?: number | undefined;
}

export interface DesktopPromptPaneProps {
  focused: boolean;
  zoomed: boolean;
  promptTarget: PromptTarget;
  promptPinned: boolean;
  targetOptions: readonly PromptTargetOption[];
  editorRef?: React.RefObject<HTMLTextAreaElement | null> | undefined;
  runConfigSummary: readonly RunConfigSummaryItem[];
  planSteps?: readonly PlanStepItem[] | undefined;
  queueItems: readonly PendingPromptItem[];
  draftItems: readonly PendingPromptItem[];
  onChangeQueueItems: React.Dispatch<React.SetStateAction<PendingPromptItem[]>>;
  onChangeDraftItems: React.Dispatch<React.SetStateAction<PendingPromptItem[]>>;
  draftText: string;
  stagedCitation: string | null;
  contextPct?: number | undefined;
  isRunning?: boolean | undefined;
  deliveryMode?: "Steer" | "Queue" | undefined;
  onChangeDeliveryMode?: ((next: "Steer" | "Queue") => void) | undefined;
  onVimModeChange?: ((mode: "INSERT" | "NORMAL") => void) | undefined;
  onActivate: () => void;
  onTogglePinned: () => void;
  /** BTW side question about the target session (`␣?`). */
  btwOpen?: boolean | undefined;
  onToggleBtw?: (() => void) | undefined;
  /** `␣L` / `␣Q` / `␣D` from the cockpit leader: open that panel and focus its list. */
  companionRequest?: { tab: "plan" | "queue" | "drafts"; seq: number } | undefined;
  /** Prompt target menu (`␣WT`), opened by the cockpit's leader handler. */
  targetMenuOpen: boolean;
  onTargetMenuOpenChange: (open: boolean) => void;
  onToggleZoom: () => void;
  onChangeTarget: (target: PromptTarget) => void;
  onChangeDraftText: (next: string) => void;
  onClearCitation: () => void;
  onSend: () => void;
  onStopTurn?: (() => void) | undefined;
  onCompact?: (() => void) | undefined;
  onClearConversation?: (() => void) | undefined;
  onSchedule?: (() => void) | undefined;
  onReloadSession?: (() => void) | undefined;
  onOpenPlanSurface: () => void;
  onOpenRunConfig: () => void;
  onNotify: (msg: string) => void;
}

/**
 * Frameless Desktop Prompt Workbench (strictly per-conversation):
 * - Draft text, RunConfig, Plan, Queue, Drafts, Context %, Delivery mode, and Stop/Running
 *   all track the active target conversation independently.
 * - Single-row Rich-Text toolbar (never wraps `Rich [␣M]` onto an orphan second line).
 * - Unified 2-row footer with fixed bottom-right `Stop [⌘.]` (disabled when idle) and `Send [⌘↵]`.
 */
export function DesktopPromptPane({
  focused,
  zoomed,
  promptTarget,
  promptPinned,
  targetOptions,
  editorRef: externalEditorRef,
  runConfigSummary,
  planSteps = INITIAL_PLAN_STEPS,
  queueItems,
  draftItems,
  onChangeQueueItems: setQueueItems,
  onChangeDraftItems: setDraftItems,
  draftText,
  stagedCitation,
  contextPct = 38,
  isRunning = false,
  deliveryMode: controlledDeliveryMode,
  onChangeDeliveryMode,
  onVimModeChange,
  onActivate,
  onTogglePinned,
  targetMenuOpen,
  onTargetMenuOpenChange,
  companionRequest,
  btwOpen = false,
  onToggleBtw,
  onToggleZoom,
  onChangeTarget,
  onChangeDraftText,
  onClearCitation,
  onSend,
  onStopTurn,
  onCompact,
  onClearConversation,
  onSchedule,
  onReloadSession,
  onOpenPlanSurface,
  onOpenRunConfig,
  onNotify,
}: DesktopPromptPaneProps): React.JSX.Element {
  const tokens = useUiTokens();
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = externalEditorRef ?? internalRef;
  const { metas, mock } = useDesktopCockpitData();
  const targetMeta = metas[promptTarget];
  const activeOption = targetOptions.find((o) => o.id === promptTarget);

  const [companionTab, setCompanionTab] = useState<"plan" | "queue" | "drafts" | null>("queue");
  const [activeBuffer, setActiveBuffer] = useState<ActivePromptBuffer>({ kind: "prompt" });
  const [bufferDraft, setBufferDraft] = useState("");
  const [sourceMode, setSourceMode] = useState(false);
  const [localDeliveryMode, setLocalDeliveryMode] = useState<"Steer" | "Queue">("Steer");
  const [dragHoverTarget, setDragHoverTarget] = useState<
    "queue" | "drafts" | "editor" | string | null
  >(null);

  const deliveryMode = controlledDeliveryMode ?? localDeliveryMode;
  const setDeliveryMode = (next: "Steer" | "Queue") => {
    setLocalDeliveryMode(next);
    onChangeDeliveryMode?.(next);
  };
  const setVimMode = (next: "INSERT" | "NORMAL") => {
    onVimModeChange?.(next);
  };

  useEffect(() => {
    setActiveBuffer({ kind: "prompt" });
  }, [promptTarget]);

  const movePendingBetweenLists = (
    payload: { kind: "queued" | "draft"; id: string },
    dest: "queue" | "drafts",
    beforeId?: string,
  ) => {
    if (payload.kind === "queued" && dest === "queue") {
      if (!beforeId || beforeId === payload.id) return;
      setQueueItems((prev) => {
        const idx = prev.findIndex((q) => q.id === payload.id);
        const targetIdx = prev.findIndex((q) => q.id === beforeId);
        if (idx < 0 || targetIdx < 0) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(idx, 1);
        if (!moved) return prev;
        copy.splice(targetIdx, 0, moved);
        return copy;
      });
      onNotify("Reordered Prompt Queue execution order");
      return;
    }
    if (payload.kind === "draft" && dest === "queue") {
      const found = draftItems.find((d) => d.id === payload.id);
      if (!found) return;
      setDraftItems((prev) => prev.filter((d) => d.id !== payload.id));
      setQueueItems((prev) => [
        ...prev,
        { ...found, kind: "queued", meta: "Enqueued from Drafts" },
      ]);
      setCompanionTab("queue");
      onNotify("Moved Session Draft → Queue");
      return;
    }
    if (payload.kind === "queued" && dest === "drafts") {
      const found = queueItems.find((q) => q.id === payload.id);
      if (!found) return;
      setQueueItems((prev) => prev.filter((q) => q.id !== payload.id));
      setDraftItems((prev) => [
        { ...found, kind: "draft", meta: "Demoted from Queue (safe)" },
        ...prev,
      ]);
      setCompanionTab("drafts");
      onNotify("Demoted Queue item → Drafts (auto-send cancelled)");
    }
  };

  const parsePendingDrop = (
    e: React.DragEvent,
  ): { kind: "queued" | "draft"; id: string } | null => {
    const raw = e.dataTransfer.getData(DND_PENDING_ITEM);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as { kind: "queued" | "draft"; id: string };
    } catch {
      return null;
    }
  };

  const editorValue = activeBuffer.kind === "prompt" ? draftText : bufferDraft;
  const setEditorValue = (val: string) => {
    if (activeBuffer.kind === "prompt") onChangeDraftText(val);
    else setBufferDraft(val);
  };

  // Queue / Drafts list grammar (FOCUS.md "Queue and Draft"): J/K move, gg/G
  // ends, L/Enter/I open, R return to Drafts (Queue), Q enqueue (Drafts),
  // X remove, H/Esc back to the editor. Hints paint only on the cursor row.
  const listRef = useRef<HTMLDivElement | null>(null);
  const [listFocused, setListFocused] = useState(false);
  const [listCursor, setListCursor] = useState<string | null>(null);
  const pendingG = useRef(false);
  const listItems =
    companionTab === "queue" ? queueItems : companionTab === "drafts" ? draftItems : [];
  const cursorId = listItems.some((i) => i.id === listCursor)
    ? listCursor
    : (listItems[0]?.id ?? null);

  useEffect(() => {
    if (!companionRequest) return;
    setCompanionTab(companionRequest.tab);
    requestAnimationFrame(() => {
      if (companionRequest.tab === "plan") return;
      listRef.current?.focus();
    });
  }, [companionRequest]);

  const removePending = (item: PendingPromptItem) => {
    if (item.kind === "queued") setQueueItems((prev) => prev.filter((q) => q.id !== item.id));
    else setDraftItems((prev) => prev.filter((d) => d.id !== item.id));
    onNotify(`Removed ${item.kind === "queued" ? "queued prompt" : "draft"}`);
  };

  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const idx = Math.max(
      0,
      listItems.findIndex((i) => i.id === cursorId),
    );
    const item = listItems[idx];
    const key = e.key;
    if (key !== "g") pendingG.current = false;
    let handled = true;
    if (key === "j" || key === "ArrowDown")
      setListCursor(listItems[Math.min(listItems.length - 1, idx + 1)]?.id ?? null);
    else if (key === "k" || key === "ArrowUp")
      setListCursor(listItems[Math.max(0, idx - 1)]?.id ?? null);
    else if (key === "G") setListCursor(listItems[listItems.length - 1]?.id ?? null);
    else if (key === "g") {
      if (pendingG.current) setListCursor(listItems[0]?.id ?? null);
      pendingG.current = !pendingG.current;
    } else if ((key === "Enter" || key === "l" || key === "i") && item) openPendingBuffer(item);
    else if (key === "r" && item?.kind === "queued")
      movePendingBetweenLists({ kind: "queued", id: item.id }, "drafts");
    else if (key === "q" && item?.kind === "draft")
      movePendingBetweenLists({ kind: "draft", id: item.id }, "queue");
    else if (key === "x" && item) removePending(item);
    else if (key === "Escape" || key === "h") textareaRef.current?.focus();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const openPendingBuffer = (item: PendingPromptItem) => {
    setActiveBuffer({ kind: item.kind, item });
    setBufferDraft(item.text);
    setVimMode("INSERT");
    textareaRef.current?.focus();
  };

  const saveAndCloseBuffer = () => {
    if (activeBuffer.kind === "queued") {
      setQueueItems((prev) =>
        prev.map((q) => (q.id === activeBuffer.item.id ? { ...q, text: bufferDraft } : q)),
      );
      onNotify("Saved Queue item edits & released hold");
    } else if (activeBuffer.kind === "draft") {
      setDraftItems((prev) =>
        prev.map((d) =>
          d.id === activeBuffer.item.id ? { ...d, text: bufferDraft, meta: "Saved just now" } : d,
        ),
      );
      onNotify("Saved Session Draft");
    }
    setActiveBuffer({ kind: "prompt" });
  };

  const applyFormat = (prefix: string, suffix = "", fallback = "text") => {
    const el = textareaRef.current;
    if (!el) {
      setEditorValue(`${editorValue}${prefix}${fallback}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? editorValue.length;
    const end = el.selectionEnd ?? editorValue.length;
    const selected = editorValue.slice(start, end) || fallback;
    const next = `${editorValue.slice(0, start)}${prefix}${selected}${suffix}${editorValue.slice(end)}`;
    setEditorValue(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + prefix.length + selected.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const doneCount = planSteps.filter((s) => s.done).length;

  const secondaryFooterBtnSx = (height: 24 | 28) => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: `${String(height)}px`,
    px: height === 28 ? "8px" : "7px",
    gap: "5px",
    borderRadius: `${String(height === 28 ? UI_RADIUS.control : UI_RADIUS.inset)}px`,
    bgcolor: tokens.surface.panel,
    border: `1px solid ${tokens.border.subtle}`,
    color: tokens.text.secondary,
    fontSize: "0.71rem",
    fontWeight: 580,
    lineHeight: 1,
    whiteSpace: "nowrap",
    flexShrink: 0,
    transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
    "&:hover": {
      bgcolor: tokens.surface.hover,
      borderColor: tokens.border.strong,
      color: tokens.text.primary,
    },
  });

  const formatButtons = [
    {
      id: "bold",
      label: "Bold",
      shortcut: "⌘B",
      icon: <FormatBoldOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("**", "**", "bold"),
    },
    {
      id: "italic",
      label: "Italic",
      shortcut: "⌘I",
      icon: <FormatItalicOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("*", "*", "italic"),
    },
    {
      id: "code",
      label: "Inline code",
      shortcut: "⌘⇧E",
      icon: <CodeOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("`", "`", "code"),
    },
    {
      id: "codeblock",
      label: "Code block",
      shortcut: "⌘⇧C",
      icon: <DataObjectOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("\n```rust\n", "\n```\n", "// snippet"),
    },
    {
      id: "link",
      label: "Link",
      shortcut: "⌘⇧K",
      icon: <LinkOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("[", "](https://)", "label"),
    },
    {
      id: "list",
      label: "Bullet list",
      shortcut: "⌘⇧8",
      icon: <FormatListBulletedOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("\n- ", "", "item"),
    },
    {
      id: "quote",
      label: "Blockquote",
      shortcut: "⌘⇧9",
      icon: <FormatQuoteOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("\n> ", "", "quote"),
    },
    {
      id: "heading",
      label: "Heading",
      shortcut: "⌘⌥1",
      icon: <TitleOutlined sx={{ fontSize: "0.95rem" }} />,
      run: () => applyFormat("\n## ", "", "Section"),
    },
  ];

  return (
    <SurfaceHost
      instanceId="prompt"
      focused={focused}
      tintedWhenFocused
      onActivate={onActivate}
      header={
        <PaneHeader
          focused={focused}
          title={
            <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
              {targetOptions.length > 1 ? (
                <ChoiceMenu
                  label="Prompt target"
                  chord="␣WT"
                  align="start"
                  tone={promptPinned ? "warning" : "accent"}
                  status={
                    promptPinned ? (
                      <LockOutlined data-ui-prompt-pin="pinned" sx={{ fontSize: "0.8rem" }} />
                    ) : null
                  }
                  options={targetOptions.map((opt) => {
                    const meta = metas[opt.id];
                    return {
                      id: opt.id,
                      title: opt.slotNumber
                        ? `[${String(opt.slotNumber)}] ${meta.label}`
                        : meta.label,
                      short: `${opt.slotNumber ? `[${String(opt.slotNumber)}] ` : ""}→ ${meta.shortLabel}`,
                      icon: (
                        <StatusDot
                          tone={promptPinned && opt.id === promptTarget ? "warning" : meta.tone}
                          size={6}
                        />
                      ),
                      trailing: <StatusBadge label={meta.relationTag} tone={meta.tone} size="xs" />,
                    };
                  })}
                  value={promptTarget}
                  onChange={(next) => onChangeTarget(next)}
                  open={targetMenuOpen}
                  onOpenChange={onTargetMenuOpenChange}
                  actions={[
                    {
                      id: "pin",
                      title: promptPinned ? "Unpin target (auto target)" : "Pin target",
                      key: "p",
                      icon: promptPinned ? (
                        <LockOpenOutlined sx={{ fontSize: "1rem" }} />
                      ) : (
                        <LockOutlined sx={{ fontSize: "1rem" }} />
                      ),
                      active: promptPinned,
                    },
                  ]}
                  onAction={(id) => {
                    if (id === "pin") onTogglePinned();
                  }}
                />
              ) : null}
            </Stack>
          }
          actions={
            <Stack direction="row" gap="xxs" align="center">
              <ChromeAction
                label="Reload session runtime"
                icon={<RefreshOutlined sx={{ fontSize: "0.9rem" }} />}
                shortcut="␣TL"
                onClick={() =>
                  onReloadSession
                    ? onReloadSession()
                    : onNotify(`Reloaded runtime for ${targetMeta.shortLabel}`)
                }
              />
              <ChromeAction
                label={zoomed ? "Unzoom Prompt" : "Zoom Prompt"}
                icon={
                  zoomed ? (
                    <FullscreenExitOutlined sx={{ fontSize: "0.9rem" }} />
                  ) : (
                    <FullscreenOutlined sx={{ fontSize: "0.9rem" }} />
                  )
                }
                shortcut="␣WZ"
                active={zoomed}
                inScope={focused}
                onClick={onToggleZoom}
              />
            </Stack>
          }
        />
      }
      footer={
        <Box
          sx={{ borderTop: `1px solid ${tokens.border.subtle}`, bgcolor: tokens.surface.subtle }}
        >
          {/* Row 1: Single-Row Rich-Text Toolbar (never wraps Rich/Raw onto an orphan 2nd line) */}
          <Box
            data-ui-rich-text-toolbar="true"
            sx={{
              display: "flex",
              alignItems: "center",
              flexWrap: "nowrap",
              height: "32px",
              gap: "4px",
              px: "6px",
              borderBottom: `1px solid ${tokens.border.subtle}`,
              overflow: "hidden",
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                flexWrap: "nowrap",
                gap: "1px",
                flex: 1,
                minWidth: 0,
                overflowX: "auto",
                scrollbarWidth: "none",
                "&::-webkit-scrollbar": { display: "none" },
              }}
            >
              {formatButtons.map((btn) => (
                <ShortcutTooltip key={btn.id} label={btn.label} shortcut={btn.shortcut}>
                  <ButtonBase
                    data-ui-format-btn={btn.id}
                    aria-label={`${btn.label} (${btn.shortcut})`}
                    onClick={btn.run}
                    sx={{
                      width: "22px",
                      height: "24px",
                      flexShrink: 0,
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      color: tokens.text.secondary,
                      transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
                      "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                    }}
                  >
                    {btn.icon}
                  </ButtonBase>
                </ShortcutTooltip>
              ))}

              <Box
                sx={{
                  width: "1px",
                  height: "13px",
                  bgcolor: tokens.border.subtle,
                  mx: "3px",
                  flexShrink: 0,
                }}
              />

              <ShortcutTooltip label="Mention file or symbol" shortcut="@">
                <ButtonBase
                  data-ui-format-btn="mention"
                  aria-label="Mention file or symbol (@)"
                  onClick={() => applyFormat("@", " ", "crates/cardea-proto/src/v3.rs")}
                  sx={{
                    width: "22px",
                    height: "24px",
                    flexShrink: 0,
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    color: tokens.text.secondary,
                    "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                  }}
                >
                  <AlternateEmailOutlined sx={{ fontSize: "0.88rem" }} />
                </ButtonBase>
              </ShortcutTooltip>
              <ShortcutTooltip label="Attach file or image" shortcut="⌘U">
                <ButtonBase
                  data-ui-format-btn="attach"
                  aria-label="Attach file or image (⌘U)"
                  onClick={() => onNotify("Opened attachment picker")}
                  sx={{
                    width: "22px",
                    height: "24px",
                    flexShrink: 0,
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    color: tokens.text.secondary,
                    "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                  }}
                >
                  <AttachFileOutlined sx={{ fontSize: "0.88rem" }} />
                </ButtonBase>
              </ShortcutTooltip>
            </Box>

            <Box
              sx={{ width: "1px", height: "13px", bgcolor: tokens.border.subtle, flexShrink: 0 }}
            />

            <ShortcutTooltip
              label={sourceMode ? "Markdown Raw Mode" : "Rich Text Mode"}
              shortcut="␣M"
              detail="Toggle between Rich editor and Raw monospace Markdown"
            >
              <ButtonBase
                data-ui-source-mode-btn="true"
                aria-label="Toggle Markdown source mode (␣M)"
                aria-pressed={sourceMode}
                onClick={() => setSourceMode((v) => !v)}
                sx={{
                  height: "22px",
                  px: "6px",
                  gap: "4px",
                  flexShrink: 0,
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: sourceMode ? tokens.accent.softBg : "transparent",
                  border: `1px solid ${sourceMode ? tokens.accent.softBorder : "transparent"}`,
                  color: sourceMode ? tokens.accent.main : tokens.text.secondary,
                  fontSize: "0.69rem",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  "&:hover": {
                    bgcolor: sourceMode ? tokens.accent.softBg : tokens.surface.hover,
                    color: sourceMode ? tokens.accent.main : tokens.text.primary,
                  },
                }}
              >
                {sourceMode ? (
                  <CodeOutlined sx={{ fontSize: "0.82rem" }} />
                ) : (
                  <NotesOutlined sx={{ fontSize: "0.82rem" }} />
                )}
                <span>{sourceMode ? "Raw" : "Rich"}</span>
                <Keycap keys="␣M" size="xs" state={sourceMode ? "active" : "available"} />
              </ButtonBase>
            </ShortcutTooltip>
          </Box>

          {/* Row 2: Unified Session Utility Strip (Compact · Clear | Delivery) — zero redundant NORMAL badge */}
          <Box
            data-ui-prompt-utility-row="true"
            sx={{
              px: "10px",
              height: "34px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              flexWrap: "nowrap",
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
              <ShortcutTooltip
                label="Compact conversation"
                shortcut="⌘⇧."
                detail={`${String(contextPct)}% context used (${String(Math.round(contextPct * 2))}k / 200k tokens)`}
              >
                <ButtonBase
                  data-ui-compact-btn="true"
                  aria-label={`Compact conversation (${String(contextPct)}% · ⌘⇧.)`}
                  onClick={() =>
                    onCompact ? onCompact() : onNotify("Compacted conversation context")
                  }
                  sx={secondaryFooterBtnSx(24)}
                >
                  <Progress variant="ring" value={contextPct} showPercent size={14} />
                  <Keycap keys="⌘⇧." size="xs" />
                </ButtonBase>
              </ShortcutTooltip>

              <ShortcutTooltip
                label="Clear conversation"
                shortcut="⌘⇧L"
                detail="Reset active turn context (reversible with Undo)"
              >
                <ButtonBase
                  data-ui-clear-btn="true"
                  aria-label="Clear conversation (⌘⇧L)"
                  onClick={() =>
                    onClearConversation
                      ? onClearConversation()
                      : onNotify("Cleared active turn context")
                  }
                  sx={secondaryFooterBtnSx(24)}
                >
                  <CleaningServicesOutlined sx={{ fontSize: "0.8rem" }} />
                  <span>Clear</span>
                  <Keycap keys="⌘⇧L" size="xs" />
                </ButtonBase>
              </ShortcutTooltip>
            </Box>

            <ShortcutTooltip
              label="Delivery mode"
              shortcut="⌥↵"
              detail="Steer interrupts active turn · Queue waits for next turn"
            >
              <ButtonBase
                data-ui-delivery-toggle="true"
                aria-label={`Delivery mode: ${deliveryMode} (⌥↵)`}
                onClick={() => {
                  const next = deliveryMode === "Steer" ? "Queue" : "Steer";
                  setDeliveryMode(next);
                  onNotify(`Delivery mode → ${next}`);
                }}
                sx={secondaryFooterBtnSx(24)}
              >
                <StatusDot tone={deliveryMode === "Steer" ? "accent" : "info"} size={6} />
                <span>{deliveryMode}</span>
                <Keycap keys="⌥↵" size="xs" />
              </ButtonBase>
            </ShortcutTooltip>
          </Box>

          {/* Row 3: Fixed Action Bar (Draft + Schedule left | Fixed Stop [⌘.] + Send [⌘↵] pinned far right) */}
          <Box
            data-ui-prompt-action-row="true"
            sx={{
              px: "10px",
              height: "40px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              flexWrap: "nowrap",
            }}
          >
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: "5px", minWidth: 0 }}>
              {activeBuffer.kind === "prompt" ? (
                <>
                  <ShortcutTooltip
                    label="Save as Draft"
                    shortcut="⌘S"
                    detail="Move editor text into Session Drafts"
                  >
                    <ButtonBase
                      data-ui-draft-btn="true"
                      aria-label="Save as Draft (⌘S)"
                      onClick={() => {
                        if (!draftText.trim()) return;
                        setDraftItems((prev) => [
                          {
                            id: mock.nextPreviewId("draft"),
                            kind: "draft",
                            text: draftText.trim(),
                            meta: "Saved just now",
                          },
                          ...prev,
                        ]);
                        onChangeDraftText("");
                        setCompanionTab("drafts");
                        onNotify(`Saved prompt to ${targetMeta.shortLabel} Drafts`);
                      }}
                      sx={secondaryFooterBtnSx(28)}
                    >
                      <EditNoteOutlined sx={{ fontSize: "0.9rem" }} />
                      <span>Draft</span>
                      <Keycap keys="⌘S" size="xs" />
                    </ButtonBase>
                  </ShortcutTooltip>
                  <ShortcutTooltip
                    label="Schedule send"
                    shortcut="␣H"
                    detail="Schedule this prompt for a later run"
                  >
                    <ButtonBase
                      data-ui-schedule-btn="true"
                      aria-label="Schedule draft (␣H)"
                      onClick={() =>
                        onSchedule ? onSchedule() : onNotify("Scheduled prompt for 09:00 UTC")
                      }
                      sx={secondaryFooterBtnSx(28)}
                    >
                      <ScheduleOutlined sx={{ fontSize: "0.88rem" }} />
                      <Keycap keys="␣H" size="xs" />
                    </ButtonBase>
                  </ShortcutTooltip>
                  {onToggleBtw ? (
                    <ShortcutTooltip
                      label="Side question"
                      shortcut="␣?"
                      detail={`Quick read-only question about ${targetMeta.shortLabel} · never enters the transcript`}
                    >
                      <ButtonBase
                        data-ui-btw-trigger="true"
                        aria-label="Side question (␣?)"
                        aria-pressed={btwOpen}
                        onClick={onToggleBtw}
                        sx={[
                          secondaryFooterBtnSx(28),
                          btwOpen
                            ? {
                                bgcolor: tokens.accent.softBg,
                                color: tokens.accent.main,
                                borderColor: tokens.accent.softBorder,
                              }
                            : {},
                        ]}
                      >
                        <QuickreplyOutlined sx={{ fontSize: "0.9rem" }} />
                        <Keycap keys="␣?" size="xs" state={btwOpen ? "active" : "available"} />
                      </ButtonBase>
                    </ShortcutTooltip>
                  ) : null}
                </>
              ) : (
                <ButtonBase
                  aria-label="Return to prompt (Esc)"
                  onClick={() => setActiveBuffer({ kind: "prompt" })}
                  sx={secondaryFooterBtnSx(28)}
                >
                  <ArrowBackOutlined sx={{ fontSize: "0.86rem" }} />
                  <span>Back</span>
                  <Keycap keys="Esc" size="xs" />
                </ButtonBase>
              )}
            </Box>

            <Box sx={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              <ShortcutTooltip
                label={isRunning ? "Stop current turn" : "Stop (idle)"}
                shortcut="⌘."
                detail={
                  isRunning
                    ? `Cancel running turn on ${targetMeta.shortLabel}`
                    : `${targetMeta.shortLabel} has no active turn running`
                }
              >
                <Box component="span" sx={{ display: "inline-flex" }}>
                  <ButtonBase
                    data-ui-stop-btn="true"
                    data-ui-stop-state={isRunning ? "active" : "disabled"}
                    aria-label={
                      isRunning ? "Stop current turn (⌘.)" : "Stop turn (disabled · idle)"
                    }
                    disabled={!isRunning}
                    onClick={() => {
                      if (!isRunning) return;
                      onStopTurn?.();
                    }}
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      height: "28px",
                      px: "8px",
                      gap: "4px",
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      bgcolor: isRunning ? tokens.tones.error.bg : tokens.surface.panel,
                      border: `1px solid ${isRunning ? tokens.tones.error.border : tokens.border.subtle}`,
                      color: isRunning ? tokens.tones.error.fg : tokens.text.muted,
                      opacity: isRunning ? 1 : 0.45,
                      fontSize: "0.71rem",
                      fontWeight: 620,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, opacity ${UI_MOTION.instant}`,
                      "&:hover": isRunning ? { filter: "brightness(1.08)" } : undefined,
                    }}
                  >
                    <StopRounded sx={{ fontSize: "0.94rem" }} />
                    <Keycap keys="⌘." size="xs" />
                  </ButtonBase>
                </Box>
              </ShortcutTooltip>

              {activeBuffer.kind === "prompt" ? (
                <ShortcutTooltip
                  label={`Send to ${targetMeta.shortLabel}`}
                  shortcut="⌘↵"
                  detail={targetMeta.label}
                >
                  <ButtonBase
                    data-ui-send-btn="true"
                    aria-label={`Send to ${targetMeta.shortLabel} (⌘↵)`}
                    onClick={onSend}
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      height: "28px",
                      px: "10px",
                      gap: "5px",
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      bgcolor: tokens.accent.main,
                      border: `1px solid ${tokens.accent.main}`,
                      color: tokens.accent.contrastText,
                      fontSize: "0.73rem",
                      fontWeight: 660,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      transition: `filter ${UI_MOTION.instant}`,
                      "&:hover": { filter: "brightness(1.08)" },
                    }}
                  >
                    <SendRounded sx={{ fontSize: "0.88rem" }} />
                    <span>Send</span>
                    <Keycap keys="⌘↵" size="xs" surface="onSolid" />
                  </ButtonBase>
                </ShortcutTooltip>
              ) : (
                <ButtonBase
                  data-ui-send-btn="true"
                  aria-label="Save buffer (⌘S)"
                  onClick={saveAndCloseBuffer}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    height: "28px",
                    px: "10px",
                    gap: "5px",
                    borderRadius: `${String(UI_RADIUS.control)}px`,
                    bgcolor: tokens.accent.main,
                    border: `1px solid ${tokens.accent.main}`,
                    color: tokens.accent.contrastText,
                    fontSize: "0.73rem",
                    fontWeight: 660,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    "&:hover": { filter: "brightness(1.08)" },
                  }}
                >
                  <span>Save</span>
                  <Keycap keys="⌘S" size="xs" state="active" />
                </ButtonBase>
              )}
            </Box>
          </Box>
        </Box>
      }
    >
      {/* Session-Scoped Run Configuration Strip (tracks active Prompt target: Main vs Fork #1) */}
      <Box
        sx={{
          px: "8px",
          py: "5px",
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        <RunConfigStrip
          items={runConfigSummary}
          density="bar"
          icon={<TuneOutlined sx={{ fontSize: "0.95rem" }} />}
          shortcut="␣TR"
          onOpen={onOpenRunConfig}
        />
      </Box>

      {/* Top Companion Stack: Plan · Queue · Drafts */}
      <Box
        data-ui-prompt-companion="true"
        sx={{
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "4px",
            px: "8px",
            py: "5px",
          }}
        >
          <Stack direction="row" gap="xs" align="center" wrap>
            {(
              [
                [
                  "plan",
                  `Plan ${String(doneCount)}/${String(planSteps.length)}`,
                  <ChecklistOutlined key="p" sx={{ fontSize: "0.85rem" }} />,
                ],
                [
                  "queue",
                  `Queue ${String(queueItems.length)}`,
                  <ScheduleOutlined key="q" sx={{ fontSize: "0.85rem" }} />,
                ],
                [
                  "drafts",
                  `Drafts ${String(draftItems.length)}`,
                  <EditNoteOutlined key="d" sx={{ fontSize: "0.85rem" }} />,
                ],
              ] as const
            ).map(([id, label, icon]) => {
              const active = companionTab === id;
              const isDropTarget = (id === "queue" || id === "drafts") && dragHoverTarget === id;
              return (
                <ButtonBase
                  key={id}
                  data-ui-companion-tab={id}
                  aria-pressed={active}
                  onClick={() => setCompanionTab((prev) => (prev === id ? null : id))}
                  onDragOver={(e) => {
                    if (id !== "queue" && id !== "drafts") return;
                    if (!Array.from(e.dataTransfer.types).includes(DND_PENDING_ITEM)) return;
                    e.preventDefault();
                    setDragHoverTarget(id);
                  }}
                  onDragLeave={() => setDragHoverTarget((t) => (t === id ? null : t))}
                  onDrop={(e) => {
                    if (id !== "queue" && id !== "drafts") return;
                    e.preventDefault();
                    setDragHoverTarget(null);
                    const p = parsePendingDrop(e);
                    if (p) movePendingBetweenLists(p, id);
                  }}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    height: "22px",
                    px: "7px",
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: isDropTarget
                      ? tokens.tones.warning.bg
                      : active
                        ? tokens.accent.softBg
                        : "transparent",
                    border: `1px solid ${
                      isDropTarget
                        ? tokens.tones.warning.border
                        : active
                          ? tokens.accent.softBorder
                          : tokens.border.subtle
                    }`,
                    color: isDropTarget
                      ? tokens.tones.warning.fg
                      : active
                        ? tokens.accent.main
                        : tokens.text.secondary,
                    fontSize: "0.7rem",
                    fontWeight: active || isDropTarget ? 650 : 540,
                  }}
                >
                  {icon}
                  <span>
                    {isDropTarget ? (id === "queue" ? "Drop → Queue" : "Drop → Drafts") : label}
                  </span>
                  <Keycap
                    keys={id === "plan" ? "␣L" : id === "queue" ? "␣Q" : "␣D"}
                    size="xs"
                    state={active ? "active" : "available"}
                  />
                </ButtonBase>
              );
            })}
          </Stack>

          <ButtonBase
            aria-label="Open Plan in Work Tab"
            onClick={onOpenPlanSurface}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              height: "22px",
              px: "6px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              color: tokens.text.muted,
              fontSize: "0.68rem",
              "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
            }}
          >
            <OpenInNewOutlined sx={{ fontSize: "0.8rem" }} />
            <Keycap keys="␣WP" size="xs" />
          </ButtonBase>
        </Box>

        {companionTab === "plan" ? (
          <Box sx={{ px: "10px", pb: "8px", display: "flex", flexDirection: "column", gap: "3px" }}>
            {planSteps.map((step) => (
              <Box
                key={step.id}
                sx={{ display: "flex", alignItems: "center", gap: "7px", py: "1px" }}
              >
                <StatusDot
                  tone={step.done ? "success" : step.active ? "accent" : "neutral"}
                  size={6}
                />
                <Text
                  role="caption"
                  tone={step.done ? "muted" : "primary"}
                  truncate
                  sx={{ textDecoration: step.done ? "line-through" : "none", fontSize: "0.74rem" }}
                >
                  {step.label}
                </Text>
              </Box>
            ))}
          </Box>
        ) : companionTab === "queue" ? (
          <Box
            data-ui-queue-list="true"
            ref={listRef}
            tabIndex={0}
            onFocus={() => setListFocused(true)}
            onBlur={() => setListFocused(false)}
            onKeyDown={onListKeyDown}
            onDragOver={(e) => {
              if (!Array.from(e.dataTransfer.types).includes(DND_PENDING_ITEM)) return;
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragHoverTarget(null);
              const p = parsePendingDrop(e);
              if (p) movePendingBetweenLists(p, "queue");
            }}
            sx={{
              px: "8px",
              pb: "8px",
              display: "flex",
              flexDirection: "column",
              gap: "3px",
              outline: "none",
            }}
          >
            {queueItems.length === 0 ? (
              <Box sx={{ px: "6px", py: "5px" }}>
                <Text
                  role="micro"
                  tone="muted"
                >{`No queued prompts for ${targetMeta.shortLabel} · drag a Draft here or press ⌥↵ to queue`}</Text>
              </Box>
            ) : null}
            {queueItems.map((q, idx) => (
              <Box
                key={q.id}
                data-ui-queue-item={q.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    DND_PENDING_ITEM,
                    JSON.stringify({ kind: "queued", id: q.id }),
                  );
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setDragHoverTarget(null)}
                onDragOver={(e) => {
                  if (!Array.from(e.dataTransfer.types).includes(DND_PENDING_ITEM)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDragHoverTarget(q.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragHoverTarget(null);
                  const p = parsePendingDrop(e);
                  if (p) movePendingBetweenLists(p, "queue", q.id);
                }}
                sx={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  px: "7px",
                  py: "5px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor:
                    activeBuffer.kind === "queued" && activeBuffer.item.id === q.id
                      ? tokens.accent.softBg
                      : listFocused && cursorId === q.id
                        ? tokens.surface.selected
                        : tokens.surface.panel,
                  border: `1px solid ${tokens.border.subtle}`,
                  "& [data-row-action]": { opacity: listFocused && cursorId === q.id ? 1 : 0 },
                  "&:hover [data-row-action]": { opacity: 1 },
                  "&::before":
                    dragHoverTarget === q.id
                      ? {
                          content: '""',
                          position: "absolute",
                          top: "-2px",
                          left: "4px",
                          right: "4px",
                          height: "2px",
                          bgcolor: tokens.accent.main,
                        }
                      : undefined,
                }}
              >
                <DragIndicatorOutlined
                  sx={{
                    fontSize: "0.8rem",
                    color: tokens.text.muted,
                    cursor: "grab",
                    flexShrink: 0,
                  }}
                />
                <ButtonBase
                  onClick={() => openPendingBuffer(q)}
                  sx={{
                    minWidth: 0,
                    flex: 1,
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                  }}
                >
                  <Text
                    role="caption"
                    as="div"
                    truncate
                    sx={{ width: "100%" }}
                  >{`#${String(idx + 1)} ${q.text}`}</Text>
                  <Text role="micro" tone="muted">
                    {q.meta}
                  </Text>
                </ButtonBase>
                <ButtonBase
                  data-row-action=""
                  aria-label="Return to Drafts (R)"
                  onClick={() => movePendingBetweenLists({ kind: "queued", id: q.id }, "drafts")}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    px: "5px",
                    height: "20px",
                    borderRadius: `${String(UI_RADIUS.tail)}px`,
                    color: tokens.text.muted,
                    fontSize: "0.65rem",
                    "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                  }}
                >
                  Draft
                  {listFocused && cursorId === q.id ? <Keycap keys="R" size="xs" /> : null}
                </ButtonBase>
                {listFocused && cursorId === q.id ? (
                  <Keycap keys="↵" size="xs" state="active" />
                ) : null}
              </Box>
            ))}
          </Box>
        ) : companionTab === "drafts" ? (
          <Box
            data-ui-draft-list="true"
            ref={listRef}
            tabIndex={0}
            onFocus={() => setListFocused(true)}
            onBlur={() => setListFocused(false)}
            onKeyDown={onListKeyDown}
            onDragOver={(e) => {
              if (!Array.from(e.dataTransfer.types).includes(DND_PENDING_ITEM)) return;
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragHoverTarget(null);
              const p = parsePendingDrop(e);
              if (p) movePendingBetweenLists(p, "drafts");
            }}
            sx={{
              px: "8px",
              pb: "8px",
              display: "flex",
              flexDirection: "column",
              gap: "3px",
              outline: "none",
            }}
          >
            {draftItems.map((d) => (
              <Box
                key={d.id}
                data-ui-draft-item={d.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    DND_PENDING_ITEM,
                    JSON.stringify({ kind: "draft", id: d.id }),
                  );
                  e.dataTransfer.setData(
                    DND_SESSION_DRAFT,
                    JSON.stringify({ id: d.id, text: d.text }),
                  );
                  e.dataTransfer.effectAllowed = "copyMove";
                }}
                onDragEnd={() => setDragHoverTarget(null)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  px: "7px",
                  py: "5px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor:
                    activeBuffer.kind === "draft" && activeBuffer.item.id === d.id
                      ? tokens.accent.softBg
                      : listFocused && cursorId === d.id
                        ? tokens.surface.selected
                        : tokens.surface.panel,
                  border: `1px solid ${tokens.border.subtle}`,
                  "& [data-row-action]": { opacity: listFocused && cursorId === d.id ? 1 : 0 },
                  "&:hover [data-row-action]": { opacity: 1 },
                }}
              >
                <DragIndicatorOutlined
                  sx={{
                    fontSize: "0.8rem",
                    color: tokens.text.muted,
                    cursor: "grab",
                    flexShrink: 0,
                  }}
                />
                <ButtonBase
                  onClick={() => openPendingBuffer(d)}
                  sx={{
                    minWidth: 0,
                    flex: 1,
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                  }}
                >
                  <Text role="caption" as="div" truncate sx={{ width: "100%" }}>
                    {d.text}
                  </Text>
                  <Text
                    role="micro"
                    tone="muted"
                  >{`${d.meta} · drag to Queue, Editor, or Workspace`}</Text>
                </ButtonBase>
                <ButtonBase
                  data-row-action=""
                  aria-label="Move to Queue (Q)"
                  onClick={() => movePendingBetweenLists({ kind: "draft", id: d.id }, "queue")}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    px: "5px",
                    height: "20px",
                    borderRadius: `${String(UI_RADIUS.tail)}px`,
                    color: tokens.accent.main,
                    fontSize: "0.65rem",
                    fontWeight: 620,
                    "&:hover": { bgcolor: tokens.accent.softBg },
                  }}
                >
                  Queue
                  {listFocused && cursorId === d.id ? <Keycap keys="Q" size="xs" /> : null}
                </ButtonBase>
                {listFocused && cursorId === d.id ? (
                  <Keycap keys="↵" size="xs" state="active" />
                ) : null}
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>

      {/* In-place Buffer Bar when editing a Queue or Draft item inside the same frameless editor */}
      {activeBuffer.kind !== "prompt" ? (
        <Box
          data-ui-buffer-edit-bar="true"
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "6px",
            px: "10px",
            py: "5px",
            bgcolor: tokens.tones.warning.bg,
            borderBottom: `1px solid ${tokens.tones.warning.border}`,
            flexShrink: 0,
            flexWrap: "wrap",
          }}
        >
          <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
            <StatusBadge
              label={
                activeBuffer.kind === "queued"
                  ? "Editing Queue · Hold active"
                  : "Editing Draft · Auto-saved"
              }
              tone={activeBuffer.kind === "queued" ? "warning" : "info"}
              size="xs"
            />
          </Stack>
          <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
            {activeBuffer.kind === "queued" ? (
              <ButtonBase
                data-ui-buffer-action="demote"
                aria-label="Demote to Drafts (u)"
                title="Demote to Drafts (u)"
                onClick={() => {
                  const moved = activeBuffer.item;
                  setQueueItems((prev) => prev.filter((x) => x.id !== moved.id));
                  setDraftItems((prev) => [
                    { ...moved, kind: "draft", text: bufferDraft, meta: "Demoted from Queue" },
                    ...prev,
                  ]);
                  setActiveBuffer({ kind: "prompt" });
                  setCompanionTab("drafts");
                }}
                sx={{
                  height: "22px",
                  px: "6px",
                  gap: "4px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  border: `1px solid ${tokens.border.subtle}`,
                  bgcolor: tokens.surface.panel,
                  color: tokens.text.secondary,
                  fontSize: "0.66rem",
                  fontWeight: 600,
                  "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
                }}
              >
                <UndoOutlined sx={{ fontSize: "0.82rem" }} />
                <span>Drafts</span>
                <Keycap keys="u" size="xs" />
              </ButtonBase>
            ) : (
              <ButtonBase
                data-ui-buffer-action="promote"
                aria-label="Promote to Workspace Document (p)"
                title="Promote to Workspace Document (p)"
                onClick={() => {
                  onNotify("Promoted Draft to independent Workspace Document");
                  setActiveBuffer({ kind: "prompt" });
                }}
                sx={{
                  height: "22px",
                  px: "6px",
                  gap: "4px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  border: `1px solid ${tokens.border.subtle}`,
                  bgcolor: tokens.surface.panel,
                  color: tokens.text.secondary,
                  fontSize: "0.66rem",
                  fontWeight: 600,
                  "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
                }}
              >
                <DescriptionOutlined sx={{ fontSize: "0.82rem" }} />
                <span>Promote</span>
                <Keycap keys="p" size="xs" />
              </ButtonBase>
            )}
            <ButtonBase
              data-ui-buffer-action="discard"
              aria-label="Discard edits (⌘⌫)"
              title="Discard unsaved edits (⌘⌫)"
              onClick={() => {
                setActiveBuffer({ kind: "prompt" });
                onNotify("Discarded unsaved buffer edits");
              }}
              sx={{
                height: "22px",
                px: "6px",
                gap: "4px",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                border: `1px solid ${tokens.tones.error.border}`,
                bgcolor: tokens.tones.error.bg,
                color: tokens.tones.error.fg,
                fontSize: "0.66rem",
                fontWeight: 600,
                "&:hover": { filter: "brightness(1.08)" },
              }}
            >
              <DeleteOutlineOutlined sx={{ fontSize: "0.82rem" }} />
              <span>Discard</span>
              <Keycap keys="⌘⌫" size="xs" />
            </ButtonBase>
            <ButtonBase
              data-ui-buffer-action="back"
              aria-label="Return to new prompt (Esc)"
              title="Back to prompt (Esc)"
              onClick={() => setActiveBuffer({ kind: "prompt" })}
              sx={{
                height: "22px",
                px: "6px",
                gap: "4px",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                border: `1px solid ${tokens.border.subtle}`,
                bgcolor: tokens.surface.panel,
                color: tokens.text.secondary,
                fontSize: "0.66rem",
                fontWeight: 600,
                "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
              }}
            >
              <ArrowBackOutlined sx={{ fontSize: "0.82rem" }} />
              <span>Back</span>
              <Keycap keys="Esc" size="xs" />
            </ButtonBase>
          </Stack>
        </Box>
      ) : null}

      {stagedCitation ? (
        <Box sx={{ px: "12px", pt: "6px", flexShrink: 0 }}>
          <Surface
            variant="subtle"
            radius="control"
            padding="sm"
            sx={{ borderColor: tokens.accent.softBorder }}
          >
            <Stack gap="xxs">
              <Stack direction="row" justify="space-between" align="center">
                <StatusBadge label="AgentBridge · Staged Context" tone="accent" size="xs" />
                <ButtonBase
                  onClick={onClearCitation}
                  sx={{ fontSize: "0.72rem", color: tokens.text.muted }}
                >
                  Clear
                </ButtonBase>
              </Stack>
              <Text
                role="mono"
                tone="secondary"
                sx={{ fontSize: "0.72rem", whiteSpace: "pre-wrap" }}
              >
                {stagedCitation}
              </Text>
            </Stack>
          </Surface>
        </Box>
      ) : null}

      {/* Frameless full-bleed editor canvas — ZERO inner border! (Also accepts Track 3 drop to edit in-place) */}
      <Box
        data-ui-editor-dropzone={dragHoverTarget === "editor" ? "active" : "idle"}
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer.types).includes(DND_PENDING_ITEM)) return;
          e.preventDefault();
          setDragHoverTarget("editor");
        }}
        onDragLeave={() => setDragHoverTarget((t) => (t === "editor" ? null : t))}
        onDrop={(e) => {
          e.preventDefault();
          setDragHoverTarget(null);
          const p = parsePendingDrop(e);
          if (!p) return;
          const found =
            p.kind === "queued"
              ? queueItems.find((q) => q.id === p.id)
              : draftItems.find((d) => d.id === p.id);
          if (found) {
            openPendingBuffer(found);
            onNotify(`Opened ${p.kind === "queued" ? "Queue item" : "Session Draft"} in-place`);
          }
        }}
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          position: "relative",
          bgcolor: dragHoverTarget === "editor" ? tokens.accent.focusFill : "transparent",
          boxShadow:
            dragHoverTarget === "editor" ? `inset 0 0 0 1px ${tokens.accent.softBorder}` : "none",
        }}
      >
        {dragHoverTarget === "editor" ? (
          <Box
            sx={{
              position: "absolute",
              top: "8px",
              right: "10px",
              pointerEvents: "none",
              zIndex: 2,
            }}
          >
            <StatusBadge label="Drop to edit in-place" tone="accent" size="xs" />
          </Box>
        ) : null}
        <textarea
          ref={textareaRef}
          data-ui-frameless-editor="true"
          value={editorValue}
          onFocus={() => {
            onActivate();
            setVimMode("INSERT");
          }}
          onBlur={() => setVimMode("NORMAL")}
          onChange={(e) => setEditorValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const mod = e.metaKey || e.ctrlKey;
            const lk = e.key.toLowerCase();
            if (e.altKey && !mod && e.key === "Enter") {
              e.preventDefault();
              const next = deliveryMode === "Steer" ? "Queue" : "Steer";
              setDeliveryMode(next);
              onNotify(`Delivery mode → ${next}`);
              return;
            }
            if (e.altKey && !mod && e.key >= "1" && e.key <= "4") {
              const target = targetOptions[Number(e.key) - 1];
              if (target) {
                e.preventDefault();
                onChangeTarget(target.id);
                onNotify(`Prompt target → ${metas[target.id].shortLabel}`);
              }
              return;
            }
            if (mod && !e.shiftKey && !e.altKey && lk === "b") {
              e.preventDefault();
              applyFormat("**", "**", "bold");
              return;
            }
            if (mod && !e.shiftKey && !e.altKey && lk === "i") {
              e.preventDefault();
              applyFormat("*", "*", "italic");
              return;
            }
            if (mod && e.shiftKey && lk === "e") {
              e.preventDefault();
              applyFormat("`", "`", "code");
              return;
            }
            if (mod && e.shiftKey && lk === "c") {
              e.preventDefault();
              applyFormat("\n```rust\n", "\n```\n", "// snippet");
              return;
            }
            if (mod && e.shiftKey && lk === "k") {
              e.preventDefault();
              applyFormat("[", "](https://)", "label");
              return;
            }
            if (mod && e.shiftKey && e.key === "8") {
              e.preventDefault();
              applyFormat("\n- ", "", "item");
              return;
            }
            if (mod && e.shiftKey && e.key === "9") {
              e.preventDefault();
              applyFormat("\n> ", "", "quote");
              return;
            }
            if (mod && e.altKey && e.key === "1") {
              e.preventDefault();
              applyFormat("\n## ", "", "Section");
              return;
            }
            if (mod && !e.shiftKey && lk === "u") {
              e.preventDefault();
              onNotify("Opened attachment picker");
              return;
            }
            if (mod && !e.shiftKey && e.key === ".") {
              e.preventDefault();
              if (isRunning) onStopTurn?.();
              return;
            }
            if (mod && e.shiftKey && (e.key === "." || e.key === ">")) {
              e.preventDefault();
              onCompact?.();
              return;
            }
            if (mod && e.shiftKey && lk === "l") {
              e.preventDefault();
              onClearConversation?.();
              return;
            }
            if (mod && e.key === "Enter") {
              e.preventDefault();
              if (activeBuffer.kind === "prompt") onSend();
              else saveAndCloseBuffer();
            } else if (mod && lk === "s") {
              e.preventDefault();
              if (activeBuffer.kind !== "prompt") saveAndCloseBuffer();
            } else if (mod && e.key === "Backspace" && activeBuffer.kind !== "prompt") {
              e.preventDefault();
              setActiveBuffer({ kind: "prompt" });
              onNotify("Discarded unsaved buffer edits");
            } else if (e.key === "Escape") {
              e.preventDefault();
              if (activeBuffer.kind !== "prompt") {
                setActiveBuffer({ kind: "prompt" });
              }
              setVimMode("NORMAL");
              textareaRef.current?.blur();
            }
          }}
          placeholder={
            activeBuffer.kind === "prompt"
              ? `Write to ${targetMeta.label}… (⌥1–⌥4 switch target · ⌘↵ Send → ${targetMeta.shortLabel})`
              : "Editing buffer in-place — same frameless experience as Prompt…"
          }
          style={{
            flex: 1,
            width: "100%",
            height: "100%",
            boxSizing: "border-box",
            border: 0,
            outline: "none",
            resize: "none",
            background: "transparent",
            color: tokens.text.primary,
            fontFamily: sourceMode ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
            fontSize: sourceMode ? "0.82rem" : "0.88rem",
            lineHeight: 1.55,
            padding: "10px 14px",
          }}
        />
      </Box>
    </SurfaceHost>
  );
}
