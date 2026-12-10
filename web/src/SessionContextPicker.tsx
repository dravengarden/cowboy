import { Action, MicroBadge, Text, UI_RADIUS } from "./ui";
import { tokenVar } from "./ui/themes/variables";
import { desktopItemFocusBoxShadow } from "./desktop/DesktopEmbeddedControl";
import { useCallback, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Box,
  Button,
  Chip,
  IconButton,
  InputAdornment,
  List,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  AccountTreeOutlined,
  CheckBoxOutlineBlank,
  CheckBoxOutlined,
  ChevronRight,
  Close,
  Search,
} from "@mui/icons-material";
import { isManagedChild } from "./managedCalls";
import {
  useSessionContextPickerSessions,
  useSessionContextPickerWorkspace,
} from "./useSessionContextPickerStore";
import { useSubscriptionAccounts } from "./subscriptionAccounts";
import { sessionAccountIdentity } from "./accountIdentity";
import { useSurfaceProfile } from "./surface/SurfaceProfile";
import { Sheet } from "./Sheet";
import { ReliableListItemButton } from "./ReliableListItemButton";
import { useDialogFocus } from "./useDialogInputFocus";
import { isImeKeyEvent } from "./imeKey";
import type { SessionMeta } from "./protocol";
import {
  SessionDestinationTree,
  usePickerWindow,
  renderPickerWindow,
  pickerMotionIndex,
  type SessionDestinationTreeProps,
  type SessionDestinationTreeState,
} from "./SessionDestinationTree";
import { DesktopModal } from "./desktop/DesktopModal";
import { CreateContextSelectionField } from "./sessions/CreateSessionDesktopForm";
import type { DesktopShortcutGroup } from "./desktop/DesktopShortcutBar";
import { desktopScrollbarSx } from "./desktop/desktopScrollbar";
import { desktopImeOwnsKey } from "./desktop/commands/imeShortcut";
import {
  INPUT_PICKER_CLAIMS,
  redispatchInputPickerTreeKey,
} from "./desktop/commands/inputPickerNavigation";
import { useUiTokens } from "./ui/primitives/useUiTokens";
import { UI_ICON, UI_TYPE, uiSize } from "./ui/tokens/designTokens";
import {
  InputPickerFooter,
  inputPickerRowSx,
  inputPickerSearchBarSx,
} from "./ui/workbench/InputPickerChrome";

/** The Service accepts at most this many context sources. */
const CONTEXT_LIMIT = 32;

/** One selectable row per real session. Names are presentation, ids are the
 * references; the Service rechecks ownership on save, send and history reads. */
