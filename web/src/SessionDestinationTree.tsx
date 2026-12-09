import { InputPickerSearchBar } from "./ui/workbench/InputPickerChrome";
import { useUiScale, UI_HIT_TARGET, EntityTooltipWidget, uiSize } from "./ui";
import { ContextTreeRow } from "./desktop/runConfig/ContextTreeRow";
import {
  memo, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { flushSync } from "react-dom";
import { inputPickerMotionKey, inputPickerMotionDelta } from "./desktop/commands/inputPickerNavigation";
import { ScrollEdges } from "@cowboy/app-shell";
import {
  Box,
  Chip,
  InputAdornment,
  List,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import {
  CheckBoxOutlineBlank,
  CheckBoxOutlined,
  ChevronRight,
  ExpandMore,
  FolderOpenOutlined,
  FolderOutlined,
  LabelOutlined,
  Search,
} from "@mui/icons-material";
import type { SessionMeta } from "./protocol";
import { buildSessionTree, displayedSessionOrder, type FolderRow } from "./sessionTree";
import { folderAncestors, sessionFolderLocation, type SessionFoldersValue } from "./sessionFolders";
import { sessionMachinePresentation } from "./sessionExecution";
import { sessionDisplayDirectory, sessionListProjectLabel } from "./sessionProject";
import { ProviderIcon } from "./ProviderIcon";
import { ReliableListItemButton } from "./ReliableListItemButton";
import { SessionMachineBadge } from "./SessionMachineBadge";
import { SessionRailStatus } from "./SessionRowTitle";
import { isImeKeyEvent } from "./imeKey";
import { desktopKeyIntent } from "./desktop/commands/keyIntent";
import { useDialogFocus } from "./useDialogInputFocus";
import { useSurfaceProfile } from "./surface/SurfaceProfile";
import { HintTooltip } from "./HintTooltip";
import { AccountBadge } from "./AccountBadge";
import { sessionAccountIdentity } from "./accountIdentity";
import { type SubscriptionSnapshot, useSubscriptionAccounts } from "./subscriptionAccounts";

// Geometry follows the Sessions sidebar (App.tsx SessionList) so a picker
// reads as the same tree: rows indent by MARGIN, one step clears the parent
// chevron's centre, and a hairline guide per ancestor sits under that
// chevron. Touch keeps a 28px chevron, fine pointers a 24px one; both centre
// 18px into the row, so the guide math is shared.
const FINE = "@media (pointer: fine) and (hover: hover)";
const INDENT_STEP = 22;
const GUIDE_X = 18;
const ROW_PL = { touch: 4, fine: 6 } as const;
const CHEVRON = { touch: 28, fine: 24 } as const;
const PREFIX_TIMEOUT_MS = 1200;

// Keep the scroll height independent of which rows are mounted. Disjoint
// ranges pin a roving tab stop without mounting the intervening rows.
export function pickerWindow(
  offsets: readonly number[],
  top: number,
  height: number,
  pinned: number,
) {
  const count = offsets.length - 1;
  // Short lists already fit our bounded render budget; keep their DOM stable.
  if (count <= 40) return Array.from({ length: count }, (_, index) => index);
  const first = offsets.findIndex((end, i) => i > 0 && end > top) - 1;
  const start = first < 0 ? Math.max(0, count - 1) : first;
  let end = start;
  while (end < count && offsets[end]! < top + height) end++;
  const indices = new Set<number>();
  for (let i = Math.max(0, start - 8); i < Math.min(count, Math.max(end, start + 12) + 8); i++)
    indices.add(i);
  if (pinned >= 0 && pinned < count) indices.add(pinned);
  return [...indices].sort((a, b) => a - b);
}

export function pickerMotionIndex(targets: readonly number[], from: number, delta: number) {
  const index = targets.indexOf(from);
  return targets[Math.max(0, Math.min(targets.length - 1, index + delta))];
}

function scrollParent(list: HTMLElement): HTMLElement {
  let parent = list.parentElement;
  while (parent) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    parent = parent.parentElement;
  }
  return (document.scrollingElement as HTMLElement) ?? list;
}

export function usePickerWindow(
  list: RefObject<HTMLUListElement | null>,
  offsets: readonly number[],
  pinned: number,
  header?: RefObject<HTMLElement | null>,
) {
  const [viewport, setViewport] = useState({ top: 0, height: 0 });
  const geometry = () => {
    const node = list.current;
    if (!node) return null;
    const scroller = scrollParent(node);
    const inset = header?.current?.offsetHeight ?? 0;
    const top =
      (scroller === document.scrollingElement
        ? 0
        : scroller.getBoundingClientRect().top + scroller.clientTop) +
      inset -
      node.getBoundingClientRect().top;
    return { scroller, top, height: Math.max(0, scroller.clientHeight - inset) };
  };
  const update = () => {
    const g = geometry();
    if (g)
      setViewport((old) =>
        old.top === g.top && old.height === g.height ? old : { top: g.top, height: g.height },
      );
  };
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const scroller = scrollParent(node);
    const scrollEvents = scroller === document.scrollingElement ? document : scroller;
    update();
    scrollEvents.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    observer?.observe(node);
    if (header?.current) observer?.observe(header.current);
    return () => {
      scrollEvents.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [list, header]);
  const reveal = (index: number) => {
    const g = geometry();
    if (!g || index < 0 || index >= offsets.length - 1) return;
    const start = offsets[index]!,
      end = offsets[index + 1]!;
    if (start < g.top) g.scroller.scrollTop += start - g.top;
    else if (end > g.top + g.height) g.scroller.scrollTop += end - g.top - g.height;
    update();
  };
  const reset = () => {
    const g = geometry();
    if (g && g.top > 0) g.scroller.scrollTop -= g.top;
    update();
  };
  return {
    indices: pickerWindow(offsets, Math.max(0, viewport.top), viewport.height || 480, pinned),
    reveal,
    reset,
    height: viewport.height,
  };
}

export function renderPickerWindow(
  offsets: readonly number[],
  indices: readonly number[],
  render: (index: number) => ReactNode,
): ReactNode[] {
  const result: ReactNode[] = [];
  let previous = 0;
  const gap = (end: number) => {
    if (end > previous)
      result.push(
        <li
          key={`gap:${previous}`}
          aria-hidden="true"
          style={{ height: offsets[end]! - offsets[previous]!, flexShrink: 0, listStyle: "none" }}
        />,
      );
  };
  for (const index of indices) {
    gap(index);
    result.push(render(index));
    previous = index + 1;
  }
  gap(offsets.length - 1);
  return result;
}

function destinationOffsets(rows: readonly { kind: string }[], fine: boolean, compactHeight?: number): number[] {
  const result = [0];
  for (const row of rows)
    result.push(result.at(-1)! + (compactHeight ?? (row.kind === "folder" ? (fine ? 36 : 48) : fine ? 48 : 56)));
  return result;
}

const destinationListSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  overflowAnchor: "none",
  "& [data-session-destination-row]": {
    ml: `calc(var(--row-depth) * ${INDENT_STEP}px)`,
    flexShrink: 0,
    "&::before": {
      content: '""',
      position: "absolute",
      top: "-2px",
      bottom: "-2px",
      left: `calc(var(--row-depth) * -${INDENT_STEP}px)`,
      width: `calc(var(--row-depth) * ${INDENT_STEP}px)`,
      pointerEvents: "none",
      backgroundImage: (theme) =>
        `linear-gradient(to right, transparent ${GUIDE_X}px, ${theme.palette.divider} ${GUIDE_X}px, ${theme.palette.divider} ${GUIDE_X + 1}px, transparent ${GUIDE_X + 1}px)`,
      backgroundSize: `${INDENT_STEP}px 100%`,
    },
  },
};

