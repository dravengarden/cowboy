import React, { useEffect, useRef } from "react";
import { Box, ButtonBase, ClickAwayListener } from "@mui/material";
import {
  Action,
  Keycap,
  Overlay,
  Row,
  Stack,
  StatusBadge,
  Surface,
  Text,
  UI_RADIUS,
  useUiTokens,
  uiSize,
  CloseAction,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import { useLeaderPanelPlacement } from "./leaderPanelPlacement";
import { isBrowserChord } from "./desktopKeyOwnership";
import type { ApprovalWaiting } from "./DesktopApprovalDockDraft";

export type DesktopModalKind =
  | "none"
  | "picker"
  | "palette"
  | "workspace"
  | "usage"
  | "providers"
  | "runconfig"
  | "confirm";

// The Settings & Control Center lives in its own module (L55).
export {
  DesktopWorkspaceModal,
  type DesktopWorkspaceModalProps,
  type SettingsSectionId,
} from "./DesktopSettingsCenter";

/** One fact row in a confirm (L65: what stops, what is lost, what keeps running). */
export interface ConfirmFact {
  readonly label: string;
  readonly value: string;
  readonly tone?: "info" | "warning" | "error" | "success" | undefined;
}

/** What a hub-level L65 confirm says and which chord repeats it. */
export interface ConfirmSpec {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly facts?: readonly ConfirmFact[] | undefined;
  readonly confirmLabel?: string | undefined;
  /** The chord that opened it, shown as "again to confirm" (`X`, `⌘.`, `␣TL`'s `L`). */
  readonly againLabel?: string | undefined;
  /** Matches a fresh press of the opening chord (L65: `⌘.` `⌘.` stops). */
  readonly matchAgain?: ((event: KeyboardEvent) => boolean) | undefined;
  readonly danger?: boolean | undefined;
  /** A safer alternative on `⇧↵` (L65/L56: Reload → "Fork instead"). */
  readonly alternativeLabel?: string | undefined;
}

const TRASH_SPEC: ConfirmSpec = {
  title: "Move session to Trash?",
  subtitle: "Atomic retention for 30 days — recoverable even if the provider plugin is uninstalled.",
  facts: [
    { label: "Session", value: "cardea-v3-cutover" },
    { label: "Retention", value: "30 days · recoverable", tone: "info" },
  ],
  confirmLabel: "Move to Trash",
  againLabel: "X",
  // R2-08: only a bare `X` repeats; `⌘X` (cut) never confirms.
  matchAgain: (e) =>
    !e.metaKey && !e.ctrlKey && !e.altKey && (e.code === "KeyX" || e.key.toLowerCase() === "x"),
  danger: true,
};

/**
 * The one L65 confirm modal (C-01): `⌘↵` confirms, a fresh press of the
 * opening chord confirms, `Esc` cancels. Plain `Enter` never confirms
 * (FOCUS.md "Activation, confirmation, and escape") and key-repeat never
 * auto-confirms. While open it owns every key: it takes DOM focus on mount
 * (so nothing types into a field behind it) and restores focus on close.
 *
 * Callers that already route keys into a dialog (`keyRef`, the sidebar flows)
 * get the handler there; otherwise it listens on `window` in capture phase.
 */
export function DesktopConfirmModal({
  spec = TRASH_SPEC,
  onCancel,
  onConfirm,
  onAlternative,
  keyRef,
}: {
  spec?: ConfirmSpec | undefined;
  onCancel: () => void;
  onConfirm: () => void;
  /** Runs `spec.alternativeLabel` on `⇧↵`. */
  onAlternative?: (() => void) | undefined;
  keyRef?: React.MutableRefObject<((event: KeyboardEvent) => boolean) | null> | undefined;
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ spec, onCancel, onConfirm, onAlternative });
  latest.current = { spec, onCancel, onConfirm, onAlternative };

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    /**
     * Returns true when the key was this modal's. It is exclusive, so every
     * key is — except browser/OS chords (`⌘R`, `⌘W`, `⌘C`, `⌘Q`, …), which
     * reach Chrome untouched (R2-08), and Tab (native focus to the footer).
     */
    const handle = (event: KeyboardEvent): boolean => {
      if (event.isComposing) return false;
      if (event.key === "Tab" || isBrowserChord(event)) return false;
      const { spec: s, onCancel: cancel, onConfirm: confirm, onAlternative: alternative } = latest.current;
      if (event.repeat) return true;
      if (event.key === "Escape") {
        cancel();
        return true;
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "Enter") {
        confirm();
        return true;
      }
      if (
        alternative &&
        s.alternativeLabel &&
        event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.key === "Enter"
      ) {
        alternative();
        return true;
      }
      if (s.matchAgain?.(event)) {
        confirm();
        return true;
      }
      return true;
    };
    if (keyRef) {
      keyRef.current = handle;
      return () => {
        if (keyRef.current === handle) keyRef.current = null;
      };
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      // Tab and browser chords stay native (see `handle`).
      if (!handle(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [keyRef]);

  return (
    <Box ref={rootRef} tabIndex={-1} data-desktop-confirm="true" sx={{ outline: "none" }}>
      <Overlay
        intent="confirm"
        surface="desktop"
        title={spec.title}
        subtitle={spec.subtitle}
        onClose={onCancel}
        shortcuts={spec.againLabel ? [{ keys: spec.againLabel, label: "Again to confirm" }] : []}
        footer={
          <>
            {spec.alternativeLabel && onAlternative ? (
              <Action variant="secondary" shortcut="⇧↵" onClick={onAlternative}>
                {spec.alternativeLabel}
              </Action>
            ) : null}
            <Action variant={spec.danger === false ? "primary" : "danger"} shortcut="⌘↵" onClick={onConfirm}>
              {spec.confirmLabel ?? "Confirm"}
            </Action>
          </>
        }
      >
        {spec.facts && spec.facts.length > 0 ? (
          <Surface variant="subtle" radius="control">
            {spec.facts.map((fact, i) => (
              <Row
                key={fact.label}
                kind="kv"
                divided={i < (spec.facts?.length ?? 0) - 1}
                title={fact.label}
                trailing={
                  fact.tone ? (
                    <StatusBadge label={fact.value} tone={fact.tone} size="xs" />
                  ) : (
                    <Text role="mono">{fact.value}</Text>
                  )
                }
              />
            ))}
          </Surface>
        ) : null}
      </Overlay>
    </Box>
  );
}

interface LeaderEntry {
  readonly keys: string;
  readonly label: string;
  /** Hub action run on click; groups and direct slots without one are listed only. */
  readonly action?: string | undefined;
}

/** Root entries (FOCUS.md "Leader"); groups list their key once. */
const ROOT_ENTRIES: readonly LeaderEntry[] = [
  { keys: "1–9", label: "Open the nth top tab (␣0 tenth)" },
  // Sidebar-owned root slots (FOCUS.md "Leader"; C-02): listed, run by their owner.
  { keys: "␣", label: "Switch session (row labels)" },
  { keys: "O", label: "Recent" },
  { keys: "[", label: "Previous tab (␣] next)" },
  { keys: "R", label: "Rename session" },
  { keys: "B", label: "Tabs group (close, pin, keep, reopen, move)", action: "tabs-group" },
  { keys: "BB", label: "More top tabs (+N)", action: "tabs-overflow" },
  { keys: "G", label: "Agents: forks, calls, reviews (GP return pinned)", action: "agents" },
  { keys: "WO", label: "More work-pane tabs (+N)", action: "work-overflow" },
  { keys: "V", label: "Code Review (group while shown)", action: "review" },
  { keys: "?", label: "Side question (BTW)", action: "btw" },
  { keys: "L", label: "Plan panel", action: "companion-plan" },
  { keys: "Q", label: "Queue list", action: "companion-queue" },
  { keys: "D", label: "Drafts list", action: "companion-drafts" },
  { keys: "WL", label: "Layout menu", action: "layout-menu" },
  { keys: "W=", label: "Cycle grid", action: "layout-cycle" },
  { keys: "WV", label: "Split left / right", action: "split-v" },
  { keys: "WS", label: "Split top / bottom", action: "split-h" },
  { keys: "WN", label: "New work-pane tab", action: "new-tab" },
  { keys: "WZ", label: "Zoom Focused Pane", action: "zoom" },
  { keys: "WD", label: "Detach pane surface", action: "detach" },
  { keys: "WR", label: "Resize panes", action: "resize" },
  { keys: "WT", label: "Prompt target", action: "target-menu" },
  { keys: "TR", label: "Run Configuration", action: "runconfig" },
  { keys: "TF", label: "Fork session", action: "fork" },
  { keys: "TU", label: "Usage & Quotas", action: "usage" },
  { keys: "TL", label: "Reload Runtime", action: "reload" },
  { keys: "TN", label: "Provider Updates", action: "updates" },
  { keys: "TT", label: "Top bar", action: "topbar" },
  { keys: "TP", label: "Pause / resume queue", action: "queue-pause" },
  { keys: "F", label: "Files (reference · attach)", action: "files" },
  { keys: "H", label: "Schedule Send", action: "schedule" },
  { keys: "N", label: "New…", action: "create" },
  { keys: "S1", label: "Workspace view", action: "view-workspaces" },
  { keys: "S2", label: "Automations view", action: "view-automations" },
  { keys: "S3", label: "Trash view", action: "view-trash" },
  { keys: "UT", label: "Theme…", action: "theme" },
  { keys: "UZ", label: "Stage Zen", action: "zen" },
  { keys: "UB", label: "Status bar", action: "statusbar" },
  { keys: "ZS", label: "Fold Sessions", action: "sidebar" },
  { keys: "ZZ", label: "Zoom / restore focused pane", action: "zoom" },
  { keys: "ZA", label: "Expand all panes", action: "expand-all" },
  { keys: "K", label: "Command Palette", action: "palette" },
  { keys: "P", label: "Focus Prompt", action: "prompt" },
  { keys: ",", label: "Settings & Control", action: "workspace" },
];

export function DesktopLeaderHud({
  onSelect,
  onClose,
  approval,
  approvalGroupOpen = false,
  onOpenApprovalGroup,
  onAnswer,
  delegatedCount = 0,
  group = "",
}: {
  /**
   * R3-15: the group typed so far (`T` after `␣T`), from the hub's leader
   * spotlight state — the panel narrows to that layer and re-renders with it.
   */
  group?: string | undefined;
  onSelect: (action: string) => void;
  onClose: () => void;
  /** The oldest waiting approval: adds the `␣A` answer group (L64) to the root. */
  approval?: ApprovalWaiting | null | undefined;
  /** Inside the `␣A` layer: list the Provider's choices by their own labels. */
  approvalGroupOpen?: boolean | undefined;
  onOpenApprovalGroup?: (() => void) | undefined;
  /** The choice's answer letter (`Y`, `A`, `N`, `C`, `X`, …). */
  onAnswer?: ((letter: string) => void) | undefined;
  /** Delegated child questions waiting (R2-10): `␣TR` lands on them. */
  delegatedCount?: number | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // Configurable in Settings → Appearance (default bottom right, owner).
  const placement = useLeaderPanelPlacement();
  const edge = uiSize(12);
  const place =
    placement === "bottom-left"
      ? { bottom: uiSize(36), left: edge }
      : placement === "bottom-center"
        ? { bottom: uiSize(36), left: "50%", transform: "translateX(-50%)" }
        : placement === "top-right"
          ? { top: uiSize(44), right: edge }
          : { bottom: uiSize(36), right: edge };
  const inApprovalGroup = approvalGroupOpen && Boolean(approval);
  const entries: readonly (LeaderEntry & { run?: (() => void) | undefined; attention?: boolean })[] =
    inApprovalGroup && approval
      ? [
          ...approval.choices.map((choice) => ({
            keys: choice.letter,
            label: choice.label,
            run: () => onAnswer?.(choice.letter),
          })),
          // Attention banner (L78): requests waiting in other sessions.
          ...((approval.elsewhere ?? 0) > 0
            ? [
                {
                  keys: "G",
                  label: `Go to ${approval.elsewhereLabel ?? "its session"} · return after`,
                  run: () => onAnswer?.("G"),
                },
                ...((approval.elsewhere ?? 0) > 1
                  ? [
                      { keys: "J", label: "Next waiting", run: () => onAnswer?.("J") },
                      { keys: "K", label: "Previous waiting", run: () => onAnswer?.("K") },
                    ]
                  : []),
                { keys: "Z", label: "Snooze 10 min", run: () => onAnswer?.("Z") },
              ]
            : []),
          // `⋯ ␣AM`: the banner's More menu (open in new pane, …), L51/L63.
          ...(approval.target === "banner" || (approval.elsewhere ?? 0) > 0
            ? [{ keys: "M", label: "More (open in new pane …)", run: () => onAnswer?.("M") }]
            : []),
        ]
      : [
          ...(approval
            ? [
                {
                  keys: "A",
                  label: `Answer approval${approval.count > 1 ? ` (${String(approval.count)} waiting)` : ""}`,
                  run: onOpenApprovalGroup,
                  attention: true,
                },
              ]
            : []),
          ...ROOT_ENTRIES.map((e) => ({
            ...e,
            // R2-10: `␣TR` answers delegated child questions while any wait.
            ...(e.keys === "TR" && delegatedCount > 0
              ? { label: `Run Configuration · ${String(delegatedCount)} delegated questions`, attention: true }
              : {}),
            run: e.action ? () => onSelect(e.action ?? "") : undefined,
          })),
        ];

  // R3-15: inside a group (`␣T`, `␣W`, …) only that layer's slots are listed.
  const layer = inApprovalGroup ? "" : group.toUpperCase();
  const layerEntries = layer ? entries.filter((e) => e.keys.startsWith(layer) && e.keys.length > layer.length) : [];
  const shown = layerEntries.length > 0 ? layerEntries : entries;
  const prefix = inApprovalGroup ? "␣A" : layerEntries.length > 0 ? `␣${layer}` : "␣";
  // L72: a press outside the which-key panel dismisses it. `onMouseDown`, so
  // controls that stop click propagation (ChromeAction, PromptChip) still count.
  return (
    <ClickAwayListener mouseEvent="onMouseDown" onClickAway={onClose}>
    <Surface
      variant="elevated"
      radius="panel"
      padding="sm"
      sx={{
        position: "absolute",
        ...place,
        width: `min(${uiSize(740)}, calc(100% - ${uiSize(24)}))`,
        zIndex: 35,
        borderColor: tokens.accent.softBorder,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <Stack gap="xs">
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
            {/* L20/L48: the armed leader is its active keycap, never a word pill. */}
            <Keycap keys={prefix} size="xs" state="active" />
            <Text role="caption" tone="secondary" truncate>
              {inApprovalGroup && approval
                ? `${approval.target === "banner" ? "Peek" : "Answer"}: ${approval.title}`
                : layerEntries.length > 0
                  ? "Press a key or click an entry"
                  : "Press a chord key or click an entry"}
            </Text>
            {prefix !== "␣" ? (
              <>
                <Keycap keys="⌫" size="xs" state="available" />
                <Text role="caption" tone="muted">
                  back
                </Text>
              </>
            ) : null}
          </Stack>
          <CloseAction subject="leader" onClick={onClose} />
        </Stack>
        <Box
          data-desktop-leader-layer={inApprovalGroup ? "a" : layerEntries.length > 0 ? layer.toLowerCase() : "root"}
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(168)}, 1fr))`,
            gap: uiSize(4),
          }}
        >
          {shown.map((entry) => {
            const rowSx = {
              // Fixed keycap column: every label starts on the same x.
              display: "grid",
              gridTemplateColumns: `${uiSize(44)} minmax(0, 1fr)`,
              alignItems: "center",
              justifyItems: "start",
              gap: uiSize(8),
              px: uiSize(8),
              py: uiSize(5),
              textAlign: "left",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${entry.attention ? tokens.tones.warning.border : tokens.border.subtle}`,
              justifyContent: "flex-start",
            } as const;
            const content = (
              <>
                {/* Full leader slot (`␣TR`, `␣AY`) so every entry reads as reachable. */}
                <Keycap keys={`${inApprovalGroup ? "␣A" : "␣"}${entry.keys}`} size="xs" state="active" />
                <Text role="caption" weight={UI_WEIGHT.medium} truncate sx={{ width: "100%" }}>
                  {entry.label}
                </Text>
              </>
            );
            return entry.run ? (
              <ButtonBase
                key={entry.keys}
                data-desktop-leader-entry={entry.keys}
                onClick={entry.run}
                sx={{
                  ...rowSx,
                  "&:hover": { bgcolor: tokens.accent.softBg, borderColor: tokens.accent.softBorder },
                }}
              >
                {content}
              </ButtonBase>
            ) : (
              // Reference rows (`␣1–9`) are not commands of their own (FOCUS.md
              // `data-shortcut-reference`): no click affordance.
              <Box key={entry.keys} data-desktop-leader-entry={entry.keys} data-shortcut-reference="" sx={rowSx}>
                {content}
              </Box>
            );
          })}
        </Box>
      </Stack>
    </Surface>
    </ClickAwayListener>
  );
}