export function SessionContextPicker({
  value,
  onChange,
  disabled = false,
  exclude,
  inline = false,
  cockpit = false,
  maxSources = CONTEXT_LIMIT,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  exclude?: string | undefined;
  /** Desktop workbench: the tree sits in the page instead of a modal. */
  inline?: boolean;
  cockpit?: boolean;
  maxSources?: number;
}): React.JSX.Element {
  const { sessions, trashed } = useSessionContextPickerSessions();
  const { data: accounts } = useSubscriptionAccounts();
  const desktop = useSurfaceProfile().kind === "desktop";
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = useMemo(
    () => sessions.filter((session) =>
      !session.system && !session.closing && !isManagedChild(session) && session.id !== exclude),
    [sessions, exclude],
  );
  // A selected session stays named even when it can no longer be chosen,
  // such as an original already moved to Trash.
  const byId = new Map([...trashed, ...sessions].map((session) => [session.id, session]));
  // Keep rows stationary as the user selects them; only missing selections
  // need extra rows. Selection order remains in value, not the browsing list.
  const ids = [...new Set([...choices.map((session) => session.id), ...value])];
  const label = (id: string) => byId.get(id)?.title || id;
  const identityLabel = (id: string) => {
    const session = byId.get(id);
    return session
      ? `${label(id)} · ${sessionAccountIdentity(accounts, session).short}`
      : label(id);
  };
  const detail = (id: string) => {
    const session = byId.get(id);
    return session
      ? `${session.provider} · ${
          sessionAccountIdentity(accounts, session).short
        } · ${session.workspace_name || session.machine_id}`
      : "No longer available · remove from selection";
  };
  // A missing source must remain removable, even though it cannot be added.
  const unavailable = (id: string) => !value.includes(id) && (!byId.has(id) || value.length >= CONTEXT_LIMIT);
  if (!desktop) {
    const close = () => {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    return (
      <Stack
        spacing={1}
        data-context-picker
        onKeyDown={(event) => {
          if (!open) return;
          // Includes the portalled footer. Escape must never reach the parent
          // Settings sheet's window listener and dismiss both layers.
          if (isImeKeyEvent(event.nativeEvent)) event.stopPropagation();
          else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      >
        <SelectionField
          trigger={trigger}
          open={open}
          disabled={disabled}
          labels={value.map((id) => ({ id, label: identityLabel(id) }))}
          onOpen={() => setOpen(true)}
          onRemove={(id) => onChange(value.filter((other) => other !== id))}
        />
        {open && (
          <Sheet
            open
            forceSheet
            portal
            fill
            title="Select sessions"
            onClose={close}
            actions={
              <Button fullWidth variant="contained" onClick={close}>
                Done
              </Button>
            }
          >
            <MobileSessionChoices
              ids={ids}
              value={value}
              label={label}
              detail={detail}
              unavailable={unavailable}
              disabled={disabled}
              onChange={onChange}
              onClose={close}
            />
          </Sheet>
        )}
      </Stack>
    );
  }
  return (
    <DesktopContextPicker
      value={value}
      onChange={onChange}
      disabled={disabled}
      choices={choices}
      accounts={accounts ?? null}
      identityLabel={identityLabel}
      inline={inline}
      maxSources={maxSources}
      selectionField={cockpit ? CreateContextSelectionField : SelectionField}
    />
  );
}

/** Keeps the trigger named when chips replace its visible label. */
const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

/** One field: the selected sessions sit inside it, like the value of any
 *  input. The whole field opens the picker; only a chip's ✕ does something
 *  else, which is why the trigger lies behind the chips instead of around them. */
function SelectionField({
  trigger,
  open,
  disabled,
  labels,
  onOpen,
  onRemove,
}: {
  trigger?: React.Ref<HTMLButtonElement>;
  open: boolean;
  disabled: boolean;
  labels: { id: string; label: string }[];
  onOpen: () => void;
  onRemove: (id: string) => void;
}): React.JSX.Element {
  return (
    <Box
      sx={{
        position: "relative",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 0.75,
        minHeight: 48,
        boxSizing: "border-box",
        pl: 1,
        pr: 4.5,
        py: 0.75,
        minWidth: 0,
      }}
    >
      <Button
        ref={trigger ?? null}
        variant="outlined"
        disableFocusRipple
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onOpen}
        sx={{
          position: "absolute",
          inset: 0,
          justifyContent: "flex-start",
          textTransform: "none",
          color: "text.primary",
          borderColor: "divider",
          "&.Mui-focusVisible": {
            outline: "2px solid",
            outlineColor: "primary.main",
            outlineOffset: 2,
          },
        }}
      >
        <Box component="span" sx={labels.length > 0 ? visuallyHidden : {}}>
          Select sessions
        </Box>
      </Button>
      {labels.map(({ id, label }) => (
        <Chip
          key={id}
          size="small"
          label={label}
          disabled={disabled}
          onDelete={() => onRemove(id)}
          sx={{
            position: "relative",
            maxWidth: "100%",
            pointerEvents: "none",
            "& .MuiChip-deleteIcon": { pointerEvents: "auto" },
          }}
        />
      ))}
      <ChevronRight
        fontSize="small"
        sx={{
          position: "absolute",
          right: 12,
          top: "50%",
          transform: "translateY(-50%)",
          color: "text.secondary",
          pointerEvents: "none",
        }}
      />
    </Box>
  );
}

/** Preserve physical chrome keys under idle CJK input sources. The tree
 * itself owns logical navigation, including Control motions in search. */
function handleContextTreeMotion(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (desktopImeOwnsKey(event.nativeEvent)) {
    event.stopPropagation();
    return;
  }
  const target = event.target;
  if (target instanceof HTMLElement && target.closest("[data-session-destination-row]"))
    redispatchInputPickerTreeKey(event.nativeEvent, target);
}

function DesktopContextTree({
  inline = false,
  ...props
}: SessionDestinationTreeProps & { inline?: boolean }) {
  const tokens = useUiTokens();
  return (
    <Box
      data-context-choices
      data-desktop-keys="own"
      data-desktop-claims={INPUT_PICKER_CLAIMS}
      data-desktop-vim="off"
      onKeyDownCapture={handleContextTreeMotion}
      sx={{
        display: "flex",
        flexDirection: "column",
        ...(inline
          ? { height: `max(${uiSize(280)}, calc(100vh - ${uiSize(430)}))`, minHeight: 0 }
          : { height: "min(520px, calc(100vh - 260px))", minHeight: 240, px: 2.25, pt: 1.5 }),
        "& .MuiOutlinedInput-root": inputPickerSearchBarSx(tokens),
        // The shared search chrome owns the hairline; the legacy outlined
        // field must not paint a second border on focus.
        "& .MuiOutlinedInput-notchedOutline": { display: "none" },
        "& .MuiInputAdornment-root": {
          mr: 0,
          "& svg": { fontSize: UI_ICON.xs, color: tokens.text.muted },
        },
        "& .MuiOutlinedInput-input": { fontSize: UI_TYPE.base, py: uiSize(4) },
        ...(inline ? {
          "& .MuiOutlinedInput-root": { ...inputPickerSearchBarSx(tokens), height: uiSize(32) },
          "& [data-session-destination-row][role=treeitem]": { my: 0, py: 0, px: uiSize(4), gap: uiSize(4), ml: `calc(var(--row-depth) * ${uiSize(18)})`, "&::before": { display: "none" } },
          "& [data-session-destination-row][aria-selected='true']": { bgcolor: tokenVar("accent.bg") },
        } : {}),
        "& [data-session-destination-row]:not([aria-disabled='true'])": inputPickerRowSx(
          tokens,
          false,
        ),
        "& [data-session-destination-row][tabindex='0']:not([aria-disabled='true'])":
          inputPickerRowSx(tokens, true),
        ...(inline ? { "& [data-session-destination-row]:focus-visible": { boxShadow: desktopItemFocusBoxShadow }, "& [data-session-destination-row][aria-selected='true']:not([aria-disabled='true'])": { bgcolor: tokenVar("accent.bg") } } : {}),
      }}
    >
      <SessionDestinationTree {...props} compact={inline} />
      {inline && (
        <InputPickerFooter
          hints={[
            { keys: "⌃J/K", label: "Move" },
            { keys: "⌃H/L", label: "Up/Open" },
            { keys: "⌃D/U", label: "Half page" },
          ]}
        />
      )}
    </Box>
  );
}

function contextPickerShortcuts(state: SessionDestinationTreeState): DesktopShortcutGroup[] {
  const tree = state.searchFocused || state.prefixArmed ? "inactive" : "available";
  return [
    {
      label: "Navigate",
      slots: [
        {
          shortcut: state.searchFocused ? "Ctrl+J/K" : "J/K",
          label: "Move",
          availability: state.searchFocused ? "available" : tree,
        },
        {
          shortcut: state.searchFocused ? "Ctrl+H/L" : "H/L",
          label: "Fold/Open",
          availability: state.searchFocused ? "available" : tree,
        },
        { shortcut: "Ctrl+D/U", label: "Half page" },
      ],
    },
    {
      slots: [
        {
          shortcut: "Enter",
          label: state.searchFocused ? "To list" : "Toggle",
        },
        {
          shortcut: "/",
          label: "Search",
          availability: state.searchFocused ? "active" : tree,
        },
        {
          shortcut: "Esc",
          label: state.searchFocused ? "Leave search" : "Done",
        },
      ],
    },
  ];
}

/** Desktop: the same folder tree as the Sessions sidebar, as a keyboard-first
 * multi-select modal. The form shows the choices as removable chips; closing
 * keeps them in the form, which alone saves them. */
function DesktopContextPicker({
  value,
  onChange,
  disabled,
  choices,
  identityLabel,
  accounts,
  inline,
  maxSources,
  selectionField: Trigger,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
  choices: readonly SessionMeta[];
  identityLabel: (id: string) => string;
  accounts: NonNullable<SessionDestinationTreeProps["accounts"]> | null;
  inline: boolean;
  maxSources: number;
  selectionField: typeof SelectionField;
}): React.JSX.Element {
  const { sessions, folders, order } = useSessionContextPickerWorkspace();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SessionDestinationTreeState>({
    searchFocused: false,
    prefixArmed: false,
  });
  const onStateChange = useCallback((next: SessionDestinationTreeState) => setState(next), []);
  const offered = useMemo(() => new Set(choices.map((session) => session.id)), [choices]);
  const include = useCallback((session: SessionMeta) => offered.has(session.id), [offered]);
  const selected = useMemo(() => new Set(value), [value]);
  const full = value.length >= maxSources;
  const pick = (session: SessionMeta): void =>
    onChange(
      selected.has(session.id) ? value.filter((id) => id !== session.id) : [...value, session.id],
    );
  if (inline) {
    return (
      <Stack spacing={uiSize(4)} data-context-picker data-context-picker-inline>
        <Stack direction="row" alignItems="center" gap={uiSize(4)} title="Read with your next prompt, no reply until then">
          <Text role="overline" tone="muted">Link sessions</Text>
          <MicroBadge id="linked-count" label="Linked sessions" count={`${value.length}/${maxSources}`} tooltip={false} />
          <Box sx={{ flex: 1 }} />
          {value.length > 0 && <Action variant="ghost" disabled={disabled} onClick={() => onChange([])}>Clear</Action>}
        </Stack>
        {value.filter((id) => !sessions.some((session) => session.id === id) || !offered.has(id)).map((id) => (
          <Action key={id} variant="ghost" disabled={disabled} onClick={() => onChange(value.filter((other) => other !== id))}>Remove {identityLabel(id)}</Action>
        ))}
        <DesktopContextTree
          inline
          sessions={sessions}
          folders={folders}
          order={order}
          initialFolder={null}
          selected={selected}
          accounts={accounts}
          include={include}
          busy={disabled}
          isDisabled={() => full}
          searchLabel="Search context sessions"
          treeLabel="Context sessions"
          onPick={pick}
          listSx={{
            overflowY: "auto",
            pb: 0,
            border: `1px solid ${tokenVar("border.subtle")}`,
            borderRadius: `${UI_RADIUS.control}px`,
            ...desktopScrollbarSx,
          }}
        />
      </Stack>
    );
  }
  return (
    <Stack spacing={1} data-context-picker>
      <Trigger
        open={open}
        disabled={disabled}
        labels={value.map((id) => ({ id, label: identityLabel(id) }))}
        onOpen={() => setOpen(true)}
        onRemove={(id) => onChange(value.filter((other) => other !== id))}
      />
      {open && (
        <DesktopModal
          open
          onClose={() => setOpen(false)}
          title="Select sessions"
          description="The agent reads these sessions when it needs them."
          icon={<AccountTreeOutlined color="primary" />}
          width={720}
          shortcutGroups={contextPickerShortcuts(state)}
          footer={
            <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2.25, py: 1 }}>
              <Typography variant="caption" color="text.secondary" role="status" sx={{ flex: 1 }}>
                {value.length
                  ? `${value.length} of ${CONTEXT_LIMIT} selected`
                  : "Optional · choose sessions to read when needed"}
              </Typography>
              {value.length > 0 && (
                <Button size="small" onClick={() => onChange([])}>
                  Clear
                </Button>
              )}
              <Button
                size="small"
                variant="contained"
                disableElevation
                onClick={() => setOpen(false)}
              >
                Done
              </Button>
            </Stack>
          }
        >
          <DesktopContextTree
            sessions={sessions}
            folders={folders}
            order={order}
            initialFolder={null}
            selected={selected}
            accounts={accounts}
            include={include}
            isDisabled={() => full}
            searchLabel="Search context sessions"
            treeLabel="Context sessions"
            onPick={pick}
            onStateChange={onStateChange}
            listSx={{ overflowY: "auto", pb: 1, ...desktopScrollbarSx }}
          />
        </DesktopModal>
      )}
    </Stack>
  );
}