function initialFolds(
  folders: SessionFoldersValue, folderOf: ReadonlyMap<string, string | null>,
  initialFolder: string | null | undefined, currentId: string | null, selected?: ReadonlySet<string>,
) {
  const context = initialFolder !== undefined ? initialFolder : folderOf.get(currentId ?? "") ?? null;
  const open = new Set([context, ...folderAncestors(folders, context)]);
  for (const id of selected ?? []) {
    const folder = folderOf.get(id) ?? null;
    open.add(folder);
    for (const ancestor of folderAncestors(folders, folder)) open.add(ancestor);
  }
  return new Set(folders.folders.filter(folder => !open.has(folder.id)).map(folder => folder.id));
}

export interface SessionDestinationTreeState {
  /** The search field owns keys (Insert); list motions are inactive. */
  readonly searchFocused: boolean;
  /** `g` is pending its second key. */
  readonly prefixArmed: boolean;
}

/**
 * Pick a Session from the Sessions folder tree. Rows, order, folds and guides
 * mirror the sidebar; the source Session stays visible (disabled) so the
 * user keeps their bearings. Keyboard: J/K or arrows move, H/L fold or walk
 * the tree, gg/G jump, `/` searches, L/Enter chooses; `Esc` in search
 * returns to the list.
 *
 * With `selected` the tree is a multi-select: rows carry a checkbox and
 * L/Enter toggles the row through `onPick` without leaving the tree.
 */
