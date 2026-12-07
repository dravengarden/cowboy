import { Box, ButtonBase, ClickAwayListener, Popper } from "@mui/material";
import { CheckRounded } from "@mui/icons-material";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  UI_CHIP_LABEL,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_VIEWPORT_MARGIN_PX,
  UI_WEIGHT,
  uiHitSlop,
  uiSize,
} from "../tokens/designTokens";
import { FirstLineGlyph } from "../primitives/FirstLineGlyph";
import { DropdownCaret } from "../primitives/DropdownCaret";
import { Keycap } from "../primitives/Keycap";
import { KeyClaim } from "../primitives/KeyClaim";
import { KeyScope } from "../primitives/KeyScope";
import { Divider, Surface, Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

const compactIconSx = {
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  fontSize: UI_ICON.sm,
  lineHeight: 0,
  "& .MuiSvgIcon-root": { fontSize: "inherit" },
} as const;

export interface ChoiceMenuOption<T extends string> {
  readonly id: T;
  readonly title: string;
  readonly detail?: string | undefined;
  /** Compact glyph shown in the trigger and the option row. */
  readonly icon?: ReactNode | undefined;
  /** Short label shown in the trigger next to the icon (e.g. `1+2`). */
  readonly short?: string | undefined;
  /**
   * Stable mnemonic key for unordered sets (`S` Session, `D` Draft). Ordered
   * sets omit it and get their position digit `1`–`9`.
   */
  readonly key?: string | undefined;
  /** Extra context on the option row (e.g. a relation badge). */
  readonly trailing?: ReactNode | undefined;
}

export interface ChoiceMenuAction {
  readonly id: string;
  readonly title: string;
  /** Single in-menu key (letter); also reachable as `<trigger chord><key>`. */
  readonly key: string;
  /** Global chord that runs the action without opening the menu, if any. */
  readonly chord?: string | undefined;
  readonly icon?: ReactNode | undefined;
  readonly active?: boolean | undefined;
}

export interface ChoiceMenuProps<T extends string> {
  /** Accessible name and menu heading, e.g. `Layout`. */
  label: string;
  options: readonly ChoiceMenuOption<T>[];
  /** Current choice. Omit for a command menu (no check marks, trigger shows `triggerIcon`). */
  value?: T | undefined;
  /** Command-menu trigger glyph (e.g. `+` for Create). */
  triggerIcon?: ReactNode | undefined;
  onChange: (next: T) => void;
  /** Leader chord that opens the menu, shown on the trigger (e.g. `␣WL`). */
  chord: string;
  /** Controlled open state so the app's leader handler can open it. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Secondary commands listed under the choices (e.g. Zen fullscreen). */
  actions?: readonly ChoiceMenuAction[] | undefined;
  onAction?: ((id: string) => void) | undefined;
  /**
   * Trigger emphasis: `neutral` chrome chip (default), `accent` for a chip that
   * names where input goes, `warning` for a held/pinned state.
   */
  tone?: "neutral" | "accent" | "warning" | undefined;
  /** State glyph drawn in the trigger after the label (e.g. a lock when pinned). */
  status?: ReactNode | undefined;
  /** Which trigger edge the menu aligns to. */
  align?: "start" | "end" | undefined;
  /**
   * `chip` (default) is a framed chrome control. `title` is a section title
   * that is also a switcher (the sidebar view): no frame at rest, heading
   * weight, caret and keycap kept — identity, not a peer of the actions.
   */
  appearance?: "chip" | "title" | undefined;
}

/**
 * Matrix's single-choice control for Desktop chrome (design language:
 * `web/src/desktop/FOCUS.md`, "Choice menus").
 *
 * - The trigger shows only the current choice plus the chord that opens it,
 *   so a five-way switch costs one chip of top-bar width.
 * - Inside the menu the FOCUS.md list grammar applies (`j/k`, `gg/G`,
 *   `l`/`Enter` apply, `h`/`Esc` close); each option also owns a stable key
 *   (`1`–`9` for ordered sets) and action rows answer their letter.
 *   The first row is highlighted on open; the current choice carries a check.
 * - Because digits pick directly, `chord + digit` (e.g. `␣WL3`) is the
 *   muscle-memory path that never needs to look at the menu.
 */
/** How long the first `g` of `gg` waits for the second (Vim `timeoutlen`). */
const G_TIMEOUT_MS = 1000;

/** Keys that only modify the next press (`⇧` before `G`): they are not a press of their own. */
const MODIFIER_ONLY_KEYS: ReadonlySet<string> = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "CapsLock",
  "AltGraph",
  "Fn",
  "OS",
]);

