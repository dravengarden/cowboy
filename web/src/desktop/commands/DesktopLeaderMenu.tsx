import { cssTint, tokenVar } from "../../ui/themes/variables";
import { ScrollEdges } from "@cowboy/app-shell";
import { type ReactNode, useEffect, useReducer, useState } from "react";
import { Box, ButtonBase, Stack, Typography } from "@mui/material";
import { ShortcutKeycap } from "../../ShortcutKeycap";
import { HintTooltip } from "../../HintTooltip";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import {
  type DesktopCommand,
  desktopCommandInScope,
  desktopLeaderGroupAvailable,
  desktopLeaderGroupCommands,
  desktopSurfaceCommandOwnsKey,
  useDesktopCommands,
} from "./DesktopCommandProvider";
import { executeLeaderAction } from "./desktopLeaderKeydown";
import { useDesktopHints, useDesktopLeaderOptional } from "./leaderContext";
import { activateHint, isHintActionable, topmostModal } from "./hintTargets";
import {
  currentSessionJumpTargets,
  DESKTOP_SESSION_JUMP_EVENT,
  useSessionJumpTargets,
} from "./sessionJump";
import {
  DESKTOP_LEADER_GLYPH,
  DESKTOP_LEADER_GROUPS,
  desktopLeaderGroupKey,
  desktopLeaderKey,
  desktopLeaderLabel,
} from "./workspaceShortcuts";

/** which-key waits this long before painting, so a fluent `␣N` never flashes
 *  a panel; the on-screen slots light at once regardless. */
export const DESKTOP_LEADER_MENU_DELAY_MS = 180;

interface LeaderEntry {
  key: string;
  command: DesktopCommand;
  enabled: boolean;
}

function leaderSortKey(key: string): string {
  // Letters first in alphabetical order, then punctuation, Space last.
  if (key === " ") return "~~";
  return /^[a-z]$/.test(key) ? `a${key}` : `b${key}`;
}

/**
 * The which-key panel (FOCUS.md "Leader"). It is a live legend of the armed
 * leader: every entry is a key that runs now in the current focus, grouped
 * by command group with the focused surface's own actions first. Entries are
 * also clickable, so the panel doubles as a pointer menu.
 */
export function DesktopLeaderMenu(): React.JSX.Element | null {
  const leader = useDesktopLeaderOptional();
  const armed = leader?.armed === true;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!armed) {
      setVisible(false);
      return undefined;
    }
    const timer = globalThis.setTimeout(() => setVisible(true), DESKTOP_LEADER_MENU_DELAY_MS);
    return () => globalThis.clearTimeout(timer);
  }, [armed]);
  if (!leader || !armed || !visible) return null;
  // Move pick draws its own legend in the Sessions sidebar.
  if (leader.layer === "move") return null;
  return <DesktopLeaderMenuContent leader={leader} />;
}