/** Touch starts with a browsable list, not a focused input. The portalled
 * sheet owns the single scroll area and keyboard inset; search stays at its
 * top and Done stays above the keyboard. Closing retains the form selection,
 * just like the Desktop multiselect; only the owning form saves it. */
export function MobileSessionChoices({
  ids,
  value,
  label,
  detail,
  unavailable,
  disabled,
  onChange,
  onClose,
}: {
  ids: string[];
  value: string[];
  label: (id: string) => string;
  detail: (id: string) => string;
  unavailable: (id: string) => boolean;
  disabled: boolean;
  onChange: (value: string[]) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useDialogFocus(() => panel.current, false);
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle
    ? ids.filter((id) => `${label(id)} ${detail(id)}`.toLocaleLowerCase().includes(needle))
    : ids;
  const header = useRef<HTMLDivElement>(null);
  const { targets, tabStop, offsets, windowed, focus, setFocusId } =
    useMobileChoiceWindow(list, header, matches, value, disabled, unavailable);
  return (
    <Box
      ref={panel}
      tabIndex={-1}
      data-context-choices
      sx={{ outline: "none", pb: 1 }}
      onKeyDown={(event) => {
        if (isImeKeyEvent(event.nativeEvent)) {
          event.stopPropagation();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (document.activeElement === search.current) panel.current?.focus();
          else onClose();
        }
      }}
    >
      <MobileChoiceSearch {...{ header, search, query, disabled }}
        setQuery={(next) => { setQuery(next); windowed.reset(); }}
        focusFirst={() => focus(targets[0])} count={value.length} clear={() => onChange([])}
      />
      <List
        ref={list}
        role="listbox"
        aria-label="Context sessions"
        aria-multiselectable
        disablePadding
        sx={{ display: "flex", flexDirection: "column", overflowAnchor: "none" }}
        onKeyDown={(event) => {
          if (isImeKeyEvent(event.nativeEvent)) return;
          const from = Number((event.target as HTMLElement).closest<HTMLElement>("[data-context-choice-index]")?.dataset.contextChoiceIndex);
          const next =
            event.key === "Home"
              ? targets[0]
              : event.key === "End"
                ? targets.at(-1)
                : event.key === "ArrowDown"
                  ? pickerMotionIndex(targets, from, 1)
                  : event.key === "ArrowUp"
                    ? pickerMotionIndex(targets, from, -1)
                    : undefined;
          if (next !== undefined) {
            event.preventDefault();
            focus(next);
          }
        }}
      >
        {renderPickerWindow(offsets, windowed.indices, (index) => {
          const id = matches[index]!;
          const selected = value.includes(id);
          return (
            <ReliableListItemButton
              key={id}
              role="option"
              tabIndex={index === tabStop ? 0 : -1}
              data-context-choice-index={index}
              onFocus={() => setFocusId(id)}
              aria-selected={selected}
              aria-posinset={index + 1}
              aria-setsize={matches.length}
              selected={selected}
              disabled={disabled || unavailable(id)}
              onPointerDown={(event) => {
                // Keep search and its keyboard stationary while picking more
                // than one result. The footer owns explicit keyboard dismissal.
                if (document.activeElement === search.current) {
                  event.preventDefault();
                }
              }}
              onActivate={() => {
                if (disabled || unavailable(id)) return;
                onChange(selected ? value.filter((value) => value !== id) : [...value, id]);
              }}
              sx={{
                height: 56,
                minHeight: 0,
                flexShrink: 0,
                borderRadius: 1.5,
                px: 1,
                gap: 1.5,
                my: "2px",
              }}
            >
              {selected ? (
                <CheckBoxOutlined color="primary" />
              ) : (
                <CheckBoxOutlineBlank color="action" />
              )}
              <Stack sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" noWrap title={label(id)}>
                  {label(id)}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap title={detail(id)}>
                  {detail(id)}
                </Typography>
              </Stack>
            </ReliableListItemButton>
          );
        })}
      </List>
      {!matches.length && (
        <Typography color="text.secondary" sx={{ py: 3 }} role="status">
          {needle ? "No matching sessions" : "No other sessions yet"}
        </Typography>
      )}
    </Box>
  );
}

function useMobileChoiceWindow(
  list: React.RefObject<HTMLUListElement | null>,
  header: React.RefObject<HTMLDivElement | null>,
  matches: string[], value: string[], disabled: boolean, unavailable: (id: string) => boolean,
) {
  const [focusId, setFocusId] = useState<string>();
  const targets = matches.flatMap((id, index) => (!disabled && !unavailable(id) ? [index] : []));
  const tabStop =
    targets.find((index) => matches[index] === focusId) ??
    targets.find((index) => value.includes(matches[index]!)) ??
    targets[0] ??
    -1;
  const offsets = useMemo(
    () => Array.from({ length: matches.length + 1 }, (_, index) => index * 60),
    [matches.length],
  );
  const windowed = usePickerWindow(list, offsets, tabStop, header);
  const focus = (index: number | undefined) => {
    if (index === undefined || index < 0) return;
    flushSync(() => {
      setFocusId(matches[index]);
      windowed.reveal(index);
    });
    list.current
      ?.querySelector<HTMLElement>(`[data-context-choice-index="${index}"]`)
      ?.focus({ preventScroll: true });
  };
  return { targets, tabStop, offsets, windowed, focus, setFocusId };
}

function MobileChoiceSearch({
  header, search, query, disabled, setQuery, focusFirst, count, clear,
}: {
  header: React.RefObject<HTMLDivElement | null>;
  search: React.RefObject<HTMLInputElement | null>;
  query: string; disabled: boolean; setQuery: (value: string) => void;
  focusFirst: () => void; count: number; clear: () => void;
}): React.JSX.Element {
  return (
    <Box
      ref={header}
      sx={{
        position: "sticky",
        top: 0,
        zIndex: 1,
        bgcolor: "background.paper",
        pt: 1,
      }}
    >
      <TextField
        inputRef={search}
        fullWidth
        value={query}
        placeholder="Search sessions"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (isImeKeyEvent(event.nativeEvent)) return;
          if (event.key === "Enter" || event.key === "ArrowDown") {
            event.preventDefault();
            focusFirst();
          }
        }}
        slotProps={{
          htmlInput: {
            "aria-label": "Search context sessions",
            enterKeyHint: "search",
          },
          input: {
            sx: { fontSize: "max(16px, 1rem)" },
            startAdornment: (
              <InputAdornment position="start">
                <Search fontSize="small" />
              </InputAdornment>
            ),
            endAdornment: query && (
              <InputAdornment position="end">
                <IconButton
                  aria-label="Clear search"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => setQuery("")}
                >
                  <Close fontSize="small" />
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
      />
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ minHeight: 44 }}
      >
        <Typography variant="caption" color="text.secondary" role="status">
          {count
            ? `${count} of ${CONTEXT_LIMIT} selected`
            : "Choose sessions to read when needed"}
        </Typography>
        {count > 0 && (
          <Button
            size="small"
            disabled={disabled}
            onPointerDown={(event) => event.preventDefault()}
            onClick={clear}
          >
            Clear
          </Button>
        )}
      </Stack>
    </Box>
  );
}