/** What one key does in an open `ChoiceMenu`. */
export type ChoiceMenuIntent =
  | { readonly kind: "choose"; readonly index: number }
  | { readonly kind: "close" }
  | { readonly kind: "move"; readonly to: "next" | "prev" | "first" | "last" }
  | { readonly kind: "pending-g" }
  | { readonly kind: "none" };

/**
 * The menu's key grammar (FOCUS.md list grammar plus row keys). A key an
 * option or action shows on its row runs that row first — `H` Recovery
 * history beats `h` close — so the key on a row is always the key that runs it.
 */
export function choiceMenuIntent(
  key: string,
  ctx: {
    readonly optionKeys: readonly (string | undefined)[];
    readonly actionKeys: readonly string[];
    readonly cursor: number;
    readonly gArmed: boolean;
  },
): ChoiceMenuIntent {
  const lower = key.length === 1 ? key.toLowerCase() : key;
  const mnemonics = ctx.optionKeys.some((k) => k);
  const optionIndex = mnemonics ? ctx.optionKeys.findIndex((k) => k?.toLowerCase() === lower) : -1;
  if (optionIndex >= 0) return { kind: "choose", index: optionIndex };
  const actionIndex = ctx.actionKeys.findIndex((k) => k.toLowerCase() === lower);
  if (actionIndex >= 0) return { kind: "choose", index: ctx.optionKeys.length + actionIndex };
  if (!mnemonics && /^[1-9]$/.test(key) && Number(key) <= ctx.optionKeys.length)
    return { kind: "choose", index: Number(key) - 1 };
  if (key === "Escape" || key === "h") return { kind: "close" };
  if (key === "j" || key === "ArrowDown") return { kind: "move", to: "next" };
  if (key === "k" || key === "ArrowUp") return { kind: "move", to: "prev" };
  if (key === "G" || key === "End") return { kind: "move", to: "last" };
  if (key === "Home") return { kind: "move", to: "first" };
  if (key === "g") return ctx.gArmed ? { kind: "move", to: "first" } : { kind: "pending-g" };
  if (key === "Enter" || key === "l") return { kind: "choose", index: ctx.cursor };
  return { kind: "none" };
}

/** The list-grammar letters the menu claims: those no row owns as its key. */
function choiceMenuGrammarClaims(
  options: readonly { readonly key?: string | undefined }[],
  actions: readonly { readonly key: string }[],
): string[] {
  const owned = new Set(
    [...options.map((o) => o.key ?? ""), ...actions.map((a) => a.key)]
      .filter((k) => k.length > 0)
      .map((k) => k.toLowerCase()),
  );
  return ["h", "l", "j", "k"].filter((k) => !owned.has(k));
}

/**
 * While open, the menu owns every bare key (R2-04): nothing leaks to the page
 * behind it (Space must not arm the leader, `x` must not trash a row). Moves
 * repeat; picks and closing never fire twice from a held key; a lone `g`
 * expires after `G_TIMEOUT_MS` and on close.
 */
