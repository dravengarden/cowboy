import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AlternateEmailOutlined,
  AttachFileOutlined,
  AutoAwesomeOutlined,
  CallMergeRounded,
  CallSplitOutlined,
  ChecklistOutlined,
  CleaningServicesOutlined,
  CloseRounded,
  CodeOutlined,
  DataObjectOutlined,
  EditNoteOutlined,
  FormatBoldOutlined,
  FormatItalicOutlined,
  FormatListBulletedOutlined,
  FormatQuoteOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LinkOutlined,
  LockOutlined,
  LockOpenOutlined,
  MoreHorizRounded,
  NotesOutlined,
  PlaylistPlayRounded,
  QuickreplyOutlined,
  RefreshOutlined,
  ReplyRounded,
  SaveOutlined,
  ScheduleOutlined,
  SendRounded,
  SkipNextRounded,
  StopRounded,
  TitleOutlined,
  TuneOutlined,
  UndoOutlined,
  VerticalSplitOutlined,
  WrapTextRounded,
  PauseRounded,
  PlaylistAddRounded,
  DeleteOutlineOutlined,
  SubdirectoryArrowRightRounded,
} from "@mui/icons-material";
import {
  DropdownCaret,
  ChoiceMenu,
  ChromeAction,
  KeyClaim,
  Keycap,
  LoadingMark,
  PaneHeader,
  Progress,
  RunConfigStrip,
  StatusDot,
  Surface,
  SurfaceHost,
  Text,
  Stack,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  uiHitSlop,
  uiSize,
  useUiTokens,
  type RunConfigSummaryItem,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import type { Attachment } from "@cowboy/web/attachments";
import type { Delivery } from "@cowboy/web/protocol";
import {
  INITIAL_PLAN_STEPS,
  type PendingPromptItem,
  type PlanStepItem,
  type PromptTarget,
} from "./cockpitFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { targetSessionId } from "./desktopCockpitData";
import { isDemoProvider } from "../../fixtures/providerFacts";
import {
  DELEGATED_INPUTS,
  DELIVERY_CHOICES,
  SESSION_CACHE,
  SKILL_HEAD_REVISION,
  pastedImageAttachment,
  queueRowSeed,
  utcClock,
  type DeliveryChoiceId,
  type QueueRowState,
  type SlashEntry,
} from "./desktopPromptFixtures";
import {
  PromptChip,
  PromptFoldBar,
  PromptMenu,
  shedTextBelow,
  type FoldBarItem,
  type PromptMenuItem,
} from "./DesktopPromptControls";
import { PromptPicker, type PromptPickerHandle, type PromptPickerMode } from "./DesktopSlashPicker";
import {
  DesktopDraftList,
  DesktopQueueList,
  QUEUE_TOGGLE_DRAIN_EVENT,
  QueueStatusGlyph,
} from "./DesktopQueueList";
import {
  CacheConfirmModal,
  PromptInterruptConfirm,
  REPEAT_CHORD,
  SchedulePopover,
  SessionActionConfirm,
} from "./DesktopPromptPopovers";

/** Names live in the tooltip; the chip itself is icon + count + key. */
const COMPANION_HINT = {
  plan: "Plan — steps done / total",
  queue: "Queue — prompts waiting to send",
  drafts: "Drafts — saved, not queued",
} as const;

type ActivePromptBuffer =
  | { kind: "prompt" }
  | { kind: "queued"; item: PendingPromptItem }
  | { kind: "draft"; item: PendingPromptItem };

/**
 * Leader keys the cockpit forwards to the Prompt canvas (`␣/ ␣F ␣H ␣J ␣M ␣E`,
 * `⌘.`, `⌘⇧.`, `⌘⇧L`). `attach` opens the `␣F` file picker on its Attach tab
 * (L64 moved Attach off `␣A`, which is now the Answer group).
 */
export type PromptRequestAction =
  | "slash"
  | "reference"
  | "attach"
  | "schedule"
  | "run-next"
  | "format"
  | "more"
  | "compact"
  | "clear"
  | "stop";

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
  /**
   * @deprecated Ignored. L73/L81: Send (`⌘↵`) always queues while a turn runs
   * and Steer (`⌘⇧↵`) always steers; there is no sticky delivery mode.
   */
  deliveryMode?: "Steer" | "Queue" | undefined;
  /** @deprecated Ignored (see `deliveryMode`). */
  onChangeDeliveryMode?: ((next: "Steer" | "Queue") => void) | undefined;
  onVimModeChange?: ((mode: "INSERT" | "NORMAL") => void) | undefined;
  onActivate: () => void;
  onTogglePinned: () => void;
  /** Fork the target into a side session (`␣TF`). */
  onFork?: (() => void) | undefined;
  /** BTW side question about the target session (`␣?`). */
  btwOpen?: boolean | undefined;
  onToggleBtw?: (() => void) | undefined;
  /** `␣L` / `␣Q` / `␣D` from the cockpit leader: open that panel and focus its list. */
  companionRequest?: { tab: "plan" | "queue" | "drafts"; seq: number } | undefined;
  /** Prompt-canvas leader keys forwarded by the cockpit. */
  promptRequest?: { action: PromptRequestAction; seq: number } | undefined;
  /** Prompt target menu (`␣WT`), opened by the cockpit's leader handler. */
  targetMenuOpen: boolean;
  onTargetMenuOpenChange: (open: boolean) => void;
  onToggleZoom: () => void;
  onChangeTarget: (target: PromptTarget) => void;
  onChangeDraftText: (next: string) => void;
  onClearCitation: () => void;
  /**
   * @deprecated Ignored. The pane delivers the New Prompt itself so Send
   * follows L73 (queue while running) regardless of the cockpit's state.
   */
  onSend?: (() => void) | undefined;
  onStopTurn?: (() => void) | undefined;
  onCompact?: (() => void) | undefined;
  onClearConversation?: (() => void) | undefined;
  onSchedule?: (() => void) | undefined;
  onReloadSession?: (() => void) | undefined;
  onOpenPlanSurface: () => void;
  onOpenRunConfig: () => void;
  /**
   * R2-10: the slot that answers delegated child questions. The hub owns the
   * rule; the chip only draws it. Default `␣TR` (Run configuration), which
   * never collides with the approval group `␣A`.
   */
  delegatedAnswerShortcut?: string | undefined;
  /** Opens Run configuration on its Context pane (falls back to `onOpenRunConfig`). */
  onAnswerDelegated?: (() => void) | undefined;
  onNotify: (msg: string) => void;
}

type Popover =
  | { kind: "picker"; mode: PromptPickerMode; inlineFrom?: number | undefined }
  | { kind: "delivery"; item?: PendingPromptItem | undefined }
  | { kind: "schedule"; item?: PendingPromptItem | undefined }
  | { kind: "format" }
  | { kind: "more" }
  | { kind: "compact" }
  | { kind: "clear" }
  | { kind: "reload" }
  | { kind: "stop" }
  | { kind: "discard" }
  | { kind: "send-pause"; item?: PendingPromptItem | undefined }
  | { kind: "remove"; item: PendingPromptItem; list: "queue" | "drafts" };

interface Chips {
  invocation: SlashEntry | null;
  references: string[];
  attachments: Attachment[];
}

const EMPTY_CHIPS: Chips = { invocation: null, references: [], attachments: [] };

const FORMATS = [
  {
    id: "bold",
    title: "Bold",
    key: "B",
    chord: "⌘B",
    icon: <FormatBoldOutlined />,
    wrap: ["**", "**", "bold"],
  },
  {
    id: "italic",
    title: "Italic",
    key: "I",
    chord: "⌘I",
    icon: <FormatItalicOutlined />,
    wrap: ["*", "*", "italic"],
  },
  {
    id: "code",
    title: "Inline code",
    key: "E",
    chord: "⌘⇧E",
    icon: <CodeOutlined />,
    wrap: ["`", "`", "code"],
  },
  {
    id: "link",
    title: "Link",
    // `k` moves the menu cursor, so the mnemonic is U (URL).
    key: "U",
    chord: "⌘⇧K",
    icon: <LinkOutlined />,
    wrap: ["[", "](https://)", "label"],
  },
  {
    id: "list",
    title: "Bullet list",
    key: "8",
    chord: "⌘⇧8",
    icon: <FormatListBulletedOutlined />,
    wrap: ["\n- ", "", "item"],
  },
  {
    id: "codeblock",
    title: "Code block",
    key: "C",
    // C-03: no direct chord — `⌘⇧C` is Chrome's inspect-element (FOCUS.md
    // "Rich text": code block and quote stay in `␣M`).
    chord: "",
    icon: <DataObjectOutlined />,
    wrap: ["\n```rust\n", "\n```\n", "// snippet"],
  },
  {
    id: "quote",
    title: "Blockquote",
    key: "9",
    // `⌘⇧9` is the checklist chord in the product (FOCUS.md "Rich text").
    chord: "",
    icon: <FormatQuoteOutlined />,
    wrap: ["\n> ", "", "quote"],
  },
  {
    id: "heading",
    title: "Heading",
    key: "1",
    chord: "⌘⌥1",
    icon: <TitleOutlined />,
    wrap: ["\n## ", "", "Section"],
  },
] as const;