function computeLeaderGroups(
  commands: readonly DesktopCommand[],
  layer: string,
  focusedPane: ReturnType<typeof useDesktopWorkspace>["focusedPane"],
  focusedRegion: ReturnType<typeof useDesktopWorkspace>["focusedRegion"],
  openGroup: (layer: `group:${string}`) => void,
): Map<string, LeaderEntry[]> {
  const sessionsLayer = layer === "sessions";
  const modalLayer = layer === "modal";
  const groupKey = layer.startsWith("group:") ? layer.slice("group:".length) : null;
  const entries: LeaderEntry[] = [];
  if (groupKey !== null) {
    for (const [key, name] of Object.entries(DESKTOP_LEADER_GROUPS)) {
      if (
        key.length !== groupKey.length + 1 ||
        !key.startsWith(groupKey) ||
        !desktopLeaderGroupAvailable(commands, key, focusedPane, focusedRegion)
      )
        continue;
      entries.push({
        key: key.slice(-1),
        command: {
          id: `group.${key}`,
          title: `${name} …`,
          group: DESKTOP_LEADER_GROUPS[groupKey] ?? "Groups",
          run: () => openGroup(`group:${key}`),
        },
        enabled: true,
      });
    }
    for (const command of desktopLeaderGroupCommands(
      commands,
      groupKey,
      focusedPane,
      focusedRegion,
    )) {
      const path = desktopLeaderGroupKey(command)!;
      if (entries.some((entry) => entry.key === path.key)) continue;
      const enabled = command.when?.() !== false;
      if (!enabled && !command.disabledReason) continue;
      entries.push({
        key: path.key,
        command,
        enabled,
      });
    }
  } else if (!sessionsLayer && !modalLayer) {
    for (const [key, name] of Object.entries(DESKTOP_LEADER_GROUPS)) {
      if (key.length !== 1) continue;
      if (desktopSurfaceCommandOwnsKey(commands, key)) continue;
      if (!desktopLeaderGroupAvailable(commands, key, focusedPane, focusedRegion)) continue;
      entries.push({
        key,
        command: {
          id: `group.${key}`,
          title: `${name} …`,
          group: "Groups",
          run: () => openGroup(`group:${key}`),
        },
        enabled: true,
      });
    }
    const seen = new Set<string>(entries.map((entry) => entry.key));
    const candidates = new Map<string, DesktopCommand[]>();
    for (const command of commands) {
      const key = desktopLeaderKey(command);
      if (key === null || seen.has(key)) continue;
      if (!desktopCommandInScope(command, focusedPane, focusedRegion)) continue;
      candidates.set(key, [...(candidates.get(key) ?? []), command]);
    }
    for (const [key, list] of candidates) {
      const runnable = list.find((command) => command.when?.() !== false);
      const command = runnable ?? list.find((c) => !!c.regions || c.contextual === true);
      if (!command) continue;
      entries.push({ key, command, enabled: runnable !== undefined });
    }
  }
  const here = (entry: LeaderEntry): boolean =>
    groupKey === null && (!!entry.command.regions || entry.command.contextual === true);
  const scoped = entries.filter(here);
  const groups = new Map<string, LeaderEntry[]>();
  if (scoped.length > 0) groups.set("Here", scoped);
  for (const entry of entries) {
    if (here(entry)) continue;
    const name =
      groupKey === null
        ? entry.command.group
        : (DESKTOP_LEADER_GROUPS[groupKey] ?? entry.command.group);
    const group = groups.get(name) ?? [];
    group.push(entry);
    groups.set(name, group);
  }
  for (const group of groups.values()) {
    group.sort((left, right) => leaderSortKey(left.key).localeCompare(leaderSortKey(right.key)));
  }
  return groups;
}

function LeaderModalHints({
  hints,
  onClose,
}: {
  hints: ReturnType<typeof useDesktopHints>;
  onClose: () => void;
}): React.JSX.Element {
  const [, reflow] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    let frame = 0;
    const schedule = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reflow);
    };
    globalThis.addEventListener("scroll", schedule, true);
    globalThis.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      globalThis.removeEventListener("scroll", schedule, true);
      globalThis.removeEventListener("resize", schedule);
    };
  }, []);
  const modal = topmostModal();
  const visibleHints = hints.filter((hint) => isHintActionable(hint.element, modal));
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(11rem, 1fr))",
        columnGap: 1,
      }}
    >
      {visibleHints.map((hint) => (
        <ButtonBase
          key={`${hint.label}:${hint.name}`}
          data-modal-leader-entry={hint.label}
          onClick={() => {
            const currentModal = topmostModal();
            onClose();
            if (isHintActionable(hint.element, currentModal)) {
              activateHint(hint.element);
            }
          }}
          sx={entrySx(false)}
        >
          <ShortcutKeycap keyLabel={hint.label} availability="active" accent />
          <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0, textAlign: "left" }}>
            {hint.name}
          </Typography>
        </ButtonBase>
      ))}
    </Box>
  );
}