function useChoiceMenuKeys<T extends string>({
  open,
  cursor,
  setCursor,
  options,
  actions,
  onChange,
  onOpenChange,
  onAction,
}: {
  open: boolean;
  cursor: number;
  setCursor: React.Dispatch<React.SetStateAction<number>>;
  options: readonly ChoiceMenuOption<T>[];
  actions: readonly ChoiceMenuAction[];
  onChange: (next: T) => void;
  onOpenChange: (open: boolean) => void;
  onAction?: ((id: string) => void) | undefined;
}): void {
  /** Time of a pending first `g` of `gg`; `null` when none is pending. */
  const pendingG = useRef<number | null>(null);
  useEffect(() => {
    if (open) setCursor(0);
    pendingG.current = null;
  }, [open, setCursor]);
  useEffect(() => {
    if (!open) return;
    const rowCount = options.length + actions.length;
    const choose = (index: number): void => {
      const option = options[index];
      const action = actions[index - options.length];
      if (option) onChange(option.id);
      else if (action) onAction?.(action.id);
      else return;
      onOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      // Tab keeps moving focus; every other bare key belongs to the open menu.
      if (event.key === "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      // A bare modifier (⇧ on the way to `G`) neither acts nor breaks a
      // pending `g`; a held `g` auto-repeating is not `gg` (D-01).
      if (MODIFIER_ONLY_KEYS.has(event.key)) return;
      if (event.repeat && event.key === "g") return;
      const now = event.timeStamp || Date.now();
      const gArmed = pendingG.current !== null && now - pendingG.current <= G_TIMEOUT_MS;
      pendingG.current = null;
      const intent = choiceMenuIntent(event.key, {
        optionKeys: options.map((o) => o.key),
        actionKeys: actions.map((a) => a.key),
        cursor,
        gArmed,
      });
      if (intent.kind === "pending-g") pendingG.current = now;
      else if (intent.kind === "move") {
        setCursor((c) =>
          intent.to === "next"
            ? Math.min(rowCount - 1, c + 1)
            : intent.to === "prev"
              ? Math.max(0, c - 1)
              : intent.to === "first"
                ? 0
                : rowCount - 1,
        );
      } else if (event.repeat) return;
      else if (intent.kind === "choose") choose(intent.index);
      else if (intent.kind === "close") onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, cursor, setCursor, options, actions, onChange, onOpenChange, onAction]);
}

export function ChoiceMenu<T extends string>({
  label,
  options,
  value,
  onChange,
  chord,
  open,
  onOpenChange,
  actions = [],
  onAction,
  tone = "neutral",
  status,
  triggerIcon,
  align = "end",
  appearance = "chip",
}: ChoiceMenuProps<T>): React.JSX.Element {
  const tokens = useUiTokens();
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [cursor, setCursor] = useState(0);
  const current =
    value === undefined ? undefined : (options.find((option) => option.id === value) ?? options[0]);
  // Ordered sets pick by position digit `1`–`9`; a 10th row has no key.
  const keyOf = (index: number): string =>
    options[index]?.key ?? (index < 9 ? String(index + 1) : "");
  const mnemonics = options.some((o) => o.key);
  const grammarClaims = choiceMenuGrammarClaims(options, actions);
  useChoiceMenuKeys({
    open,
    cursor,
    setCursor,
    options,
    actions,
    onChange,
    onOpenChange,
    onAction,
  });

  return (
    <>
      <ChoiceMenuTrigger
        {...{
          anchorRef,
          label,
          tone,
          current,
          chord,
          open,
          onOpenChange,
          appearance,

          tokens,
          triggerIcon,
          status,
        }}
      />
      <Popper
        open={open}
        anchorEl={anchorRef.current}
        placement={align === "start" ? "bottom-start" : "bottom-end"}
        sx={{ zIndex: 60 }}
      >
        <ClickAwayListener
          // L72: a press outside closes (not the later click), and a press on
          // the trigger is left to the trigger, which toggles it shut.
          mouseEvent="onMouseDown"
          touchEvent="onTouchStart"
          onClickAway={(event) => {
            if (anchorRef.current?.contains(event.target as Node)) return;
            onOpenChange(false);
          }}
        >
          <Box
            role="menu"
            aria-label={label}
            // The open menu owns the keyboard (R2-04): page key routing stands down.
            data-ui-exclusive-layer=""
            data-ui-choice-menu-popup={label}
            sx={{ mt: uiSize(6) }}
          >
            {/* The open menu is the focused region and owns its list keys. It
                is a layer of its own: a parent modal's footer claim hint
                (`Esc · stop filter`) never describes the menu's Esc (R3-07). */}
            <KeyScope focused>
              <KeyClaim keys={["Esc", "↵", ...grammarClaims]} active layer>
                <Surface
                  variant="elevated"
                  radius="panel"
                  sx={{
                    width: uiSize(300),
                    // The menu never runs off a narrow window (L50).
                    maxWidth: `calc(100vw - ${String(UI_VIEWPORT_MARGIN_PX)}px)`,
                    p: uiSize(6),
                    boxShadow: tokens.shadow.overlay,
                  }}
                >
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      px: uiSize(8),
                      pt: "2px",
                      pb: uiSize(6),
                    }}
                  >
                    <Text role="overline" tone="muted">
                      {label}
                    </Text>
                    {mnemonics ? null : (
                      <Keycap keys={`1–${String(Math.min(9, options.length))}`} size="xs" />
                    )}
                  </Box>
                  <ChoiceMenuRows
                    {...{
                      options,
                      actions,
                      cursor,
                      value,
                      setCursor,
                      onChange,
                      onOpenChange,
                      onAction,
                      keyOf,

                      tokens,
                    }}
                  />
                </Surface>
              </KeyClaim>
            </KeyScope>
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}

function ChoiceMenuRows<T extends string>({
  options,
  actions,
  cursor,
  value,
  setCursor,
  onChange,
  onOpenChange,
  onAction,
  keyOf,

  tokens,
}: Pick<ChoiceMenuProps<T>, "options" | "value" | "onChange" | "onOpenChange" | "onAction"> & {
  actions: readonly ChoiceMenuAction[];
  cursor: number;
  setCursor: (index: number) => void;
  keyOf: (index: number) => string;

  tokens: ReturnType<typeof useUiTokens>;
}) {
  const rowSx = (focused: boolean) => ({
    display: "flex",
    alignItems: "center",
    gap: uiSize(10),
    width: "100%",
    minHeight: uiSize(34),
    px: uiSize(8),
    borderRadius: `${String(UI_RADIUS.inset)}px`,
    textAlign: "left" as const,
    bgcolor: focused ? tokens.accent.softBg : "transparent",
    // A bare trailing icon shares the menu row's glyph step; nested badges keep their size.
    "& > .MuiSvgIcon-root": { fontSize: UI_ICON.sm },
    "&:hover": { bgcolor: focused ? tokens.accent.softBg : tokens.surface.hover },
  });

  return (
    <>
      {options.map((option, index) => {
        const focused = cursor === index;
        const selected = option.id === value;
        return (
          <ButtonBase
            key={option.id}
            role={value === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={value === undefined ? undefined : selected}
            onMouseEnter={() => setCursor(index)}
            onClick={() => {
              onChange(option.id);
              onOpenChange(false);
            }}
            sx={rowSx(focused)}
          >
            {/* Glyph and text block centre in the row together; the
                            glyph sits on the title line, not the row's top (D-07). */}
            <Box
              sx={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "flex-start",
                gap: uiSize(10),
              }}
            >
              <FirstLineGlyph
                sx={{
                  color: selected ? tokens.accent.fg : tokens.text.secondary,
                  // Keep alignment to the caption's first line.
                  "& .MuiSvgIcon-root": { fontSize: UI_ICON.sm },
                }}
              >
                {option.icon}
              </FirstLineGlyph>
              <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                <Text role="caption" weight={selected ? UI_WEIGHT.strong : UI_WEIGHT.medium}>
                  {option.title}
                </Text>
                {option.detail ? (
                  <Text role="micro" tone="muted">
                    {option.detail}
                  </Text>
                ) : null}
              </Box>
            </Box>
            {option.trailing}
            {selected ? (
              <CheckRounded sx={{ fontSize: UI_ICON.sm, color: tokens.accent.fg }} />
            ) : null}
            {keyOf(index) ? (
              <Keycap keys={keyOf(index)} size="xs" state={focused ? "active" : "available"} />
            ) : null}
          </ButtonBase>
        );
      })}
      {actions.length > 0 ? <Divider sx={{ my: uiSize(4) }} /> : null}
      {actions.map((action, actionIndex) => {
        const index = options.length + actionIndex;
        const focused = cursor === index;
        return (
          <ButtonBase
            key={action.id}
            role="menuitem"
            onMouseEnter={() => setCursor(index)}
            onClick={() => {
              onAction?.(action.id);
              onOpenChange(false);
            }}
            sx={rowSx(focused)}
          >
            <Box
              component="span"
              sx={{
                ...compactIconSx,
                color: action.active ? tokens.accent.fg : tokens.text.secondary,
              }}
            >
              {action.icon}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Text role="caption" weight={UI_WEIGHT.medium}>
                {action.title}
              </Text>
            </Box>
            {action.chord ? <Keycap keys={action.chord} size="xs" state="inactive" /> : null}
            <Keycap
              keys={action.key.toUpperCase()}
              size="xs"
              state={focused ? "active" : "available"}
            />
          </ButtonBase>
        );
      })}
    </>
  );
}

function ChoiceMenuTrigger<T extends string>({
  anchorRef,
  label,
  tone,
  current,
  chord,
  open,
  onOpenChange,
  appearance,

  tokens,
  triggerIcon,
  status,
}: Pick<
  ChoiceMenuProps<T>,
  "label" | "chord" | "open" | "onOpenChange" | "triggerIcon" | "status"
> & {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  tone: NonNullable<ChoiceMenuProps<T>["tone"]>;
  appearance: NonNullable<ChoiceMenuProps<T>["appearance"]>;
  current: ChoiceMenuOption<T> | undefined;

  tokens: ReturnType<typeof useUiTokens>;
}) {
  const triggerBg =
    tone === "warning"
      ? tokens.tones.warning.bg
      : tone === "accent" || open
        ? tokens.accent.softBg
        : tokens.surface.panel;
  const triggerBorder =
    tone === "warning"
      ? tokens.tones.warning.border
      : tone === "accent" || open
        ? tokens.accent.softBorder
        : tokens.border.subtle;
  const triggerFg =
    tone === "warning"
      ? tokens.tones.warning.fg
      : tone === "accent"
        ? tokens.accent.fg
        : tokens.text.secondary;
  const icon = current ? (appearance === "title" ? undefined : current.icon) : triggerIcon;

  return (
    <ButtonBase
      ref={anchorRef}
      data-ui-choice-menu={label}
      // ChromeGroup flattens only a resting neutral chip; open or toned
      // triggers keep their fill (R3-17).
      data-ui-choice-tone={tone}
      aria-label={current ? `${label}: ${current.title} (${chord})` : `${label} (${chord})`}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => onOpenChange(!open)}
      data-ui-choice-appearance={appearance}
      sx={{
        height: uiSize(24),
        // L36: hit as a 28px target without growing the 24px chip.
        ...uiHitSlop(24),
        fontFamily: UI_FONT_FAMILY.ui,
        pl: appearance === "title" ? uiSize(4) : uiSize(6),
        pr: uiSize(3),
        gap: uiSize(5),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        maxWidth: "100%",
        border: `1px solid ${appearance === "title" ? "transparent" : triggerBorder}`,
        bgcolor: appearance === "title" ? (open ? tokens.surface.hover : "transparent") : triggerBg,
        color: triggerFg,
        "&:hover":
          appearance === "title"
            ? { bgcolor: tokens.surface.hover }
            : {
                borderColor: tone === "neutral" ? tokens.border.strong : triggerBorder,
              },
      }}
    >
      {/* A title names its view in words; the view icons stay in the menu. */}
      {icon ? (
        <Box component="span" sx={compactIconSx}>
          {icon}
        </Box>
      ) : null}
      {current?.short ? (
        <Box
          component="span"
          sx={{
            fontFamily:
              tone === "neutral" && /^[0-9×x+]+$/.test(current.short)
                ? UI_FONT_FAMILY.mono
                : UI_FONT_FAMILY.ui,
            // A chip label is exactly ChromeAction's label, in every tone.
            fontSize: appearance === "title" ? UI_TYPE.base : UI_CHIP_LABEL.fontSize,
            fontWeight: appearance === "title" ? UI_WEIGHT.heading : UI_CHIP_LABEL.fontWeight,
            color: tone === "neutral" ? tokens.text.primary : "inherit",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {current.short}
        </Box>
      ) : null}
      {status ? (
        <Box component="span" sx={compactIconSx}>
          {status}
        </Box>
      ) : null}
      {/* L68: every trigger that drops a list down in place carries the caret
            (choice menus, command menus, the view title alike); › is for
            controls that open a modal. The caret sits before the keycap. */}
      <DropdownCaret open={open} />
      <Keycap keys={chord} size="xs" state={open ? "active" : "available"} />
    </ButtonBase>
  );
}