/**
 * Desktop Prompt workbench (v4). One canvas per conversation: the New Prompt,
 * a queued prompt or a Session draft is edited in the same frameless editor.
 *
 * - Insert & format bar (no keycaps, L63 exception): Slash, Reference,
 *   Attach, quick formatting (folds by width), `Insert & format ␣M` — the
 *   row's one keycap; the menu lists every key of the row.
 * - Delivery row: Draft `⌘S`, Schedule `␣H`, Run next `␣J` · Compact `⌘⇧.`,
 *   Clear `⌘⇧L`, More `␣E` … Stop `⌘.`, Send `⌘↵` + Delivery `⌥↵`. One line;
 *   every visible chip keeps its inline keycap and secondary actions fold
 *   into `⋯ ␣E` by priority when the row runs out of room (L51/L63).
 * - Inline: `/` at a line start and `@` at a word start open the anchored
 *   pickers while typing; picks become chips above the text.
 * - Normal (Esc): `i`/`Enter` insert, `ZZ` save / `ZQ` discard a queued or
 *   draft buffer, `[q`/`]q` walk send order, `k`/`↑` on an empty New Prompt
 *   recalls the last queued prompt. Insert: the hub's `⌘K` (macOS) / `⌥K` arms the leader.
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
  onVimModeChange,
  onActivate,
  onTogglePinned,
  targetMenuOpen,
  onTargetMenuOpenChange,
  companionRequest,
  promptRequest,
  btwOpen = false,
  onFork,
  onToggleBtw,
  onToggleZoom,
  onChangeTarget,
  onChangeDraftText,
  onClearCitation,
  onStopTurn,
  onCompact,
  onClearConversation,
  onReloadSession,
  onOpenPlanSurface,
  onOpenRunConfig,
  delegatedAnswerShortcut = "␣TR",
  onAnswerDelegated,
  onNotify,
}: DesktopPromptPaneProps): React.JSX.Element {
  const tokens = useUiTokens();
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = externalEditorRef ?? internalRef;
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const planRef = useRef<HTMLDivElement | null>(null);
  /** Where focus was when a popover opened, so closing returns there. */
  const popoverReturnRef = useRef<Element | null>(null);
  const pickerRef = useRef<PromptPickerHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { metas, mock, rootId, snapshot } = useDesktopCockpitData();
  const targetMeta = metas[promptTarget];
  const sessionId = targetSessionId(promptTarget, rootId);
  const session = snapshot.sessions.find((s) => s.id === sessionId);
  const provider = isDemoProvider(targetMeta.provider) ? targetMeta.provider : "antigravity";

  const [companionTab, setCompanionTab] = useState<"plan" | "queue" | "drafts" | null>("queue");
  const [activeBuffer, setActiveBuffer] = useState<ActivePromptBuffer>({ kind: "prompt" });
  const [bufferDraft, setBufferDraft] = useState("");
  const [sourceMode, setSourceMode] = useState(false);
  const [chipsByBuffer, setChipsByBuffer] = useState<Record<string, Chips>>({});
  const [popover, setPopover] = useState<Popover | null>(null);
  /** Delivery-row actions currently folded into `⋯ ␣E` (narrowest bar first). */
  const [actionFolded, setActionFolded] = useState<readonly string[]>([]);
  const [rowOverrides, setRowOverrides] = useState<Record<string, QueueRowState>>({});
  const [autoDrainByTarget, setAutoDrainByTarget] = useState<
    Partial<Record<PromptTarget, boolean>>
  >({});
  const [caret, setCaret] = useState(0);
  /** Selection end; `⌫` removes a chip only from a collapsed caret at 0. */
  const [selEnd, setSelEnd] = useState(0);
  const [editorFocused, setEditorFocused] = useState(false);
  /** C-06: Normal-mode keys (`ZZ`, `ZQ`, `X`) act only while the canvas itself has focus. */
  const [canvasFocused, setCanvasFocused] = useState(false);
  const pasteSeq = useRef(1);
  const normalSeq = useRef<string | null>(null);
  const normalSeqTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  // L-22: simulated deliveries / retries / previews never fire after unmount.
  const pendingTimers = useRef(new Set<ReturnType<typeof globalThis.setTimeout>>());
  const later = (fn: () => void, ms: number) => {
    const id = globalThis.setTimeout(() => {
      pendingTimers.current.delete(id);
      fn();
    }, ms);
    pendingTimers.current.add(id);
  };
  useEffect(() => {
    const timers = pendingTimers.current;
    return () => {
      for (const id of timers) globalThis.clearTimeout(id);
      timers.clear();
      if (normalSeqTimer.current !== null) globalThis.clearTimeout(normalSeqTimer.current);
    };
  }, []);
  const autoDrain = autoDrainByTarget[promptTarget] ?? true;
  const setAutoDrain = (next: boolean) =>
    setAutoDrainByTarget((prev) => ({ ...prev, [promptTarget]: next }));
  const toggleAutoDrain = () => {
    setAutoDrain(!autoDrain);
    onNotify(autoDrain ? "Auto-drain paused · queued prompts wait" : "Auto-drain resumed");
  };
  // L-07: `␣TP` (hub leader) pauses / resumes auto-drain from any focus and
  // whichever companion tab is open; the pane owns auto-drain, so it listens.
  const toggleDrainRef = useRef(toggleAutoDrain);
  toggleDrainRef.current = toggleAutoDrain;
  useEffect(() => {
    const on = () => toggleDrainRef.current();
    window.addEventListener(QUEUE_TOGGLE_DRAIN_EVENT, on);
    return () => window.removeEventListener(QUEUE_TOGGLE_DRAIN_EVENT, on);
  }, []);
  const setVimMode = (next: "INSERT" | "NORMAL") => onVimModeChange?.(next);

  const bufferKey =
    activeBuffer.kind === "prompt"
      ? `prompt:${promptTarget}`
      : `${activeBuffer.kind}:${activeBuffer.item.id}`;
  const chips = chipsByBuffer[bufferKey] ?? EMPTY_CHIPS;
  const setChips = (updater: (prev: Chips) => Chips) =>
    setChipsByBuffer((prev) => ({ ...prev, [bufferKey]: updater(prev[bufferKey] ?? EMPTY_CHIPS) }));
  const chipCount = (chips.invocation ? 1 : 0) + chips.references.length + chips.attachments.length;

  /** Chips each pending buffer had when it was opened (`ZQ` restores them). */
  const chipsAtOpen = useRef<Record<string, Chips | undefined>>({});
  const rowState = (id: string): QueueRowState => rowOverrides[id] ?? queueRowSeed(id);
  const patchRow = (id: string, patch: Partial<QueueRowState>) =>
    setRowOverrides((prev) => ({ ...prev, [id]: { ...(prev[id] ?? queueRowSeed(id)), ...patch } }));

  useEffect(() => {
    setActiveBuffer({ kind: "prompt" });
    setPopover(null);
  }, [promptTarget]);

  const editorValue = activeBuffer.kind === "prompt" ? draftText : bufferDraft;
  const setEditorValue = (val: string) => {
    if (activeBuffer.kind === "prompt") onChangeDraftText(val);
    else setBufferDraft(val);
  };

  const focusEditor = (atEnd = false) =>
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      if (atEnd) el.setSelectionRange(el.value.length, el.value.length);
    });
  const toNormal = () => {
    setVimMode("NORMAL");
    canvasRef.current?.focus();
  };

  // -------------------------------------------------------------------------
  // Buffers: queued / draft editing, recall, send order
  // -------------------------------------------------------------------------

  const openPendingBuffer = (item: PendingPromptItem, mode: "insert" | "normal" = "insert") => {
    // L-03: discarding edits restores the chips the buffer opened with.
    chipsAtOpen.current[`${item.kind}:${item.id}`] = chipsByBuffer[`${item.kind}:${item.id}`];
    setActiveBuffer({ kind: item.kind, item });
    setBufferDraft(item.text);
    const seeded = rowState(item.id);
    if (item.kind === "queued" && (seeded.skill || seeded.attachments || seeded.references)) {
      setChipsByBuffer((prev) => ({
        ...prev,
        [`queued:${item.id}`]: prev[`queued:${item.id}`] ?? {
          invocation: seeded.skill
            ? {
                name: seeded.skill.name,
                description: "Locked when queued",
                group: "skill",
                revision: seeded.skill.revision,
                lastUsedAt: 0,
              }
            : null,
          references: [...(seeded.references ?? [])],
          attachments: [...(seeded.attachments ?? [])],
        },
      }));
    }
    setCompanionTab(item.kind === "queued" ? "queue" : "drafts");
    if (mode === "insert") {
      setVimMode("INSERT");
      focusEditor(true);
    } else toNormal();
  };

  const saveBuffer = (closeAfter = true): void => {
    if (activeBuffer.kind === "queued") {
      setQueueItems((prev) =>
        prev.map((q) => (q.id === activeBuffer.item.id ? { ...q, text: bufferDraft } : q)),
      );
      // L-03: the queued row keeps its skill revision, references and attachments.
      patchRow(activeBuffer.item.id, chipRowMeta(chips));
      onNotify("Saved queued prompt · auto-drain hold released");
    } else if (activeBuffer.kind === "draft") {
      setDraftItems((prev) =>
        prev.map((d) =>
          d.id === activeBuffer.item.id ? { ...d, text: bufferDraft, meta: "Saved just now" } : d,
        ),
      );
      onNotify("Saved Session draft");
    }
    chipsAtOpen.current[bufferKey] = chips;
    if (closeAfter) setActiveBuffer({ kind: "prompt" });
  };

  /** L65: discarding edits confirms first (`ZQ` again confirms). */
  const discardBuffer = () => {
    if (activeBuffer.kind === "prompt") return;
    // Nothing to throw away: leave the buffer without a confirm.
    if (bufferDraft === activeBuffer.item.text) {
      setActiveBuffer({ kind: "prompt" });
      onNotify("No unsaved edits · back to the New Prompt");
      return;
    }
    setPopover({ kind: "discard" });
  };
  const discardBufferNow = () => {
    if (activeBuffer.kind === "prompt") return;
    // L-03: back to the chips the buffer opened with, never an empty set.
    const restored = chipsAtOpen.current[bufferKey];
    setChipsByBuffer((prev) => {
      const next = { ...prev };
      if (restored) next[bufferKey] = restored;
      else delete next[bufferKey];
      return next;
    });
    setActiveBuffer({ kind: "prompt" });
    onNotify(
      `Discarded edits to the ${activeBuffer.kind === "queued" ? "queued prompt" : "draft"}`,
    );
  };

  /** `[q` / `]q`: editable Queue rows in order, New Prompt at the tail. */
  const walkSendOrder = (delta: -1 | 1) => {
    const editable = queueItems.filter((q) => {
      const s = rowState(q.id).status;
      return s === "queued" || s === "held";
    });
    const slots: (PendingPromptItem | null)[] = [...editable, null];
    let idx = slots.length - 1;
    if (activeBuffer.kind === "queued") {
      const found = editable.findIndex((q) => q.id === activeBuffer.item.id);
      if (found >= 0) idx = found;
    }
    const next = idx + delta;
    if (next < 0 || next >= slots.length) {
      onNotify(delta < 0 ? "Already at the head of the queue" : "Already at New Prompt");
      return;
    }
    if (activeBuffer.kind !== "prompt") saveBuffer(false);
    const slot = slots[next];
    if (slot) openPendingBuffer(slot, "normal");
    else {
      setActiveBuffer({ kind: "prompt" });
      toNormal();
    }
  };

  const recallLast = () => {
    const last = [...queueItems].reverse().find((q) => rowState(q.id).status === "queued");
    if (!last) return false;
    openPendingBuffer(last, "insert");
    onNotify("Recalled the last queued prompt · auto-drain held while editing");
    return true;
  };

  // -------------------------------------------------------------------------
  // Sending & delivery
  // -------------------------------------------------------------------------

  const composeText = (body: string, c: Chips): string =>
    [c.invocation ? `/${c.invocation.name}` : "", body.trim(), ...c.references.map((p) => `@${p}`)]
      .filter(Boolean)
      .join(" ")
      .trim();

  const newPendingItem = (
    kind: "queued" | "draft",
    text: string,
    meta: string,
  ): PendingPromptItem => ({
    id: mock.nextPreviewId(kind === "queued" ? "queued" : "draft"),
    kind,
    text,
    meta,
  });

  const clearNewPrompt = () => {
    onChangeDraftText("");
    onClearCitation();
    setChipsByBuffer((prev) => ({ ...prev, [`prompt:${promptTarget}`]: EMPTY_CHIPS }));
  };

  /**
   * L73/L81: Send (`⌘↵`) starts a turn when idle and queues for the next turn
   * while one runs (through `enqueueNewPrompt`, so skill revision, references
   * and attachments stay on the queued row). Steer (`⌘⇧↵`) always joins the
   * running turn; with nothing running it simply sends.
   */
  const sendNewPrompt = (steer = false) => {
    if (isRunning && !steer) {
      if (enqueueNewPrompt("last")) onNotify(`Queued → ${targetMeta.shortLabel} · next turn`);
      return;
    }
    const body = [stagedCitation, draftText.trim()].filter(Boolean).join("\n\n");
    const text = composeText(body, chips);
    if (!text && chips.attachments.length === 0) return;
    mock.submitPreviewPrompt(sessionId, text || chips.attachments.map((a) => a.name).join(", "), false);
    const attached = chips.attachments.length;
    clearNewPrompt();
    onNotify(
      `${steer && isRunning ? "Steered" : "Sent"} → ${targetMeta.shortLabel}${attached ? ` with ${String(attached)} attachment(s)` : ""}`,
    );
  };

  const enqueueNewPrompt = (position: "first" | "last") => {
    const text =
      composeText([stagedCitation, draftText].filter(Boolean).join("\n\n"), chips) ||
      chips.attachments.map((a) => a.name).join(", ");
    if (!text) {
      onNotify("Nothing to queue — the prompt is empty");
      return;
    }
    const item = newPendingItem("queued", text, position === "first" ? "Queue first" : "Next turn");
    if (hasChipMeta(chips)) patchRow(item.id, { status: "queued", ...chipRowMeta(chips) });
    setQueueItems((prev) => (position === "first" ? [item, ...prev] : [...prev, item]));
    clearNewPrompt();
    setCompanionTab("queue");
    return item;
  };

  const moveQueued = (item: PendingPromptItem, to: "first" | "last" | -1 | 1) => {
    setQueueItems((prev) => {
      const idx = prev.findIndex((q) => q.id === item.id);
      if (idx < 0) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      if (!moved) return prev;
      const dest =
        to === "first"
          ? 0
          : to === "last"
            ? copy.length
            : Math.max(0, Math.min(copy.length, idx + to));
      copy.splice(dest, 0, moved);
      return copy;
    });
  };

  /** Simulated delivery of a queued row: sending glyph, then it leaves the queue. */
  const sendQueuedNow = (item: PendingPromptItem, steer: boolean) => {
    patchRow(item.id, { status: "sending" });
    later(() => {
      mock.submitPreviewPrompt(sessionId, item.text, false);
      setQueueItems((prev) => prev.filter((q) => q.id !== item.id));
      onNotify(`${steer ? "Steered into the running turn" : "Sent"} → ${targetMeta.shortLabel}`);
    }, 900);
    if (activeBuffer.kind === "queued" && activeBuffer.item.id === item.id)
      setActiveBuffer({ kind: "prompt" });
  };

  const deliver = (choice: DeliveryChoiceId, item?: PendingPromptItem) => {
    setPopover(null);
    if (!item) {
      if (choice === "steer") {
        sendNewPrompt(true);
      } else if (choice === "queue-first" || choice === "wrap-up") {
        if (enqueueNewPrompt("first"))
          onNotify(
            choice === "wrap-up"
              ? "Asked agent to wrap up — runs next"
              : "Queued first · runs when the current turn ends",
          );
      } else if (choice === "queue-last") {
        if (enqueueNewPrompt("last")) onNotify("Queued · next turn");
      } else if (choice === "send-pause") {
        // Pausing auto-drain holds every queued prompt: confirm first.
        setPopover({ kind: "send-pause" });
        return;
      }
      focusEditor();
      return;
    }
    if (activeBuffer.kind === "queued" && activeBuffer.item.id === item.id) saveBuffer(true);
    if (choice === "steer") sendQueuedNow(item, isRunning);
    else if (choice === "queue-first" || choice === "wrap-up") {
      moveQueued(item, "first");
      patchRow(item.id, { status: "queued" });
      onNotify(
        choice === "wrap-up"
          ? "Asked agent to wrap up — this runs next"
          : "Moved to the head of the queue",
      );
    } else if (choice === "queue-last") {
      moveQueued(item, "last");
      onNotify("Moved to the end of the queue");
    } else if (choice === "send-pause") {
      setPopover({ kind: "send-pause", item });
    }
  };

  /** Runs a confirmed Send & pause: enqueue (or move first) and pause auto-drain. */
  const sendAndPause = (item?: PendingPromptItem) => {
    if (item) {
      moveQueued(item, "first");
      patchRow(item.id, { status: "queued" });
      setAutoDrain(false);
      onNotify("Moved first and paused auto-drain · the current turn continues");
      return;
    }
    if (enqueueNewPrompt("last")) {
      setAutoDrain(false);
      onNotify("Queued and paused auto-drain · the current turn continues");
    }
  };

  const saveNewPromptAsDraft = () => {
    const text = composeText(draftText, chips);
    if (!text) return;
    setDraftItems((prev) => [newPendingItem("draft", text, "Saved just now"), ...prev]);
    clearNewPrompt();
    setCompanionTab("drafts");
    onNotify(`Saved prompt to ${targetMeta.shortLabel} Drafts`);
  };

  const scheduleCurrent = (fireAtMs: number, delivery: Delivery, item?: PendingPromptItem) => {
    setPopover(null);
    const at = utcClock(fireAtMs);
    const base = item ?? (activeBuffer.kind === "draft" ? activeBuffer.item : undefined);
    if (base) {
      const text =
        activeBuffer.kind === "draft" && activeBuffer.item.id === base.id ? bufferDraft : base.text;
      setDraftItems((prev) =>
        prev.map((d) =>
          d.id === base.id
            ? {
                ...d,
                text,
                wire: {
                  id: d.id,
                  text,
                  content: [{ type: "text", text }],
                  schedule: { fire_at_ms: fireAtMs, delivery },
                },
              }
            : d,
        ),
      );
      if (activeBuffer.kind === "draft") setActiveBuffer({ kind: "prompt" });
      onNotify(`Draft fires ${at} → ${delivery === "front" ? "queue first" : "queue last"}`);
      return;
    }
    const text =
      composeText(activeBuffer.kind === "prompt" ? draftText : bufferDraft, chips) ||
      `Scheduled check for ${targetMeta.shortLabel}`;
    const id = mock.nextPreviewId("scheduled");
    setDraftItems((prev) => [
      {
        id,
        kind: "draft",
        text,
        meta: `Scheduled · ${at}`,
        wire: {
          id,
          text,
          content: [{ type: "text", text }],
          schedule: { fire_at_ms: fireAtMs, delivery },
        },
      },
      ...prev,
    ]);
    if (activeBuffer.kind === "prompt") clearNewPrompt();
    setCompanionTab("drafts");
    onNotify(
      `Scheduled for ${at} · fires into the queue (${delivery === "front" ? "first" : "last"})`,
    );
  };

  /** `␣J` Run next: the open buffer (or the New Prompt) goes to the head of the queue. */
  const runNext = () => {
    if (activeBuffer.kind === "queued") {
      const item = activeBuffer.item;
      saveBuffer(true);
      moveQueued(item, "first");
      onNotify("Runs next · moved to the head of the queue");
    } else if (activeBuffer.kind === "draft") {
      const draft = activeBuffer.item;
      setDraftItems((prev) => prev.filter((d) => d.id !== draft.id));
      setQueueItems((prev) => [
        { ...draft, kind: "queued", text: bufferDraft, meta: "Queue first" },
        ...prev,
      ]);
      setActiveBuffer({ kind: "prompt" });
      setCompanionTab("queue");
      onNotify("Draft runs next · queued first");
    } else if (enqueueNewPrompt("first")) {
      onNotify(isRunning ? "Runs next · after the running turn" : "Runs next");
    }
  };

  // -------------------------------------------------------------------------
  // Chips & pickers
  // -------------------------------------------------------------------------

  const openPicker = (mode: PromptPickerMode) => {
    setPopover({ kind: "picker", mode });
  };

  const inlineQuery =
    popover?.kind === "picker" && popover.inlineFrom !== undefined
      ? editorValue.slice(popover.inlineFrom + 1, caret)
      : undefined;

  const removeInlineToken = (): void => {
    if (popover?.kind !== "picker" || popover.inlineFrom === undefined) return;
    const from = popover.inlineFrom;
    setEditorValue(`${editorValue.slice(0, from)}${editorValue.slice(caret)}`);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      el?.focus();
      el?.setSelectionRange(from, from);
      setCaret(from);
    });
  };

  const onPickerPick = (
    result: Parameters<React.ComponentProps<typeof PromptPicker>["onPick"]>[0],
  ) => {
    const wasInline = popover?.kind === "picker" && popover.inlineFrom !== undefined;
    removeInlineToken();
    setPopover(null);
    if (result.kind === "slash") {
      if (result.entry.group === "cowboy") {
        // Cowboy commands act on the client instead of becoming text.
        if (result.entry.name === "clear") setPopover({ kind: "clear" });
        else if (result.entry.name === "schedule") setPopover({ kind: "schedule" });
        else if (result.entry.name === "btw") onToggleBtw?.();
        else if (result.entry.name === "fork")
          (onFork ?? (() => onNotify(`Forked ${targetMeta.shortLabel}`)))();
        return;
      }
      setChips((prev) => ({ ...prev, invocation: result.entry }));
    } else if (result.kind === "reference") {
      setChips((prev) =>
        prev.references.includes(result.path)
          ? prev
          : { ...prev, references: [...prev.references, result.path] },
      );
    } else if (result.kind === "attach") {
      setChips((prev) =>
        prev.attachments.some((a) => a.id === result.attachment.id)
          ? prev
          : { ...prev, attachments: [...prev.attachments, result.attachment] },
      );
    } else {
      fileInputRef.current?.click();
    }
    if (!wasInline) focusEditor();
  };

  const addFiles = (files: readonly File[]) => {
    for (const file of files) {
      const seq = pasteSeq.current++;
      const isImage = file.type.startsWith("image/");
      const base = isImage
        ? {
            ...pastedImageAttachment(seq),
            name: file.name || `pasted-image-${String(seq)}.png`,
            pending: true,
          }
        : {
            id: `att-file-${String(seq)}`,
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            isImage: false,
            block: { type: "resource_link", uri: `file:///${file.name}`, name: file.name },
          };
      setChips((prev) => ({ ...prev, attachments: [...prev.attachments, base] }));
      if (isImage) {
        const reader = new FileReader();
        reader.onload = () => {
          const url = typeof reader.result === "string" ? reader.result : undefined;
          later(() => {
            setChips((prev) => ({
              ...prev,
              attachments: prev.attachments.map((a) =>
                a.id === base.id
                  ? { ...a, pending: false, ...(url ? { previewUrl: url } : {}) }
                  : a,
              ),
            }));
          }, 450);
        };
        reader.readAsDataURL(file);
      }
    }
  };

  const removeLastChip = (): boolean => {
    if (chips.attachments.length) {
      setChips((prev) => ({ ...prev, attachments: prev.attachments.slice(0, -1) }));
      return true;
    }
    if (chips.references.length) {
      setChips((prev) => ({ ...prev, references: prev.references.slice(0, -1) }));
      return true;
    }
    if (chips.invocation) {
      setChips((prev) => ({ ...prev, invocation: null }));
      return true;
    }
    return false;
  };

  const applyFormat = (prefix: string, suffix = "", fallback = "text") => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? editorValue.length;
    const end = el?.selectionEnd ?? editorValue.length;
    const selected = editorValue.slice(start, end) || fallback;
    setEditorValue(
      `${editorValue.slice(0, start)}${prefix}${selected}${suffix}${editorValue.slice(end)}`,
    );
    requestAnimationFrame(() => {
      el?.focus();
      const cursor = start + prefix.length + selected.length;
      el?.setSelectionRange(cursor, cursor);
    });
  };

  // -------------------------------------------------------------------------
  // Leader requests from the cockpit, companion requests
  // -------------------------------------------------------------------------

  const runPromptAction = (action: PromptRequestAction) => {
    if (action === "slash") openPicker("slash");
    else if (action === "reference") openPicker("reference");
    else if (action === "attach") openPicker("attach");
    else if (action === "schedule") setPopover({ kind: "schedule" });
    else if (action === "run-next") runNext();
    else if (action === "format") setPopover({ kind: "format" });
    else if (action === "more") setPopover({ kind: "more" });
    else if (action === "compact") setPopover({ kind: "compact" });
    else if (action === "clear") setPopover({ kind: "clear" });
    else if (action === "stop") requestStop();
  };

  useEffect(() => {
    if (!promptRequest) return;
    onActivate();
    runPromptAction(promptRequest.action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptRequest?.seq]);

  const companionTabRef = useRef(companionTab);
  companionTabRef.current = companionTab;
  /**
   * `␣L` / `␣Q` / `␣D` toggle like a click on the chip: the open tab closes
   * (focus returns to the canvas); otherwise it opens and takes focus. `␣D`
   * with no drafts starts a new one.
   */
  const toggleCompanion = (tab: "plan" | "queue" | "drafts") => {
    if (companionTabRef.current === tab) {
      setCompanionTab(null);
      focusEditor();
      return;
    }
    if (tab === "drafts" && draftItems.length === 0) {
      const item = newPendingItem("draft", "", "New draft");
      setDraftItems((prev) => [item, ...prev]);
      openPendingBuffer(item, "insert");
      onNotify("No drafts yet · started a new one");
      return;
    }
    pendingCompanionFocus.current = tab;
    setCompanionTab(tab);
  };
  // Focus the companion list once it has actually rendered (not on a guessed frame).
  const pendingCompanionFocus = useRef<"plan" | "queue" | "drafts" | null>(null);
  useEffect(() => {
    if (!companionTab || pendingCompanionFocus.current !== companionTab) return;
    pendingCompanionFocus.current = null;
    (companionTab === "plan" ? planRef.current : listRef.current)?.focus();
  }, [companionTab]);
  useEffect(() => {
    if (!companionRequest) return;
    toggleCompanion(companionRequest.tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companionRequest]);

  /** L56: a runtime reload re-sends the conversation; confirm while the cache is warm. */
  const reload = () =>
    onReloadSession ? onReloadSession() : onNotify(`Reloaded runtime for ${targetMeta.shortLabel}`);
  /** L65: a reload always confirms (warm cache → the L56 cache confirm). */
  const requestReload = () => setPopover({ kind: "reload" });
  /** L65: stopping a turn always confirms; `⌘.` again confirms. */
  const requestStop = () => {
    if (!isRunning) {
      onNotify(`${targetMeta.shortLabel} is idle · nothing to stop`);
      return;
    }
    setPopover({ kind: "stop" });
  };

  // Capture the opener before the popover's own effects take focus.
  const popoverOpen = popover !== null;
  useLayoutEffect(() => {
    if (popoverOpen) popoverReturnRef.current = document.activeElement;
  }, [popoverOpen]);

  const closePopover = () => {
    setPopover(null);
    const opener = popoverReturnRef.current;
    popoverReturnRef.current = null;
    // Opened from the Queue / Drafts / Plan list: focus goes back there.
    if (
      opener instanceof HTMLElement &&
      ((listRef.current?.contains(opener) ?? false) || (planRef.current?.contains(opener) ?? false))
    ) {
      requestAnimationFrame(() => opener.focus());
      return;
    }
    if (activeBuffer.kind !== "prompt" || editorFocused || popover?.kind === "picker")
      focusEditor();
    else canvasRef.current?.focus();
  };


  /**
   * L73/L81 Send (`⌘↵`, paper plane) for whatever the canvas holds: the New
   * Prompt or a draft sends (queues while a turn runs); a queued prompt saves
   * its edits and stays queued while a turn runs, or sends now when idle.
   */
  const sendCurrent = () => {
    if (activeBuffer.kind === "prompt") sendNewPrompt();
    else if (activeBuffer.kind === "draft") sendDraft(activeBuffer.item, bufferDraft);
    else {
      const item = activeBuffer.item;
      saveBuffer(true);
      if (isRunning) onNotify("Saved · stays queued for the next turn");
      else sendQueuedNow({ ...item, text: bufferDraft }, false);
    }
  };
  /** L73/L81 Steer (`⌘⇧↵`): join the running turn now; idle → nothing to steer. */
  const steerCurrent = () => {
    if (!isRunning) {
      onNotify(`${targetMeta.shortLabel} is idle · nothing to steer — ⌘↵ sends`);
      return;
    }
    if (activeBuffer.kind === "prompt") sendNewPrompt(true);
    else if (activeBuffer.kind === "queued") {
      const item = activeBuffer.item;
      saveBuffer(true);
      sendQueuedNow({ ...item, text: bufferDraft }, true);
    } else steerDraft(activeBuffer.item, bufferDraft);
  };

  /**
   * K-04: the Prompt's own chords work the same in Insert (textarea) and
   * Normal (canvas): `⌘↵` Send, `⌘⇧↵` Steer, `⌘S` save, `⌥↵` delivery,
   * `⌘.` / `⌘⇧.` / `⌘⇧L` confirms and the
   * format chords. Returns true when the key was handled (and consumed).
   */
  const handlePromptChord = (e: React.KeyboardEvent<HTMLElement>): boolean => {
    if (e.repeat && e.key === "Enter") {
      // Holding ⌘↵ must not send twice.
      if (e.metaKey || e.ctrlKey || e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        return true;
      }
      return false;
    }
    const mod = e.metaKey || e.ctrlKey;
    const lk = e.key.toLowerCase();
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    // R3-14: the workspace prefix (`⌘K` on macOS, `⌥K` elsewhere) belongs to
    // the hub on every platform — it reaches Insert there and its leader runs
    // the Prompt actions (␣/ ␣F ␣H ␣J ␣M ␣E). The Prompt keeps no second,
    // non-Mac-only `⌥K` leader with its own key set.
    if (e.altKey && !mod && e.key === "Enter") {
      stop();
      setPopover({
        kind: "delivery",
        item: activeBuffer.kind === "queued" ? activeBuffer.item : undefined,
      });
      return true;
    }
    const fmt = FORMATS.find((f) => {
      if (!f.chord) return false;
      const wantsShift = f.chord.includes("⇧");
      const wantsAlt = f.chord.includes("⌥");
      const key = f.chord.slice(-1).toLowerCase();
      // macOS `⌥` rewrites `e.key` (`⌘⌥1` → `¡`): match the physical key too.
      const code = /^[0-9]$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
      return (
        mod &&
        e.shiftKey === wantsShift &&
        e.altKey === wantsAlt &&
        (lk === key || e.key === key || e.code === code)
      );
    });
    if (fmt) {
      stop();
      applyFormat(fmt.wrap[0], fmt.wrap[1], fmt.wrap[2]);
      return true;
    }
    if (mod && !e.shiftKey && e.key === ".") {
      stop();
      requestStop();
      return true;
    }
    if (mod && e.shiftKey && (e.key === "." || e.key === ">")) {
      stop();
      setPopover({ kind: "compact" });
      return true;
    }
    if (mod && e.shiftKey && lk === "l") {
      stop();
      setPopover({ kind: "clear" });
      return true;
    }
    if (mod && e.shiftKey && !e.altKey && e.key === "Enter") {
      stop();
      steerCurrent();
      return true;
    }
    if (mod && !e.altKey && e.key === "Enter") {
      stop();
      sendCurrent();
      return true;
    }
    if (mod && lk === "s") {
      stop();
      if (activeBuffer.kind !== "prompt") saveBuffer(true);
      else saveNewPromptAsDraft();
      return true;
    }
    return false;
  };

  // -------------------------------------------------------------------------
  // Derived
  // -------------------------------------------------------------------------

  const doneCount = planSteps.filter((s) => s.done).length;
  const scheduledDrafts = draftItems.filter((d) => d.wire?.schedule);
  const editingQueuedId = activeBuffer.kind === "queued" ? activeBuffer.item.id : null;
  const contextSize = session?.context_size ?? 1_048_576;
  const contextTokens = Math.round((contextSize * contextPct) / 100);
  const compactCommand = useMemo(() => {
    if (provider === "antigravity") return "/summarize";
    return "/compact";
  }, [provider]);
  const delegated = promptTarget === "conv" ? DELEGATED_INPUTS : [];
  const caretAtStart = caret === 0 && selEnd === 0;

  const deliveryItems: PromptMenuItem<DeliveryChoiceId>[] = DELIVERY_CHOICES.map((c) => ({
    id: c.id,
    key: c.key,
    title: c.id === "steer" && !isRunning ? "Send now" : c.title,
    detail: c.id === "steer" && !isRunning ? "No turn running — starts one" : c.detail,
    icon:
      c.id === "steer" ? (
        <CallMergeRounded />
      ) : c.id === "queue-first" ? (
        <SkipNextRounded />
      ) : c.id === "queue-last" ? (
        <PlaylistPlayRounded />
      ) : c.id === "send-pause" ? (
        <PauseRounded />
      ) : (
        <WrapTextRounded />
      ),
    disabled: c.id === "wrap-up" && !isRunning,
    disabledReason: "Only while a turn runs",
  }));

  // -------------------------------------------------------------------------
  // Prompt bars (L63: space first, fold only when short)
  // -------------------------------------------------------------------------

  /**
   * Formatting bar — the original quiet toolbar (L63 exception): plain ghost
   * icon buttons, no chip frames and no keycaps; every shortcut lives in the
   * tooltip and the `␣M` menu. Formats fold from the end when the bar is short
   * (Heading → Quote → Code block → List → Link → Inline code → Italic →
   * Bold); Slash, Reference, Attach and the `␣M` trigger never fold.
   */
  const insertBarItems: FoldBarItem[] = [
    ...FORMATS.map((f, idx) => ({
      id: `format-${f.id}`,
      foldRank: FORMATS.length - idx,
      node: (
        <FormatTool
          label={f.title}
          chord={f.chord}
          icon={f.icon}
          dataId={f.id}
          onClick={() => applyFormat(f.wrap[0], f.wrap[1], f.wrap[2])}
        />
      ),
    })),
    {
      id: "insert-divider",
      node: (
        <Box
          aria-hidden
          sx={{ width: "1px", height: uiSize(13), mx: uiSize(3), bgcolor: tokens.border.subtle }}
        />
      ),
    },
    {
      id: "slash",
      node: (
        <FormatTool
          label="Slash commands & skills"
          chord="␣/"
          icon={
            <Box
              component="span"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                fontWeight: UI_WEIGHT.heading,
                fontSize: UI_TYPE.base,
                lineHeight: 1,
              }}
            >
              /
            </Box>
          }
          active={popover?.kind === "picker" && popover.mode === "slash"}
          dataId="slash"
          onClick={() => openPicker("slash")}
        />
      ),
    },
    {
      id: "reference",
      node: (
        <FormatTool
          label="Reference a worktree file"
          chord="␣F"
          icon={<AlternateEmailOutlined />}
          active={popover?.kind === "picker" && popover.mode === "reference"}
          dataId="reference"
          onClick={() => openPicker("reference")}
        />
      ),
    },
    {
      id: "attach",
      node: (
        <FormatTool
          label="Attach / upload a file or image (paste ⌘V)"
          chord="␣F ⇥"
          icon={<AttachFileOutlined />}
          active={popover?.kind === "picker" && popover.mode === "attach"}
          dataId="attach"
          onClick={() => openPicker("attach")}
        />
      ),
    },
    {
      id: "format-menu",
      group: 1,
      push: true,
      node: (
        <ButtonBase
          data-ui-format-btn="menu"
          aria-label={`Insert & format menu (␣M) · ${sourceMode ? "Raw Markdown" : "Rich text"}`}
          aria-haspopup="menu"
          aria-expanded={popover?.kind === "format"}
          title={`Insert & format · ␣M — ${sourceMode ? "Raw Markdown (S switches to Rich)" : "Rich text (S switches to Raw)"}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPopover({ kind: "format" })}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(22),
            px: uiSize(6),
            flexShrink: 0,
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor:
              sourceMode || popover?.kind === "format" ? tokens.accent.softBg : "transparent",
            border: `1px solid ${sourceMode || popover?.kind === "format" ? tokens.accent.softBorder : "transparent"}`,
            color:
              sourceMode || popover?.kind === "format" ? tokens.accent.fg : tokens.text.secondary,
            "& svg": { fontSize: uiSize(13) },
            "&:hover": {
              bgcolor: sourceMode ? tokens.accent.softBg : tokens.surface.hover,
              color: sourceMode ? tokens.accent.fg : tokens.text.primary,
            },
          }}
        >
          {/* D-08: keyed chrome is glyph + keycap; Rich / Raw reads from the glyph. */}
          {sourceMode ? <CodeOutlined /> : <NotesOutlined />}
          {/* L68: the dropdown caret sits before its keycap. */}
          <DropdownCaret open={popover?.kind === "format"} />
          <Keycap keys="␣M" size="xs" />
        </ButtonBase>
      ),
    },
  ];

  /** Secondary delivery-row actions, as listed in `⋯ ␣E` once folded. */
  const foldableActions: Record<string, PromptMenuItem & { run: () => void }> = {
    steer: {
      id: "steer",
      key: "T",
      title: "Steer",
      chord: "⌘⇧↵",
      icon: <CallMergeRounded />,
      detail: "Join the running turn now",
      disabled: !isRunning,
      disabledReason: "Only while a turn runs",
      run: steerCurrent,
    },
    draft:
      activeBuffer.kind === "prompt"
        ? {
            id: "draft",
            key: "S",
            title: "Save as Session draft",
            chord: "⌘S",
            icon: <EditNoteOutlined />,
            disabled: !draftText.trim() && chipCount === 0,
            disabledReason: "Nothing to save yet",
            run: saveNewPromptAsDraft,
          }
        : {
            id: "draft",
            key: "S",
            title: "Save and return to New Prompt",
            chord: "⌘S",
            detail: "or ZZ in Normal mode",
            icon: <SaveOutlined />,
            run: () => saveBuffer(true),
          },
    schedule: {
      id: "schedule",
      key: "H",
      title: "Schedule",
      chord: "␣H",
      detail: "Fires into the queue later",
      icon: <ScheduleOutlined />,
      run: () => setPopover({ kind: "schedule" }),
    },
    "run-next": {
      id: "run-next",
      key: "R",
      title: "Run next",
      chord: "␣J",
      detail: "Put this at the head of the queue",
      icon: <SkipNextRounded />,
      run: runNext,
    },
    compact: {
      id: "compact",
      key: "C",
      title: "Compact conversation",
      chord: "⌘⇧.",
      detail: `${String(contextPct)}% context used`,
      icon: <Progress variant="ring" value={contextPct} size={14} />,
      run: () => setPopover({ kind: "compact" }),
    },
    clear: {
      id: "clear",
      key: "L",
      title: "Clear conversation",
      chord: "⌘⇧L",
      icon: <CleaningServicesOutlined />,
      run: () => setPopover({ kind: "clear" }),
    },
    fork: {
      id: "fork",
      key: "F",
      title: `Fork ${targetMeta.shortLabel}`,
      chord: "␣TF",
      detail: "Side session with the same history",
      icon: <CallSplitOutlined />,
      run: () => (onFork ?? (() => onNotify(`Forked ${targetMeta.shortLabel} → Fork #2`)))(),
    },
    btw: {
      id: "btw",
      key: "?",
      title: btwOpen ? "Close side question" : "Side question",
      chord: "␣?",
      detail: "Ask about this session; never enters the transcript",
      icon: <QuickreplyOutlined />,
      run: () => onToggleBtw?.(),
    },
  };

  const sendLabel =
    activeBuffer.kind === "queued"
      ? isRunning
        ? "Save — stays queued for the next turn"
        : `Send this queued prompt to ${targetMeta.shortLabel} now`
      : isRunning
        ? `Send — queues for ${targetMeta.shortLabel}'s next turn`
        : activeBuffer.kind === "draft"
          ? `Send this draft to ${targetMeta.shortLabel}`
          : `Send to ${targetMeta.shortLabel}`;
  // Send is always the paper plane on ⌘↵ (owner); Steer is its own quiet button.
  const sendIcon = <SendRounded sx={{ fontSize: uiSize(13.5) }} />;
  const sendText = "Send";
  const steerChip = (
    <PromptChip
      label={`Steer — join the running turn on ${targetMeta.shortLabel} now`}
      icon={<CallMergeRounded sx={{ fontSize: uiSize(13.5) }} />}
      shortcut="⌘⇧↵"
      tone="neutral"
      keyState={focused ? undefined : "inactive"}
      onClick={steerCurrent}
      dataId="steer"
    />
  );
  const sendSplit = (withText: boolean) => (
    <Box sx={{ display: "inline-flex" }}>
      <PromptChip
        label={sendLabel}
        icon={sendIcon}
        text={withText ? sendText : undefined}
        shortcut="⌘↵"
        tone="primary"
        join="left"
        onClick={sendCurrent}
        dataId="send"
      />
      <PromptChip
        label="Choose delivery: steer, queue first / last, send & pause"
        // D-06: the split's menu side is the shared caret, not a hand-rolled arrow.
        icon={<DropdownCaret open={popover?.kind === "delivery"} />}
        shortcut="⌥↵"
        tone="primary"
        join="right"
        active={popover?.kind === "delivery"}
        onClick={() =>
          setPopover({
            kind: "delivery",
            item: activeBuffer.kind === "queued" ? activeBuffer.item : undefined,
          })
        }
        dataId="delivery"
      />
    </Box>
  );
  const compactChip = (withReading: boolean) => (
    <PromptChip
      label={`Compact conversation — ${String(contextPct)}% context used`}
      icon={<Progress variant="ring" value={contextPct} size={14} />}
      reading={withReading ? `${String(contextPct)}%` : undefined}
      shortcut="⌘⇧."
      tone={contextPct >= 80 ? "warning" : "neutral"}
      active={popover?.kind === "compact"}
      keyState={focused ? undefined : "inactive"}
      onClick={() => setPopover({ kind: "compact" })}
      dataId="compact"
    />
  );

  /**
   * Delivery row, one line. Steps in order (first applies first): shed the
   * Send/Steer word → fold Clear → Run next → Schedule → Draft → shed the
   * context reading (ring only) → fold Compact. Never folded: More `␣E` (it
   * holds the folded actions), Stop `⌘.`, Send `⌘↵` + Delivery `⌥↵`.
   */
  const actionBarItems: FoldBarItem[] = [
    // Steer only exists while a turn runs; rarely used, so it folds first.
    ...(isRunning ? [{ id: "steer", foldRank: 1, node: steerChip }] : []),
    {
      id: "draft",
      foldRank: 5,
      node:
        activeBuffer.kind === "prompt" ? (
          <PromptChip
            label="Save as Session draft"
            icon={<EditNoteOutlined sx={{ fontSize: uiSize(13.5) }} />}
            shortcut="⌘S"
            disabled={!draftText.trim() && chipCount === 0}
            onClick={saveNewPromptAsDraft}
            dataId="draft"
          />
        ) : (
          <PromptChip
            label="Save and return to New Prompt (ZZ)"
            icon={<SaveOutlined sx={{ fontSize: uiSize(13.5) }} />}
            shortcut="⌘S"
            onClick={() => saveBuffer(true)}
            dataId="save-buffer"
          />
        ),
    },
    {
      id: "schedule",
      foldRank: 4,
      node: (
        <PromptChip
          label="Schedule — fires into the queue later"
          icon={<ScheduleOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣H"
          active={popover?.kind === "schedule"}
          onClick={() => setPopover({ kind: "schedule" })}
          dataId="schedule"
        />
      ),
    },
    {
      id: "run-next",
      foldRank: 3,
      node: (
        <PromptChip
          label="Run next — put this at the head of the queue"
          icon={<SkipNextRounded sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣J"
          onClick={runNext}
          dataId="run-next"
        />
      ),
    },
    {
      id: "compact",
      group: 1,
      foldRank: 7,
      shedRank: 6,
      node: compactChip(true),
      compact: compactChip(false),
    },
    {
      id: "clear",
      group: 1,
      foldRank: 2,
      node: (
        <PromptChip
          label="Clear conversation"
          icon={<CleaningServicesOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="⌘⇧L"
          active={popover?.kind === "clear"}
          keyState={focused ? undefined : "inactive"}
          onClick={() => setPopover({ kind: "clear" })}
          dataId="clear"
        />
      ),
    },
    // D-08: Fork and the side question sit in the bar when it is roomy and
    // fold into `⋯ ␣E` first when it is not.
    {
      id: "fork",
      group: 1,
      foldRank: 0,
      node: (
        <PromptChip
          label={`Fork ${targetMeta.shortLabel} — side session with the same history`}
          icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣TF"
          onClick={() => foldableActions.fork?.run()}
          dataId="fork"
        />
      ),
    },
    {
      id: "btw",
      group: 1,
      foldRank: 0.5,
      node: (
        <PromptChip
          label={btwOpen ? "Close side question" : "Side question — never enters the transcript"}
          icon={<QuickreplyOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣?"
          active={btwOpen}
          onClick={() => onToggleBtw?.()}
          dataId="btw"
        />
      ),
    },
    {
      id: "more",
      group: 1,
      node: (
        <PromptChip
          label={
            actionFolded.length
              ? `More — ${actionFolded.map((id) => foldableActions[id]?.title ?? id).join(", ")}, drafts`
              : "More — drafts"
          }
          icon={<MoreHorizRounded sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣E"
          opens
          active={popover?.kind === "more"}
          onClick={() => setPopover({ kind: "more" })}
          dataId="more"
        />
      ),
    },
    {
      id: "stop",
      group: 2,
      push: true,
      node: (
        <PromptChip
          label={
            isRunning
              ? `Stop the running turn on ${targetMeta.shortLabel}`
              : `${targetMeta.shortLabel} is idle`
          }
          icon={<StopRounded sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="⌘."
          tone={isRunning ? "danger" : "neutral"}
          disabled={!isRunning}
          active={popover?.kind === "stop"}
          onClick={requestStop}
          dataId="stop"
        />
      ),
    },
    {
      id: "send",
      group: 2,
      shedRank: 1,
      node: sendSplit(true),
      compact: sendSplit(false),
    },
  ];

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const bufferLabel =
    activeBuffer.kind === "queued"
      ? "Editing queued prompt · auto-drain held"
      : activeBuffer.kind === "draft"
        ? activeBuffer.item.wire?.schedule
          ? `Editing scheduled draft · fires ${utcClock(activeBuffer.item.wire.schedule.fire_at_ms)} (timer protected)`
          : "Editing Session draft"
        : "";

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
                      <LockOutlined data-ui-prompt-pin="pinned" sx={{ fontSize: uiSize(11.5) }} />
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
                      // D-07: the dot carries the tone; the relation is plain meta text.
                      trailing: (
                        <Text role="micro" tone="muted">
                          {meta.relationTag}
                        </Text>
                      ),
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
                        <LockOpenOutlined sx={{ fontSize: uiSize(15) }} />
                      ) : (
                        <LockOutlined sx={{ fontSize: uiSize(15) }} />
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
                icon={<RefreshOutlined sx={{ fontSize: uiSize(13.5) }} />}
                shortcut="␣TL"
                onClick={requestReload}
              />
              <ChromeAction
                label={zoomed ? "Unzoom Prompt" : "Zoom Prompt"}
                icon={
                  zoomed ? (
                    <FullscreenExitOutlined sx={{ fontSize: uiSize(13.5) }} />
                  ) : (
                    <FullscreenOutlined sx={{ fontSize: uiSize(13.5) }} />
                  )
                }
                shortcut="␣WZ"
                active={zoomed}
                onClick={onToggleZoom}
              />
            </Stack>
          }
        />
      }
      footer={
        <Box
          data-ui-prompt-footer="true"
          sx={{ borderTop: `1px solid ${tokens.border.subtle}`, bgcolor: tokens.surface.subtle }}
        >
          {/* Row 1 — the original quiet formatting bar (L63 exception: no chips, no keycaps). */}
          <PromptFoldBar
            dataId="insert"
            items={insertBarItems}
            gap={1}
            groupGap={6}
            sx={{
              height: uiSize(32),
              px: uiSize(6),
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          />

          {/* Row 2 — delivery row: one line; secondary actions fold into ⋯ ␣E by priority. */}
          <PromptFoldBar
            dataId="action"
            items={actionBarItems}
            onFoldedChange={setActionFolded}
            sx={{ px: uiSize(8), py: uiSize(8) }}
          />
        </Box>
      }
    >
      {/* Run configuration summary (tracks the Prompt target). */}
      <Box
        sx={{
          px: uiSize(8),
          py: uiSize(5),
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        <RunConfigStrip
          items={runConfigSummary}
          density="bar"
          icon={<TuneOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut="␣TR"
          onOpen={onOpenRunConfig}
        />
      </Box>

      {/* Delegated inputs: children blocked on the owner. */}
      {delegated.length ? (
        <Box
          data-ui-delegated-inputs="true"
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            px: uiSize(10),
            minHeight: uiSize(30),
            borderBottom: `1px solid ${tokens.tones.warning.border}`,
            bgcolor: tokens.tones.warning.bg,
            flexShrink: 0,
            ...shedTextBelow(300),
          }}
        >
          <SubdirectoryArrowRightRounded
            sx={{ fontSize: uiSize(13.5), color: tokens.tones.warning.fg }}
          />
          <Text role="micro" tone="warning" weight={620} truncate sx={{ flex: 1, minWidth: 0 }}>
            {`${String(delegated.length)} child questions waiting · ${delegated.map((d) => d.childTitle).join(", ")}`}
          </Text>
          <PromptChip
            label="Answer delegated questions in Run configuration"
            icon={<ReplyRounded sx={{ fontSize: uiSize(13.5) }} />}
            shortcut={delegatedAnswerShortcut}
            tone="warning"
            onClick={onAnswerDelegated ?? onOpenRunConfig}
            dataId="answer-delegated"
          />
        </Box>
      ) : null}

      {/* Companion: Plan · Queue · Drafts. */}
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
            gap: uiSize(6),
            px: uiSize(8),
            py: uiSize(7),
            ...shedTextBelow(300),
          }}
        >
          {(
            [
              [
                "plan",
                `${String(doneCount)}/${String(planSteps.length)}`,
                <ChecklistOutlined key="p" sx={{ fontSize: uiSize(13.5) }} />,
                "␣L",
              ],
              [
                "queue",
                String(queueItems.length),
                <PlaylistPlayRounded key="q" sx={{ fontSize: uiSize(13.5) }} />,
                "␣Q",
              ],
              [
                "drafts",
                String(draftItems.length),
                <EditNoteOutlined key="d" sx={{ fontSize: uiSize(13.5) }} />,
                "␣D",
              ],
            ] as const
          ).map(([id, reading, icon, key]) => (
            <PromptChip
              key={id}
              label={COMPANION_HINT[id]}
              icon={icon}
              shortcut={key}
              active={companionTab === id}
              reading={
                id === "queue" && !autoDrain ? (
                  // V-06: a paused queue shows the pause glyph, never an emoji.
                  <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(2) }}>
                    {reading}
                    <PauseRounded aria-label="auto-drain paused" sx={{ fontSize: uiSize(11.5) }} />
                  </Box>
                ) : (
                  reading
                )
              }
              onClick={() => setCompanionTab((prev) => (prev === id ? null : id))}
              dataId={`companion-${id}`}
            />
          ))}
          <Box sx={{ flex: 1 }} />
          <ChromeAction
            label="Open Plan as a work-pane tab"
            icon={<VerticalSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
            shortcut="␣WP"
            onClick={onOpenPlanSurface}
          />
        </Box>

        {companionTab === "plan" ? (
          <Box
            ref={planRef}
            tabIndex={0}
            data-ui-plan-list="true"
            data-desktop-region="plan"
            aria-label="Plan steps · Enter opens the Plan tab · Esc back to the canvas"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
              if (e.key === "Escape" || e.key === "h" || e.key === "H") focusEditor();
              else if (e.key === "Enter" || e.key === "l" || e.key === "L") onOpenPlanSurface();
              else if (e.key === "j" || e.key === "ArrowDown") planRef.current?.scrollBy({ top: 24 });
              else if (e.key === "k" || e.key === "ArrowUp") planRef.current?.scrollBy({ top: -24 });
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            sx={{
              px: uiSize(10),
              pb: uiSize(8),
              display: "flex",
              flexDirection: "column",
              gap: uiSize(3),
              outline: "none",
              maxHeight: "45vh",
              overflowY: "auto",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              "&:focus-visible": { boxShadow: `inset 0 0 0 1px ${tokens.border.focusItem}` },
            }}
          >
            {planSteps.map((step) => (
              <Box
                key={step.id}
                sx={{ display: "flex", alignItems: "center", gap: uiSize(7), py: "1px" }}
              >
                <StatusDot
                  tone={step.done ? "success" : step.active ? "accent" : "neutral"}
                  size={6}
                />
                <Text
                  role="caption"
                  tone={step.done ? "muted" : "primary"}
                  truncate
                  sx={{ textDecoration: step.done ? "line-through" : "none", fontSize: UI_TYPE.sm }}
                >
                  {step.label}
                </Text>
              </Box>
            ))}
          </Box>
        ) : companionTab === "queue" ? (
          <DesktopQueueList
            items={queueItems}
            scheduled={scheduledDrafts}
            rowState={rowState}
            editingId={editingQueuedId}
            autoDrain={autoDrain}
            isRunning={isRunning}
            targetLabel={targetMeta.shortLabel}
            listRef={listRef}
            onToggleAutoDrain={toggleAutoDrain}
            onOpen={openPendingBuffer}
            onSendNow={(item) => sendQueuedNow(item, isRunning)}
            onDeliveryMenu={(item) => setPopover({ kind: "delivery", item })}
            onToggleHold={(item) => {
              const held = rowState(item.id).status === "held";
              patchRow(item.id, { status: held ? "queued" : "held" });
              onNotify(
                held ? "Released · auto-drain will send it in order" : "Held · auto-drain skips it",
              );
            }}
            onRetry={(item) => {
              patchRow(item.id, { status: "sending", failure: undefined });
              later(() => {
                patchRow(item.id, {
                  status: "queued",
                  attempts: (rowState(item.id).attempts ?? 0) + 1,
                });
                onNotify("Retried · accepted by the Hub, back in order");
              }, 900);
            }}
            onReturnToDrafts={(item) => {
              if (activeBuffer.kind !== "prompt" && activeBuffer.item.id === item.id)
                setActiveBuffer({ kind: "prompt" });
              setQueueItems((prev) => prev.filter((q) => q.id !== item.id));
              setDraftItems((prev) => [
                { ...item, kind: "draft", meta: "Returned from Queue" },
                ...prev,
              ]);
              onNotify("Returned to Drafts · will not auto-send");
            }}
            onRemove={(item) => setPopover({ kind: "remove", item, list: "queue" })}
            onMove={(item, delta) => moveQueued(item, delta)}
            onBack={() => focusEditor()}
          />
        ) : companionTab === "drafts" ? (
          <DesktopDraftList
            items={draftItems}
            editingId={activeBuffer.kind === "draft" ? activeBuffer.item.id : null}
            listRef={listRef}
            onOpen={openPendingBuffer}
            onEnqueue={(item) => {
              if (activeBuffer.kind !== "prompt" && activeBuffer.item.id === item.id)
                setActiveBuffer({ kind: "prompt" });
              // L-03: the queued row carries the draft's chips (payload + metadata).
              const payload = draftPayload(item, item.text);
              if (!payload) {
                onNotify("The draft is empty");
                return;
              }
              carryDraftChips(item);
              setDraftItems((prev) => prev.filter((d) => d.id !== item.id));
              setQueueItems((prev) => [
                ...prev,
                { ...item, kind: "queued", text: payload, meta: "Enqueued from Drafts" },
              ]);
              setCompanionTab("queue");
              onNotify("Draft → Queue (next turn)");
            }}
            onSend={(item) => sendDraft(item, item.text)}
            onSchedule={(item) => setPopover({ kind: "schedule", item })}
            onRemove={(item) => setPopover({ kind: "remove", item, list: "drafts" })}
            onNew={() => {
              const item = newPendingItem("draft", "", "New draft");
              setDraftItems((prev) => [item, ...prev]);
              openPendingBuffer(item, "insert");
            }}
            onBack={() => focusEditor()}
          />
        ) : null}
      </Box>

      {/* Buffer bar: editing a queued prompt or a draft in the same canvas. */}
      {activeBuffer.kind !== "prompt" ? (
        <Box
          data-ui-buffer-edit-bar="true"
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            px: uiSize(10),
            py: uiSize(6),
            bgcolor: tokens.accent.focusFill,
            borderBottom: `1px solid ${tokens.border.subtle}`,
            flexShrink: 0,
            ...shedTextBelow(360),
          }}
        >
          <Box
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(6),
              flex: 1,
              minWidth: 0,
            }}
          >
            <QueueStatusGlyph
              status={
                activeBuffer.kind === "draft" && activeBuffer.item.wire?.schedule
                  ? "scheduled"
                  : "editing"
              }
            />
            <Text role="micro" tone="secondary" weight={620} truncate sx={{ minWidth: 0 }}>
              {bufferLabel}
            </Text>
          </Box>
          <Box sx={{ display: "inline-flex", gap: uiSize(6), flexShrink: 0 }}>
            <PromptChip
              label="Save and close"
              icon={<SaveOutlined sx={{ fontSize: uiSize(13.5) }} />}
              shortcut="ZZ"
              // Normal-mode keys: inactive while the editor (Insert) has focus.
              keyState={focused && canvasFocused ? undefined : "inactive"}
              onClick={() => saveBuffer(true)}
              dataId="zz"
            />
            <PromptChip
              label="Discard edits"
              icon={<DeleteOutlineOutlined sx={{ fontSize: uiSize(13.5) }} />}
              shortcut="ZQ"
              tone="danger"
              keyState={focused && canvasFocused ? undefined : "inactive"}
              onClick={discardBuffer}
              dataId="zq"
            />
          </Box>
        </Box>
      ) : null}

      {stagedCitation ? (
        <Box sx={{ px: uiSize(12), pt: uiSize(6), flexShrink: 0 }}>
          <Surface
            variant="subtle"
            radius="control"
            padding="sm"
            sx={{ borderColor: tokens.accent.softBorder }}
          >
            <Stack gap="xxs">
              <Stack direction="row" justify="space-between" align="center">
                <Text role="micro" tone="accent" weight={UI_WEIGHT.strong} truncate>
                  AgentBridge · Staged context
                </Text>
                {/* K-11: `X` in Normal clears it (a staged copy; `␣Y` recompiles). */}
                <ButtonBase
                  onClick={onClearCitation}
                  aria-label="Clear the staged context (X)"
                  title="Clear the staged context · X"
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: uiSize(4),
                    fontSize: UI_TYPE.sm,
                    color: tokens.text.muted,
                    ...uiHitSlop(18),
                  }}
                >
                  <CloseRounded sx={{ fontSize: uiSize(12.5) }} />
                  <Keycap keys="X" size="xs" state={focused && canvasFocused ? "available" : "inactive"} />
                </ButtonBase>
              </Stack>
              <Text
                role="mono"
                tone="secondary"
                sx={{ fontSize: UI_TYPE.sm, whiteSpace: "pre-wrap" }}
              >
                {stagedCitation}
              </Text>
            </Stack>
          </Surface>
        </Box>
      ) : null}

      {/* Canvas: Normal mode owns this wrapper; Insert owns the textarea. */}
      <Box
        ref={canvasRef}
        tabIndex={-1}
        data-desktop-region="composer"
        data-ui-prompt-canvas="true"
        onFocus={(e) => setCanvasFocused(e.target === canvasRef.current)}
        onBlur={(e) => {
          if (e.target === canvasRef.current) setCanvasFocused(false);
        }}
        onKeyDown={(e) => {
          if (e.target !== canvasRef.current || e.nativeEvent.isComposing) return;
          if (handlePromptChord(e)) return;
          const k = e.key;
          // Modifier presses never break a pending two-stroke sequence.
          if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta") return;
          const prev = normalSeq.current;
          normalSeq.current = null;
          if (normalSeqTimer.current !== null) globalThis.clearTimeout(normalSeqTimer.current);
          normalSeqTimer.current = null;
          let handled = true;
          // Normal-mode grammar is bare keys only: `⌘A`, `⌘K` (the hub leader),
          // `⌃K`… never enter Insert or recall (L82 browser / app chords pass).
          if (e.metaKey || e.ctrlKey || e.altKey) handled = false;
          else if (prev === "Z" && (k === "Z" || k === "Q")) {
            if (k === "Z") saveBuffer(true);
            else discardBuffer();
          } else if ((prev === "[" || prev === "]") && k === "q")
            walkSendOrder(prev === "[" ? -1 : 1);
          else if (prev !== null) {
            // FOCUS.md timeoutlen: an unknown continuation is consumed, not replayed.
          } else if ((k === "Z" || k === "[" || k === "]") && !e.metaKey && !e.ctrlKey && !e.altKey) {
            normalSeq.current = k;
            normalSeqTimer.current = globalThis.setTimeout(() => {
              normalSeq.current = null;
              normalSeqTimer.current = null;
            }, 1000);
          }
          else if (k === "i" || k === "a" || k === "Enter") {
            setVimMode("INSERT");
            focusEditor(k === "a");
          } else if (
            (k === "k" || k === "ArrowUp") &&
            activeBuffer.kind === "prompt" &&
            !draftText.trim()
          ) {
            if (!recallLast()) handled = false;
          } else if ((k === "x" || k === "X") && stagedCitation && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (!e.repeat) {
              onClearCitation();
              onNotify("Staged context cleared · ␣Y compiles it again");
            }
          } else if (k === "Escape" && activeBuffer.kind !== "prompt") {
            // Never drop edits silently: a dirty draft saves itself; a dirty
            // queued prompt stays open (its auto-drain hold is explicit).
            if (bufferDraft === activeBuffer.item.text) setActiveBuffer({ kind: "prompt" });
            else if (activeBuffer.kind === "draft") saveBuffer(true);
            else onNotify("Unsaved queued edits · ZZ saves, ZQ discards");
          } else handled = false;
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          position: "relative",
          outline: "none",
        }}
      >
        {chipCount ? (
          <Box
            data-ui-prompt-chips="true"
            sx={{
              display: "flex",
              flexWrap: "nowrap",
              gap: uiSize(6),
              px: uiSize(12),
              pt: uiSize(10),
              pb: uiSize(2),
              flexShrink: 0,
              overflowX: "auto",
              scrollbarWidth: "thin",
              "& > *": { flexShrink: 0 },
            }}
          >
            {chips.invocation ? (
              <TokenChip
                tone="accent"
                icon={chips.invocation.group === "skill" ? <AutoAwesomeOutlined /> : null}
                title={
                  chips.invocation.revision
                    ? `Skill /${chips.invocation.name} ${chips.invocation.revision}${activeBuffer.kind === "queued" ? " — locked when queued" : " — the queue locks this revision"}`
                    : `/${chips.invocation.name} — ${chips.invocation.description}`
                }
                onRemove={() => setChips((p) => ({ ...p, invocation: null }))}
                removeKey={
                  chips.references.length + chips.attachments.length === 0 &&
                  caretAtStart &&
                  editorFocused
                    ? "⌫"
                    : undefined
                }
              >
                <Box
                  component="span"
                  sx={{ fontFamily: UI_FONT_FAMILY.mono }}
                >{`/${chips.invocation.name}`}</Box>
                {chips.invocation.revision ? (
                  <Box
                    component="span"
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "2px",
                      fontFamily: UI_FONT_FAMILY.mono,
                      fontSize: UI_TYPE.xs,
                      opacity: 0.85,
                      "& svg": { fontSize: uiSize(10) },
                    }}
                  >
                    {activeBuffer.kind === "queued" ? <LockOutlined /> : null}
                    {chips.invocation.revision}
                    {activeBuffer.kind === "queued" &&
                    SKILL_HEAD_REVISION[chips.invocation.name] &&
                    SKILL_HEAD_REVISION[chips.invocation.name] !== chips.invocation.revision
                      ? ` · ${SKILL_HEAD_REVISION[chips.invocation.name] ?? ""} new`
                      : null}
                  </Box>
                ) : null}
              </TokenChip>
            ) : null}
            {chips.references.map((path, idx) => (
              <TokenChip
                key={path}
                icon={<AlternateEmailOutlined />}
                title={path}
                onRemove={() =>
                  setChips((p) => ({ ...p, references: p.references.filter((r) => r !== path) }))
                }
                removeKey={
                  idx === chips.references.length - 1 &&
                  chips.attachments.length === 0 &&
                  caretAtStart &&
                  editorFocused
                    ? "⌫"
                    : undefined
                }
              >
                <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
                  {path.split("/").at(-1)}
                </Box>
              </TokenChip>
            ))}
            {chips.attachments.map((att, idx) => (
              <TokenChip
                key={att.id}
                thumb={att.isImage ? att.previewUrl : undefined}
                icon={att.isImage ? null : <AttachFileOutlined />}
                pending={att.pending}
                title={`${att.name}${att.pending ? " · encoding…" : ""}`}
                onRemove={() =>
                  setChips((p) => ({
                    ...p,
                    attachments: p.attachments.filter((a) => a.id !== att.id),
                  }))
                }
                removeKey={
                  idx === chips.attachments.length - 1 && caretAtStart && editorFocused
                    ? "⌫"
                    : undefined
                }
              >
                <Box
                  component="span"
                  sx={{ maxWidth: uiSize(120), overflow: "hidden", textOverflow: "ellipsis" }}
                >
                  {att.name}
                </Box>
              </TokenChip>
            ))}
          </Box>
        ) : null}

        {/* L74: in Insert the editor owns Esc (→ Normal); caps for Esc elsewhere dim. */}
        <KeyClaim keys={["Esc"]} active={editorFocused && popover === null}>
        <textarea
          ref={textareaRef}
          data-ui-frameless-editor="true"
          value={editorValue}
          onFocus={() => {
            onActivate();
            setEditorFocused(true);
            setVimMode("INSERT");
          }}
          onBlur={() => {
            setEditorFocused(false);
          }}
          onSelect={(e) => {
            setCaret(e.currentTarget.selectionStart ?? 0);
            setSelEnd(e.currentTarget.selectionEnd ?? 0);
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (files.length) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          onChange={(e) => {
            const next = e.target.value;
            const pos = e.target.selectionStart ?? next.length;
            setEditorValue(next);
            setCaret(pos);
            setSelEnd(e.target.selectionEnd ?? pos);
            const typed = next[pos - 1];
            const before = pos >= 2 ? next[pos - 2] : undefined;
            const grew = next.length > editorValue.length;
            if (grew && typed === "/" && (before === undefined || before === "\n")) {
              setPopover({ kind: "picker", mode: "slash", inlineFrom: pos - 1 });
            } else if (grew && typed === "@" && (before === undefined || /\s/.test(before))) {
              setPopover({ kind: "picker", mode: "reference", inlineFrom: pos - 1 });
            } else if (popover?.kind === "picker" && popover.inlineFrom !== undefined) {
              const token = next.slice(popover.inlineFrom + 1, pos);
              if (
                pos <= popover.inlineFrom ||
                /\s/.test(token) ||
                (popover.mode === "slash" && token.includes("/"))
              )
                setPopover(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (
              popover?.kind === "picker" &&
              popover.inlineFrom !== undefined &&
              pickerRef.current?.handleKey(e)
            )
              return;
            if (handlePromptChord(e)) return;
            const mod = e.metaKey || e.ctrlKey;
            const stop = () => {
              e.preventDefault();
              e.stopPropagation();
            };
            if (
              e.key === "Backspace" &&
              !mod &&
              caretAtStart &&
              e.currentTarget.selectionEnd === 0
            ) {
              if (removeLastChip()) stop();
              return;
            }
            if (e.key === "ArrowUp" && activeBuffer.kind === "prompt" && !draftText.trim()) {
              if (recallLast()) stop();
              return;
            }
            if (e.key === "Escape") {
              stop();
              if (popover) setPopover(null);
              else toNormal();
            }
          }}
          placeholder={
            activeBuffer.kind === "prompt"
              ? chips.invocation?.hint
                ? `${chips.invocation.hint} — arguments for /${chips.invocation.name}`
                : `Write to ${targetMeta.label}…  / commands · @ files · ⌥↵ delivery`
              : "Editing in place — ZZ saves, ZQ discards"
          }
          style={{
            flex: 1,
            width: "100%",
            minHeight: 0,
            boxSizing: "border-box",
            border: 0,
            outline: "none",
            resize: "none",
            background: "transparent",
            color: tokens.text.primary,
            fontFamily: sourceMode ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
            fontSize: sourceMode ? UI_TYPE.md : UI_TYPE.base,
            lineHeight: 1.6,
            padding: `${uiSize(10)} ${uiSize(14)}`,
          }}
        />
        </KeyClaim>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
            focusEditor();
          }}
        />

        {/* Anchored popovers live inside the canvas, right above the footer. */}
        {popover?.kind === "picker" ? (
          <PromptPicker
            ref={pickerRef}
            mode={popover.mode}
            provider={provider}
            inlineQuery={inlineQuery}
            chord={
              popover.inlineFrom !== undefined
                ? popover.mode === "slash"
                  ? "/"
                  : "@"
                : popover.mode === "slash"
                  ? "␣/"
                  : "␣F"
            }
            onPick={onPickerPick}
            onClose={closePopover}
            onModeChange={(mode) => setPopover({ kind: "picker", mode })}
          />
        ) : popover?.kind === "delivery" ? (
          <PromptMenu
            title={popover.item ? "Deliver queued prompt" : `Deliver → ${targetMeta.shortLabel}`}
            chord="⌥↵"
            items={deliveryItems}
            onPick={(id) => deliver(id, popover.item)}
            onClose={closePopover}
            anchor={{ right: 8, bottom: 6 }}
            note={
              <Text role="micro" tone={autoDrain ? "muted" : "secondary"}>
                {autoDrain
                  ? isRunning
                    ? `${targetMeta.shortLabel} is running · ${String(queueItems.length)} queued`
                    : `${targetMeta.shortLabel} is idle · sends start a turn`
                  : "Auto-drain is paused · queued choices wait for Resume (Space T P)"}
              </Text>
            }
          />
        ) : popover?.kind === "schedule" ? (
          <SchedulePopover
            subject={
              popover.item
                ? popover.item.text
                : composeText(activeBuffer.kind === "prompt" ? draftText : bufferDraft, chips) ||
                  `Empty prompt — schedules a check-in for ${targetMeta.shortLabel}`
            }
            targetLabel={targetMeta.shortLabel}
            initialFireAt={
              (popover.item ?? (activeBuffer.kind === "draft" ? activeBuffer.item : undefined))
                ?.wire?.schedule?.fire_at_ms
            }
            onConfirm={(at, delivery) => scheduleCurrent(at, delivery, popover.item)}
            onClose={closePopover}
          />
        ) : popover?.kind === "format" ? (
          <PromptMenu
            title="Insert & format"
            chord="␣M"
            width={280}
            anchor={{ right: 8, bottom: 6 }}
            items={[
              {
                id: "slash",
                key: "/",
                title: "Slash commands & skills",
                chord: "␣/",
                detail: "or / at a line start",
                icon: (
                  <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontWeight: UI_WEIGHT.heading }}>
                    /
                  </Box>
                ),
              },
              {
                id: "reference",
                key: "@",
                title: "Reference a worktree file",
                chord: "␣F",
                detail: "or @ at a word start",
                icon: <AlternateEmailOutlined />,
              },
              {
                id: "attach",
                key: "A",
                title: "Attach / upload",
                chord: "␣F",
                detail: "then Tab · or paste ⌘V",
                icon: <AttachFileOutlined />,
              },
              ...FORMATS.map((f) => ({
                id: f.id as string,
                key: f.key,
                title: f.title,
                chord: f.chord || undefined,
                icon: f.icon,
              })),
              {
                id: "source",
                key: "S",
                title: sourceMode ? "Rich text" : "Source mode",
                // No leader chord until the hub wires one (no lying keycaps); `S` here.
                detail: "Raw Markdown in a monospace buffer",
                icon: sourceMode ? <NotesOutlined /> : <CodeOutlined />,
              },
            ]}
            onPick={(id) => {
              setPopover(null);
              if (id === "slash" || id === "reference" || id === "attach") {
                openPicker(id);
                return;
              }
              if (id === "source") setSourceMode((v) => !v);
              const f = FORMATS.find((x) => x.id === id);
              if (f) applyFormat(f.wrap[0], f.wrap[1], f.wrap[2]);
              else focusEditor();
            }}
            onClose={closePopover}
          />
        ) : popover?.kind === "more" ? (
          <PromptMenu
            title="More"
            chord="␣E"
            width={300}
            anchor={{ left: 8, bottom: 6 }}
            items={[
              ...actionFolded.flatMap((id) => {
                const action = foldableActions[id];
                if (!action) return [];
                const { run: _run, ...item } = action;
                return [item];
              }),
              ...(activeBuffer.kind === "queued"
                ? [
                    {
                      id: "to-drafts",
                      key: "D",
                      title: "Return to Drafts",
                      detail: "Stops auto-send for this queued prompt",
                      icon: <UndoOutlined />,
                    },
                  ]
                : []),
              {
                id: "drafts",
                key: "N",
                title: "New Session draft",
                detail: "Empty draft in this session's Drafts",
                icon: <PlaylistAddRounded />,
              },
            ]}
            onPick={(id) => {
              const folded = actionFolded.includes(id) ? foldableActions[id] : undefined;
              if (folded) {
                setPopover(null);
                folded.run();
                return;
              }
              setPopover(null);
              if (id === "to-drafts" && activeBuffer.kind === "queued") {
                const moved = activeBuffer.item;
                setQueueItems((prev) => prev.filter((x) => x.id !== moved.id));
                setDraftItems((prev) => [
                  { ...moved, kind: "draft", text: bufferDraft, meta: "Returned from Queue" },
                  ...prev,
                ]);
                setActiveBuffer({ kind: "prompt" });
                setCompanionTab("drafts");
                onNotify("Returned to Drafts · will not auto-send");
              } else {
                const item = newPendingItem("draft", "", "New draft");
                setDraftItems((prev) => [item, ...prev]);
                openPendingBuffer(item, "insert");
              }
            }}
            onClose={closePopover}
          />
        ) : popover?.kind === "stop" ? (
          <PromptInterruptConfirm
            title={`Stop the running turn on ${targetMeta.shortLabel}?`}
            subtitle={`${targetMeta.label} · ${targetMeta.model}`}
            icon={<StopRounded />}
            tone="danger"
            summary="The agent stops where it is. Nothing already written to the transcript or the worktree is rolled back."
            stops={[
              "The running turn and its in-flight tool calls",
              "Streaming output not yet delivered",
            ]}
            lost={["The rest of this turn's answer (it is not resumed)"]}
            keeps={[
              "Transcript, worktree changes and run configuration",
              autoDrain
                ? `Queue (${String(queueItems.length)}) — auto-drain sends the next prompt`
                : `Queue (${String(queueItems.length)}) — auto-drain is paused`,
              `Drafts (${String(draftItems.length)}), background agents and forks`,
            ]}
            confirmLabel="Stop turn"
            repeat={REPEAT_CHORD.stop}
            onCancel={closePopover}
            onConfirm={() => {
              setPopover(null);
              onStopTurn?.();
              focusEditor();
            }}
          />
        ) : popover?.kind === "discard" && activeBuffer.kind !== "prompt" ? (
          <PromptInterruptConfirm
            title={
              activeBuffer.kind === "queued"
                ? "Discard edits to the queued prompt?"
                : "Discard edits to this draft?"
            }
            subtitle={bufferLabel}
            icon={<DeleteOutlineOutlined />}
            tone="danger"
            summary="Your changes in this editor are thrown away and the canvas returns to the New Prompt."
            lost={["Unsaved text and chips in this editor"]}
            keeps={[
              activeBuffer.kind === "queued"
                ? "The queued prompt as it was — it stays in the Queue"
                : "The draft as last saved",
            ]}
            confirmLabel="Discard"
            repeat={REPEAT_CHORD.discard}
            onCancel={closePopover}
            onConfirm={() => {
              setPopover(null);
              discardBufferNow();
              focusEditor();
            }}
          />
        ) : popover?.kind === "remove" ? (
          <PromptInterruptConfirm
            title={popover.list === "queue" ? "Remove this queued prompt?" : "Delete this draft?"}
            subtitle={popover.item.text.slice(0, 80)}
            icon={<DeleteOutlineOutlined />}
            tone="danger"
            summary={
              popover.list === "queue"
                ? `It will not be sent to ${targetMeta.shortLabel}.`
                : "The draft is deleted from this session's Drafts."
            }
            stops={
              popover.list === "queue" ? ["Its delivery — auto-drain skips to the next prompt"] : []
            }
            lost={[
              popover.list === "queue"
                ? "The queued prompt and its delivery settings"
                : "The draft text and its schedule, if any",
            ]}
            keeps={[
              popover.list === "queue"
                ? "The running turn and every other queued prompt"
                : "Every other draft and the Queue",
            ]}
            confirmLabel={popover.list === "queue" ? "Remove" : "Delete"}
            repeat={REPEAT_CHORD.remove}
            onCancel={() => {
              setPopover(null);
              listRef.current?.focus();
            }}
            onConfirm={() => {
              const { item, list } = popover;
              setPopover(null);
              // The removed row may be open in the canvas: do not strand it.
              if (activeBuffer.kind !== "prompt" && activeBuffer.item.id === item.id)
                setActiveBuffer({ kind: "prompt" });
              if (list === "queue") {
                setQueueItems((prev) => prev.filter((q) => q.id !== item.id));
                onNotify("Removed queued prompt");
              } else {
                setDraftItems((prev) => prev.filter((d) => d.id !== item.id));
                onNotify("Deleted draft");
              }
              listRef.current?.focus();
            }}
          />
        ) : popover?.kind === "send-pause" ? (
          <PromptInterruptConfirm
            title={
              popover.item
                ? "Move this prompt first and pause auto-drain?"
                : "Queue this prompt and pause auto-drain?"
            }
            subtitle={targetMeta.label}
            icon={<PauseRounded />}
            tone="warning"
            summary={`Nothing else sends to ${targetMeta.shortLabel} until you resume the Queue (Space T P).`}
            stops={[
              `Auto-drain — ${String(queueItems.length + (popover.item ? 0 : 1))} queued prompt(s) wait`,
            ]}
            keeps={[
              isRunning ? "The running turn continues" : `${targetMeta.shortLabel} stays idle`,
              `Drafts (${String(draftItems.length)})`,
            ]}
            confirmLabel={popover.item ? "Move first & pause" : "Queue & pause"}
            onCancel={closePopover}
            onConfirm={() => {
              const item = popover.item;
              setPopover(null);
              sendAndPause(item);
              focusEditor();
            }}
          />
        ) : popover?.kind === "compact" || popover?.kind === "clear" ? (
          <SessionActionConfirm
            action={popover.kind}
            targetLabel={targetMeta.shortLabel}
            command={compactCommand}
            contextPct={contextPct}
            contextTokens={contextTokens}
            contextSize={contextSize}
            queued={queueItems.length}
            drafts={draftItems.length}
            isRunning={isRunning}
            cache={SESSION_CACHE[promptTarget]}
            onCancel={closePopover}
            onConfirm={() => {
              const kind = popover.kind;
              setPopover(null);
              if (kind === "compact") (onCompact ?? (() => onNotify("Compacted conversation")))();
              else (onClearConversation ?? (() => onNotify("Cleared conversation")))();
              focusEditor();
            }}
          />
        ) : null}
      </Box>
      {popover?.kind === "reload" && SESSION_CACHE[promptTarget].state === "cold" ? (
        <PromptInterruptConfirm
          title={`Reload ${targetMeta.shortLabel}'s runtime?`}
          subtitle={`${targetMeta.label} · ${targetMeta.model}`}
          icon={<RefreshOutlined />}
          tone="warning"
          summary="Cowboy restarts the Provider worker for this session; the conversation continues on the fresh worker."
          stops={[
            isRunning
              ? "The running turn and the current worker process"
              : "The current worker process",
          ]}
          lost={["Worker-local state (open tool processes, in-memory caches)"]}
          keeps={[
            "Transcript, worktree and run configuration",
            `Queue (${String(queueItems.length)}) and Drafts (${String(draftItems.length)})`,
          ]}
          cache={SESSION_CACHE[promptTarget]}
          confirmLabel="Reload"
          repeat={REPEAT_CHORD.reload}
          alternative={{
            label: "Fork instead",
            run: () => {
              setPopover(null);
              (onFork ?? (() => onNotify(`Forked ${targetMeta.shortLabel} on a fresh runtime`)))();
            },
          }}
          onCancel={() => setPopover(null)}
          onConfirm={() => {
            setPopover(null);
            reload();
          }}
        />
      ) : popover?.kind === "reload" ? (
        <CacheConfirmModal
          sessionLabel={targetMeta.label}
          cache={SESSION_CACHE[promptTarget]}
          changes={[
            {
              label: "Runtime",
              from: `${targetMeta.model} · running worker`,
              to: "Fresh worker, same session",
              reason: "a restarted Provider process starts with an empty prompt cache",
            },
          ]}
          onApply={() => {
            setPopover(null);
            reload();
          }}
          onFork={() => {
            setPopover(null);
            (onFork ?? (() => onNotify(`Forked ${targetMeta.shortLabel} on a fresh runtime`)))();
          }}
          onCancel={() => setPopover(null)}
        />
      ) : null}
    </SurfaceHost>
  );

  /** Draft text with its chips; chip-only drafts are not empty. */
  function draftPayload(item: PendingPromptItem, text: string): string {
    const draftChips = chipsByBuffer[`draft:${item.id}`] ?? EMPTY_CHIPS;
    return (
      composeText(text, draftChips) || draftChips.attachments.map((a) => a.name).join(", ")
    );
  }

  /** L-03: a draft moving to the Queue keeps its skill revision, references and attachments. */
  function carryDraftChips(item: PendingPromptItem) {
    const draftChips = chipsByBuffer[`draft:${item.id}`] ?? EMPTY_CHIPS;
    if (hasChipMeta(draftChips)) patchRow(item.id, { status: "queued", ...chipRowMeta(draftChips) });
  }

  /** L73: sending a draft queues it while a turn runs; idle, it starts a turn. */
  function sendDraft(item: PendingPromptItem, text: string) {
    const payload = draftPayload(item, text);
    if (!payload) {
      onNotify("The draft is empty");
      return;
    }
    setDraftItems((prev) => prev.filter((d) => d.id !== item.id));
    if (activeBuffer.kind === "draft" && activeBuffer.item.id === item.id)
      setActiveBuffer({ kind: "prompt" });
    if (isRunning) {
      carryDraftChips(item);
      setQueueItems((prev) => [
        ...prev,
        { ...item, kind: "queued", text: payload, meta: "Next turn · from Drafts" },
      ]);
      setCompanionTab("queue");
      onNotify(`Queued draft → ${targetMeta.shortLabel} · next turn`);
      return;
    }
    mock.submitPreviewPrompt(sessionId, payload, false);
    onNotify(`Sent draft → ${targetMeta.shortLabel}`);
  }

  /** L73 Steer for a draft buffer: joins the running turn now. */
  function steerDraft(item: PendingPromptItem, text: string) {
    const payload = draftPayload(item, text);
    if (!payload) {
      onNotify("The draft is empty");
      return;
    }
    mock.submitPreviewPrompt(sessionId, payload, false);
    setDraftItems((prev) => prev.filter((d) => d.id !== item.id));
    if (activeBuffer.kind === "draft" && activeBuffer.item.id === item.id)
      setActiveBuffer({ kind: "prompt" });
    onNotify(`Steered draft → ${targetMeta.shortLabel}`);
  }
}