export interface SessionDestinationTreeProps {
  compact?: boolean;
  sessions: readonly SessionMeta[];
  folders: SessionFoldersValue;
  order: readonly string[];
  /** Folder whose path starts open; defaults to the current Session's. */
  initialFolder?: string | null;
  /** The Session the item lives in today: shown, never selectable. */
  currentId?: string | null;
  busy?: boolean;
  onPick: (session: SessionMeta) => void;
  onStateChange?: (state: SessionDestinationTreeState) => void;
  listSx?: SxProps<Theme>;
  /** Multi-select: the chosen Session ids; rows toggle through `onPick`. */
  selected?: ReadonlySet<string>;
  /** Sessions this picker offers at all (default: every non-system one). */
  include?: (session: SessionMeta) => boolean;
  /** Shown but not choosable now, e.g. a selection limit was reached. */
  isDisabled?: (session: SessionMeta) => boolean;
  searchLabel?: string;
  treeLabel?: string;
  /** Optional pre-loaded subscription accounts snapshot (skips live network hook). */
  accounts?: SubscriptionSnapshot | null;
}

export function SessionDestinationTree({
  compact = false,
  sessions,
  folders,
  order,
  initialFolder,
  currentId = null,
  busy = false,
  onPick,
  onStateChange,
  listSx,
  selected,
  include,
  isDisabled,
  searchLabel = "Search destination Sessions",
  treeLabel = "Destination Sessions",
  accounts,
}: SessionDestinationTreeProps): React.JSX.Element {
  const multi = selected !== undefined;
  const desktop = useSurfaceProfile().kind === "desktop";
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const prefixTimer = useRef<number | null>(null);
  // Desktop opens in search (Insert): typing filters at once, `Esc` or `↓`
  // reaches the tree. Touch never raises the keyboard uninvited.
  useDialogFocus(() => (desktop ? searchRef.current : null), desktop);
  const [query, setQuery] = useState("");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [prefixArmed, setPrefixArmed] = useState(false);
  const eligible = useMemo(
    () =>
      displayedSessionOrder(
        sessions.filter((session) => !session.system && (include ? include(session) : true)),
      ),
    [sessions, include],
  );
  const full = useMemo(
    () => buildSessionTree(eligible, folders, new Set(), [], order),
    [eligible, folders, order],
  );
  const [collapsed, setCollapsed] = useState(() =>
    initialFolds(folders, full.folderOf, initialFolder, currentId, selected));
  useEffect(() => {
    onStateChange?.({ searchFocused, prefixArmed });
  }, [onStateChange, searchFocused, prefixArmed]);
  useEffect(
    () => () => {
      if (prefixTimer.current !== null) clearTimeout(prefixTimer.current);
    },
    [],
  );
  const needle = query.trim().toLocaleLowerCase();
  const matches = useMemo(
    () =>
      needle
        ? eligible.filter((session) =>
            `${session.title} ${sessionFolderLocation(
              folders,
              full.folderOf.get(session.id) ?? null,
            )} ${sessionListProjectLabel(session)} ${sessionMachinePresentation(session).label}`
              .toLocaleLowerCase()
              .includes(needle),
          )
        : eligible,
    [eligible, needle, folders, full],
  );
  const rows = useMemo(
    () =>
      buildSessionTree(
        needle ? matches : eligible,
        folders,
        needle ? new Set() : collapsed,
        [],
        order,
      ).rows.filter(
        (row) => row.kind === "session" || (row.kind === "folder" && row.sessionCount > 0),
      ),
    [needle, matches, eligible, folders, collapsed, order],
  );
  const choosable = matches.some((session) => session.id !== currentId);
  const unavailable = (session: SessionMeta): boolean =>
    session.id === currentId || (!selected?.has(session.id) && (isDisabled?.(session) ?? false));
  const rowId = (index: number): string | null => {
    const row = rows[index];
    return row?.kind === "folder"
      ? `folder:${row.folder.id}`
      : row?.kind === "session"
        ? `session:${row.session.id}`
        : null;
  };
  const targets = rows.flatMap((row, index) =>
    !busy && (row.kind === "folder" || (row.kind === "session" && !unavailable(row.session)))
      ? [index]
      : [],
  );
  const activeIndex = rows.findIndex((_, index) => rowId(index) === focusId);
  const tabStop = activeIndex >= 0 ? activeIndex : targets[0] ?? -1;
  const fine = useMediaQuery("(pointer: fine) and (hover: hover)", { noSsr: true });
  const scale = useUiScale();
  const offsets = useMemo(() => destinationOffsets(rows, fine, compact ? UI_HIT_TARGET.row * scale : undefined), [rows, fine, compact, scale]);
  const windowed = usePickerWindow(listRef, offsets, tabStop);
  const toggle = (id: string) =>
    setCollapsed((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const focusTarget = (index: number | undefined, keepSearch = false) => {
    if (index === undefined || index < 0) return;
    flushSync(() => {
      setFocusId(rowId(index));
      windowed.reveal(index);
    });
    if (!keepSearch)
      listRef.current
        ?.querySelector<HTMLElement>(`[data-session-destination-index="${index}"]`)
        ?.focus({ preventScroll: true });
  };
  const move = (delta: number, keepSearch = false, from = tabStop) =>
    focusTarget(pickerMotionIndex(targets, from, delta), keepSearch);
  const parentIndex = (from: number) => targets.findLast(index =>
    index < from && rows[index]!.depth < rows[from]!.depth);
  const walkHorizontal = (from: number, forward: boolean, choose: boolean, keepSearch = false) => {
    const row = rows[from];
    if (forward) {
      if (row?.kind === "session" && choose && !busy && !unavailable(row.session)) onPick(row.session);
      else if (row?.kind === "folder") {
        if (!row.expanded && !needle) toggle(row.folder.id);
        else if (rows[from + 1] && rows[from + 1]!.depth > row.depth) move(1, keepSearch, from);
      }
    } else if (row?.kind === "folder" && row.expanded && !needle) toggle(row.folder.id);
    else {
      const parent = parentIndex(from);
      if (parent !== undefined) focusTarget(parent, keepSearch);
      else return false;
    }
    return true;
  };
  const controlMotion = (event: React.KeyboardEvent, keepSearch: boolean, from = tabStop) => {
    const motion = inputPickerMotionKey(event.nativeEvent);
    if (!motion) return false;
    event.preventDefault();
    event.stopPropagation();
    if (motion === "h" || motion === "l") {
      if (!event.repeat && !walkHorizontal(from, motion === "l", true, keepSearch)) {
        if (query) { setQuery(""); windowed.reset(); searchRef.current?.focus(); }
        else if (keepSearch) focusTarget(from);
      }
    } else move(inputPickerMotionDelta(motion, Math.max(1, Math.floor(windowed.height / 88))), keepSearch, from);
    return true;
  };
  const clearPrefix = () => {
    if (prefixTimer.current !== null) clearTimeout(prefixTimer.current);
    prefixTimer.current = null;
    setPrefixArmed(false);
  };
  const onTreeKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (busy) return;
    const intent = desktopKeyIntent(event.nativeEvent);
    if (intent.owner !== "command") return;
    const rowIndex = Number(
      (event.target as HTMLElement).closest<HTMLElement>("[data-session-destination-index]")
        ?.dataset.sessionDestinationIndex,
    );
    if (!targets.includes(rowIndex)) return;
    if (controlMotion(event, false, rowIndex)) return;
    const key = intent.key;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (prefixArmed) {
      clearPrefix();
      if (key === "g" && !intent.modified) {
        handled();
        focusTarget(targets[0]);
        return;
      }
    }
    if (intent.modified) return;
    switch (key) {
      case "ArrowDown":
      case "j":
      case "ArrowUp":
      case "k": {
        handled();
        const delta = key === "ArrowDown" || key === "j" ? 1 : -1;
        move(delta, false, rowIndex);
        return;
      }
      case "PageDown":
      case "PageUp":
        handled();
        move(
          (key === "PageDown" ? 1 : -1) * Math.max(1, Math.floor(windowed.height / 44)),
          false,
          rowIndex,
        );
        return;
      case "Home":
        handled();
        focusTarget(targets[0]);
        return;
      case "End":
      case "G":
        handled();
        focusTarget(targets.at(-1));
        return;
      case "g":
        handled();
        setPrefixArmed(true);
        prefixTimer.current = globalThis.setTimeout(clearPrefix, PREFIX_TIMEOUT_MS);
        return;
      case "ArrowRight":
      case "l":
        handled();
        walkHorizontal(rowIndex, true, key === "l");
        return;
      case "ArrowLeft":
      case "h":
        handled();
        walkHorizontal(rowIndex, false, false);
        return;
      case "/":
        handled();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
    }
  };
  const searchProps = {
    inputRef: searchRef, value: query, placeholder: "Search sessions…",
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setQuery(event.target.value); windowed.reset(); },
    onFocus: () => { if (onStateChange) setSearchFocused(true); },
    onBlur: () => { if (onStateChange) setSearchFocused(false); },
    onKeyDown: (event: React.KeyboardEvent) => {
          if (busy || controlMotion(event, true) || isImeKeyEvent(event.nativeEvent)) return;
          if (event.key === "Escape" && desktop) {
            // Leave Insert for the tree; a second Esc closes the modal.
            event.preventDefault();
            event.stopPropagation();
            focusTarget(tabStop);
          } else if (event.key === "ArrowDown" || event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            focusTarget(targets.find(index => rows[index]?.kind === "session") ?? targets[0]);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            focusTarget(targets.at(-1));
          }
        },
  };
  return (
    <Stack sx={{ minHeight: 0, minWidth: 0, flex: 1 }}>
      {compact ? <InputPickerSearchBar {...searchProps} inputProps={{ "aria-label": searchLabel, enterKeyHint: "search" }} sx={{ mb: uiSize(4) }} /> : (
      <TextField {...searchProps} fullWidth size="small" data-desktop-keys="own"
        sx={{ mb: 1, flexShrink: 0 }}
        slotProps={{
          htmlInput: {
            "aria-label": searchLabel,
            enterKeyHint: "search",
          },
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <Search fontSize="small" />
              </InputAdornment>
            ),
          },
        }}
      />
      )}
      <Box
        sx={[
          // The caller decides who scrolls: Desktop gives this box a height,
          // touch sheets let their own body scroll it.
          { minHeight: 0, flex: 1 },
          ...(Array.isArray(listSx) ? listSx : listSx ? [listSx] : []),
        ]}
      >
        <List
          ref={listRef}
          role="tree"
          aria-label={treeLabel}
          aria-multiselectable={multi || undefined}
          disablePadding
          sx={destinationListSx}
          onKeyDownCapture={(event) => {
            if (desktopKeyIntent(event.nativeEvent).owner === "ime") event.stopPropagation();
          }}
          onKeyDown={onTreeKeyDown}
        >
          {renderPickerWindow(offsets, windowed.indices, (index) => {
            const row = rows[index]!;
            if (row.kind !== "session" && row.kind !== "folder") return null;
            const folder = row.kind === "folder";
            const id = rowId(index)!;
            const current = !folder && row.session.id === currentId;
            const blocked = !folder && unavailable(row.session);
            const checked = !folder && multi && selected.has(row.session.id);
            return (
              <HintTooltip
                key={id}
                title={
                  compact ? <EntityTooltipWidget title={folder ? row.folder.name : row.session.title || "Session"} subtitle={folder ? sessionFolderLocation(folders, row.folder.id) : sessionDisplayDirectory(row.session)} rows={folder ? [] : [ { label: "Route", value: sessionMachinePresentation(row.session).description }, { label: "Account", value: sessionAccountIdentity(accounts ?? undefined, row.session).label } ]} /> : folder
                    ? sessionFolderLocation(folders, row.folder.id)
                    : `${sessionFolderLocation(folders, row.folder)}\n${sessionDisplayDirectory(
                        row.session,
                      )}`
                }
              >
                <ReliableListItemButton
                  role="treeitem"
                  data-session-destination-row={id}
                  data-session-destination-index={index}
                  data-session-destination-folder={folder ? row.folder.id : undefined}
                  data-session-destination-session={!folder ? row.session.id : undefined}
                  data-session-destination-current={current ? "true" : undefined}
                  aria-level={row.depth + 1}
                  aria-expanded={folder ? row.expanded : undefined}
                  aria-current={current ? "true" : undefined}
                  aria-selected={!folder && multi ? checked : undefined}
                  aria-disabled={busy || blocked || undefined}
                  tabIndex={index === tabStop ? 0 : -1}
                  style={{ "--row-depth": row.depth, height: offsets[index + 1]! - offsets[index]! - (compact ? 0 : 4) } as React.CSSProperties}
                  onFocus={() => setFocusId(id)}
                  onActivate={() => {
                    if (busy || blocked) return;
                    if (folder) {
                      if (!needle) toggle(row.folder.id);
                    } else onPick(row.session);
                  }}
                  sx={{
                    position: "relative",
                    pl: `${String(ROW_PL.touch)}px`,
                    pr: 1,
                    my: "2px",
                    gap: 0.75,
                    minHeight: 0,
                    py: 0.5,
                    borderRadius: "10px",
                    ...(blocked && {
                      cursor: "default",
                      "&:hover": { bgcolor: "transparent" },
                    }),
                    ...(blocked && !current && { opacity: 0.55 }),
                    ...(busy && { opacity: 0.6, pointerEvents: "none" }),
                    [FINE]: { pl: ROW_PL.fine + "px", py: 0.25 },
                  }}
                >
                  {compact ? <ContextTreeRow row={row} checked={checked} accounts={accounts} /> : <>
                  <Box
                    component="span"
                    aria-hidden={folder || undefined}
                    sx={{
                      width: CHEVRON.touch,
                      flexShrink: 0,
                      display: "grid",
                      placeItems: "center",
                      color: "text.secondary",
                      [FINE]: { width: CHEVRON.fine },
                    }}
                  >
                    {folder ? (
                      row.expanded ? (
                        <ExpandMore sx={{ fontSize: "1.375rem" }} />
                      ) : (
                        <ChevronRight sx={{ fontSize: "1.375rem" }} />
                      )
                    ) : (
                      <SessionRailStatus session={row.session} />
                    )}
                  </Box>
                  {!folder &&
                    multi &&
                    (checked ? (
                      <CheckBoxOutlined color="primary" sx={{ flexShrink: 0 }} />
                    ) : (
                      <CheckBoxOutlineBlank color="action" sx={{ flexShrink: 0 }} />
                    ))}
                  {folder ? (
                    <FolderRowContent row={row} />
                  ) : (
                    <SessionRowContent
                      session={row.session}
                      current={current}
                      accounts={accounts}
                    />
                  )}</>}
                </ReliableListItemButton>
              </HintTooltip>
            );
          })}
        </List>
        <ScrollEdges />
        {!choosable && (
          <Typography role="status" color="text.secondary" sx={{ p: 2 }}>
            {needle ? "No matching Sessions" : "No other Sessions yet."}
          </Typography>
        )}
      </Box>
    </Stack>
  );
}