function LeaderSessionsList({
  sessions,
  onClose,
}: {
  sessions: ReturnType<typeof useSessionJumpTargets>;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Stack spacing={0.25}>
      {sessions.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ px: 1, py: 0.5 }}>
          No sessions yet.
        </Typography>
      )}
      {sessions.map((target) => (
        <ButtonBase
          key={target.id}
          data-session-jump-entry={target.label}
          onClick={() => {
            onClose();
            document
              .querySelector<HTMLElement>("[data-desktop-region='sessions.list'] ul")
              ?.dispatchEvent(
                new CustomEvent(DESKTOP_SESSION_JUMP_EVENT, {
                  cancelable: true,
                  detail: { label: target.label },
                }),
              );
          }}
          sx={entrySx(target.current)}
        >
          <ShortcutKeycap keyLabel={target.label} availability="active" accent />
          <Box sx={{ minWidth: 0, flex: 1, textAlign: "left" }}>
            <Typography variant="body2" noWrap fontWeight={target.current ? 700 : 500}>
              {target.title}
            </Typography>
            {target.detail && (
              <Typography variant="caption" color="text.secondary" noWrap component="div">
                {target.detail}
              </Typography>
            )}
          </Box>
          {target.current && (
            <Typography variant="caption" color="primary.main">
              open
            </Typography>
          )}
        </ButtonBase>
      ))}
    </Stack>
  );
}

function DesktopLeaderMenuContent({
  leader,
}: {
  leader: NonNullable<ReturnType<typeof useDesktopLeaderOptional>>;
}): React.JSX.Element {
  const registry = useDesktopCommands();
  const workspace = useDesktopWorkspace();
  // Subscribe to target changes; only visible, unclipped labels are offered.
  useSessionJumpTargets();
  const sessions = currentSessionJumpTargets();
  const hints = useDesktopHints();

  const run = (command: DesktopCommand): void => {
    if (command.id.startsWith("group.")) {
      command.run();
      return;
    }
    if (
      registry.list().find((candidate) => candidate.id === command.id) !== command ||
      command.when?.() === false
    )
      return;
    leader.close();
    const path = command.sequence?.slice(1).join("");
    if (path) {
      leader.hit?.(path);
      executeLeaderAction(command, path);
    } else command.run();
  };
  const sessionsLayer = leader.layer === "sessions";
  const modalLayer = leader.layer === "modal";
  const groupKey = leader.layer.startsWith("group:") ? leader.layer.slice("group:".length) : null;
  const groups = computeLeaderGroups(
    registry.commands,
    leader.layer,
    workspace.focusedPane,
    workspace.focusedRegion,
    (next) => leader.open(next),
  );

  const viewGroups: DesktopLeaderMenuGroup[] = [...groups.entries()].map(([group, list]) => ({
    label: group,
    highlight: group === "Here",
    entries: list.map((entry) => ({
      key: entry.key,
      keyLabel: desktopLeaderLabel(entry.key).slice(DESKTOP_LEADER_GLYPH.length),
      title: entry.command.title,
      description: entry.command.description,
      enabled: entry.enabled,
      onRun: () => run(entry.command),
    })),
  }));

  return (
    <DesktopLeaderMenuView
      layer={leader.layer}
      ariaLabel={sessionsLayer ? "Switch session" : modalLayer ? "Dialog keys" : "Leader keys"}
      compact={sessionsLayer || modalLayer || groupKey !== null}
      badgeLabel={
        sessionsLayer
          ? desktopLeaderLabel(" ")
          : groupKey !== null
            ? desktopLeaderLabel(groupKey)
            : DESKTOP_LEADER_GLYPH
      }
      title={
        sessionsLayer
          ? "Switch session"
          : modalLayer
            ? "This dialog"
            : groupKey !== null
              ? (DESKTOP_LEADER_GROUPS[groupKey] ?? "Group")
              : "Leader"
      }
      hintText={sessionsLayer || groupKey !== null ? "⌫ back · Esc close" : "Esc close"}
      groups={modalLayer || sessionsLayer ? undefined : viewGroups}
      body={
        modalLayer ? (
          <LeaderModalHints hints={hints} onClose={leader.close} />
        ) : sessionsLayer ? (
          <LeaderSessionsList sessions={sessions} onClose={leader.close} />
        ) : undefined
      }
    />
  );
}