/** A token inserted in the prompt: skill/command, file reference, attachment. */
function TokenChip({
  children,
  icon,
  thumb,
  title,
  tone,
  pending,
  removeKey,
  onRemove,
}: {
  children: React.ReactNode;
  icon?: React.ReactNode | undefined;
  thumb?: string | undefined;
  title: string;
  tone?: "accent" | undefined;
  pending?: boolean | undefined;
  removeKey?: string | undefined;
  onRemove: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const accent = tone === "accent";
  return (
    <Box
      title={title}
      data-ui-token-chip=""
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(5),
        height: uiSize(thumb ? 30 : 24),
        pl: thumb ? uiSize(3) : uiSize(6),
        pr: uiSize(2),
        maxWidth: "100%",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: accent ? tokens.accent.softBg : tokens.surface.panel,
        border: `1px solid ${accent ? tokens.accent.softBorder : tokens.border.subtle}`,
        color: accent ? tokens.accent.fg : tokens.text.primary,
        fontSize: UI_TYPE.sm,
        fontWeight: 600,
        whiteSpace: "nowrap",
        "& > svg, & > span > svg": { fontSize: uiSize(12.5) },
      }}
    >
      {thumb ? (
        <Box sx={{ position: "relative", display: "inline-flex" }}>
          <Box
            component="img"
            src={thumb}
            alt=""
            sx={{
              width: uiSize(36),
              height: uiSize(24),
              objectFit: "cover",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              opacity: pending ? 0.45 : 1,
            }}
          />
          {pending ? (
            <Box
              sx={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <LoadingMark tone="accent" size={11} label="Encoding" />
            </Box>
          ) : null}
        </Box>
      ) : icon ? (
        <Box
          component="span"
          sx={{ display: "inline-flex", color: accent ? tokens.accent.fg : tokens.text.muted }}
        >
          {icon}
        </Box>
      ) : null}
      {children}
      <ButtonBase
        aria-label={`Remove ${title}${removeKey ? ` (${removeKey})` : ""}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onRemove}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: "2px",
          height: uiSize(18),
          px: "2px",
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          color: tokens.text.muted,
          "& svg": { fontSize: uiSize(11.5) },
          "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
        }}
      >
        {removeKey ? <Keycap keys={removeKey} size="xs" state="available" /> : <CloseRounded />}
      </ButtonBase>
    </Box>
  );
}

/** One quiet formatting-bar tool (L63 exception): icon only, key in the tooltip. */
function FormatTool({
  label,
  chord,
  icon,
  onClick,
  active = false,
  dataId,
}: {
  label: string;
  chord: string;
  icon: React.ReactNode;
  onClick: () => void;
  active?: boolean | undefined;
  dataId: string;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      data-ui-format-btn={dataId}
      aria-label={chord ? `${label} (${chord})` : label}
      aria-pressed={active || undefined}
      title={chord ? `${label} · ${chord}` : `${label} · in ␣M`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      sx={{
        width: uiSize(22),
        height: uiSize(24),
        flexShrink: 0,
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: active ? tokens.accent.softBg : "transparent",
        color: active ? tokens.accent.fg : tokens.text.secondary,
        transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "& svg": { fontSize: uiSize(14) },
        "&:hover": {
          bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
          color: active ? tokens.accent.fg : tokens.text.primary,
        },
      }}
    >
      {icon}
    </ButtonBase>
  );
}

/** L-03: a buffer's chips as queued-row metadata. */
function hasChipMeta(c: Chips): boolean {
  return Boolean(c.invocation?.revision) || c.attachments.length > 0 || c.references.length > 0;
}

function chipRowMeta(c: Chips): Pick<QueueRowState, "skill" | "attachments" | "references"> {
  return {
    skill: c.invocation?.revision ? { name: c.invocation.name, revision: c.invocation.revision } : undefined,
    attachments: c.attachments,
    references: c.references,
  };
}