function FolderRowContent(
  { row }: { row: FolderRow },
): React.JSX.Element {
  const Icon = row.expanded ? FolderOpenOutlined : FolderOutlined;
  return (
    <Stack
      direction="row"
      spacing={0.75}
      alignItems="center"
      sx={{ minWidth: 0, flex: 1 }}
    >
      <Icon sx={{ flexShrink: 0, color: "text.secondary" }} />
      <Typography variant="body2" noWrap sx={{ minWidth: 0, fontWeight: 600 }}>
        {row.folder.name}
      </Typography>
      {row.folder.project && (
        <Chip
          size="small"
          variant="outlined"
          icon={<LabelOutlined sx={{ fontSize: "0.9rem !important" }} />}
          label={row.folder.project}
          sx={{
            height: "1.375rem",
            maxWidth: "8rem",
            fontSize: "0.75rem",
            flexShrink: 1,
            minWidth: 0,
            "& .MuiChip-label": {
              px: "0.5rem",
              overflow: "hidden",
              textOverflow: "ellipsis",
            },
          }}
        />
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
      >
        {row.sessionCount}
      </Typography>
    </Stack>
  );
}

function LiveSessionAccountBadge({ session }: { session: SessionMeta }): React.JSX.Element {
  const { data: accounts } = useSubscriptionAccounts();
  return <AccountBadge account={sessionAccountIdentity(accounts, session)} />;
}

const SessionRowContent = memo(function SessionRowContent(
  {
    session,
    current,
    accounts,
  }: {
    session: SessionMeta;
    current: boolean;
    accounts?: SubscriptionSnapshot | null | undefined;
  },
): React.JSX.Element {
  return (
    <Stack
      sx={{
        minWidth: 0,
        flex: 1,
        color: current ? "text.secondary" : undefined,
      }}
    >
      <Stack
        direction="row"
        spacing={0.75}
        alignItems="center"
        sx={{ minWidth: 0 }}
      >
        <ProviderIcon
          provider={session.provider}
          providerVersion={session.provider_version}
          providerDigest={session.provider_generation_digest}
          sx={{ flexShrink: 0 }}
        />
        <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
          {session.title || "Session"}
        </Typography>
        {current && (
          <Chip
            size="small"
            label="Current"
            sx={{
              height: "1.25rem",
              fontSize: "0.6875rem",
              flexShrink: 0,
              "& .MuiChip-label": { px: "0.5rem" },
            }}
          />
        )}
      </Stack>
      <Stack
        direction="row"
        spacing={0.75}
        alignItems="center"
        sx={{ minWidth: 0, maxWidth: "100%", color: "text.secondary" }}
      >
        <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>
          {sessionListProjectLabel(session)}
        </Typography>
        <SessionMachineBadge session={session} compact />
        {accounts !== undefined
          ? <AccountBadge account={sessionAccountIdentity(accounts ?? undefined, session)} />
          : <LiveSessionAccountBadge session={session} />}
      </Stack>
    </Stack>
  );
});