export interface DesktopLeaderMenuEntry {
  key: string;
  keyLabel: string;
  title: string;
  description?: string | undefined;
  enabled: boolean;
  onRun: () => void;
}

export interface DesktopLeaderMenuGroup {
  label: string;
  highlight?: boolean | undefined;
  entries: readonly DesktopLeaderMenuEntry[];
}

export function DesktopLeaderMenuView({
  layer = "root",
  ariaLabel = "Leader keys",
  compact = false,
  badgeLabel = DESKTOP_LEADER_GLYPH,
  title = "Leader",
  hintText = "Esc close",
  groups,
  body,
}: {
  layer?: string;
  ariaLabel?: string;
  compact?: boolean;
  badgeLabel?: string;
  title?: string;
  hintText?: string;
  groups?: readonly DesktopLeaderMenuGroup[] | undefined;
  body?: ReactNode | undefined;
}): React.JSX.Element {
  return (
    <Box
      data-desktop-leader-menu={layer}
      role="group"
      aria-label={ariaLabel}
      sx={{
        position: "fixed",
        right: 16,
        bottom: 44,
        zIndex: (theme) => theme.zIndex.modal + 2,
        width: compact ? "min(26rem, calc(100vw - 32px))" : "min(72rem, calc(100vw - 32px))",
        maxHeight: "min(50vh, 30rem)",
        overflow: "auto",
        p: 1.25,
        borderRadius: 2,
        border: 1,
        borderColor: "divider",
        bgcolor: cssTint(tokenVar("surface.panel"), 0.96),
        backdropFilter: "blur(16px)",
        boxShadow: 8,
        animation: "cowboyLeaderMenuIn 120ms ease-out",
        "@keyframes cowboyLeaderMenuIn": {
          from: { opacity: 0, transform: "translateY(6px)" },
          to: { opacity: 1, transform: "none" },
        },
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1, px: 0.5 }}>
        <ShortcutKeycap keyLabel={badgeLabel} availability="active" accent />
        <Typography variant="subtitle2" fontWeight={750}>
          {title}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption" color="text.secondary">
          {hintText}
        </Typography>
      </Stack>
      {body ?? (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(13rem, 1fr))",
            columnGap: 2,
            rowGap: 0.75,
          }}
        >
          {(groups ?? []).map((group) => (
            <Box key={group.label}>
              <Typography
                variant="overline"
                color={group.highlight ? "primary.main" : "text.secondary"}
                sx={{ px: 0.5, lineHeight: 1.6, display: "block" }}
              >
                {group.label}
              </Typography>
              {group.entries.map((entry) => (
                <HintTooltip
                  key={entry.key}
                  title={entry.enabled ? (entry.description ?? "") : ""}
                  placement="left"
                >
                  <ButtonBase
                    data-leader-entry={entry.key}
                    disabled={!entry.enabled}
                    onClick={entry.onRun}
                    sx={entrySx(false)}
                  >
                    <ShortcutKeycap
                      keyLabel={entry.keyLabel}
                      availability={entry.enabled ? "active" : "inactive"}
                      accent={entry.enabled}
                    />
                    <Typography
                      variant="body2"
                      noWrap
                      color={entry.enabled ? "text.primary" : "text.disabled"}
                      sx={{ flex: 1, minWidth: 0, textAlign: "left" }}
                    >
                      {entry.title}
                    </Typography>
                  </ButtonBase>
                </HintTooltip>
              ))}
            </Box>
          ))}
        </Box>
      )}
      <ScrollEdges />
    </Box>
  );
}

function entrySx(current: boolean): object {
  return {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 1,
    px: 0.75,
    py: 0.2,
    borderRadius: 1,
    justifyContent: "flex-start",
    bgcolor: current ? "action.selected" : "transparent",
    "&:hover": { bgcolor: "action.hover" },
  };
}
