import { Box, ButtonBase, ClickAwayListener, Popper } from "@mui/material";
import { CheckRounded } from "@mui/icons-material";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { UI_CHIP_LABEL, UI_FONT_FAMILY, UI_RADIUS, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { FirstLineGlyph } from "../primitives/FirstLineGlyph";
import { DropdownCaret } from "../primitives/DropdownCaret";
import { Keycap } from "../primitives/Keycap";
import { KeyClaim } from "../primitives/KeyClaim";
import { KeyScope } from "../primitives/KeyScope";
import { Divider, Surface, Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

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
 * Cowboy's single-choice control for Desktop chrome (design language:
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
  const pendingG = useRef(false);
  const rowCount = options.length + actions.length;
  const current =
    value === undefined ? undefined : (options.find((option) => option.id === value) ?? options[0]);
  const keyOf = (index: number): string => options[index]?.key ?? String(index + 1);

  useEffect(() => {
    if (open) setCursor(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const choose = (index: number): void => {
      const option = options[index];
      if (option) {
        onChange(option.id);
        onOpenChange(false);
        return;
      }
      const action = actions[index - options.length];
      if (action) {
        onAction?.(action.id);
        onOpenChange(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      // An open menu owns the keyboard: Space must not arm the leader behind it.
      if (key === " ") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (key !== "g") pendingG.current = false;
      let handled = true;
      if (key === "Escape" || key === "h") onOpenChange(false);
      else if (key === "j" || key === "ArrowDown") setCursor((c) => Math.min(rowCount - 1, c + 1));
      else if (key === "k" || key === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
      else if (key === "G" || key === "End") setCursor(rowCount - 1);
      else if (key === "Home") setCursor(0);
      else if (key === "g") {
        if (pendingG.current) setCursor(0);
        pendingG.current = !pendingG.current;
      } else if (key === "Enter" || key === "l") choose(cursor);
      else if (
        options.some((o) => o.key) &&
        options.findIndex((o) => o.key?.toLowerCase() === key.toLowerCase()) >= 0
      )
        choose(options.findIndex((o) => o.key?.toLowerCase() === key.toLowerCase()));
      else if (!options.some((o) => o.key) && /^[1-9]$/.test(key) && Number(key) <= options.length)
        choose(Number(key) - 1);
      else {
        const actionIndex = actions.findIndex(
          (action) => action.key.toLowerCase() === key.toLowerCase(),
        );
        if (actionIndex >= 0) choose(options.length + actionIndex);
        else handled = false;
      }
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, cursor, rowCount, options, actions, onChange, onOpenChange, onAction]);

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
    "&:hover": { bgcolor: focused ? tokens.accent.softBg : tokens.surface.hover },
  });

  return (
    <>
      <ButtonBase
        ref={anchorRef}
        data-ui-choice-menu={label}
        aria-label={current ? `${label}: ${current.title} (${chord})` : `${label} (${chord})`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        data-ui-choice-appearance={appearance}
        sx={{
          height: uiSize(24),
          fontFamily: UI_FONT_FAMILY.ui,
          pl: appearance === "title" ? uiSize(4) : uiSize(6),
          pr: uiSize(3),
          gap: uiSize(5),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          maxWidth: "100%",
          border: `1px solid ${appearance === "title" ? "transparent" : triggerBorder}`,
          bgcolor:
            appearance === "title" ? (open ? tokens.surface.hover : "transparent") : triggerBg,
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
        {current ? (appearance === "title" ? null : current.icon) : triggerIcon}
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
        {status}
        {/* L68: every trigger that drops a list down in place carries the caret
            (choice menus, command menus, the view title alike); › is for
            controls that open a modal. The caret sits before the keycap. */}
        <DropdownCaret open={open} />
        <Keycap keys={chord} size="xs" state={open ? "active" : "available"} />
      </ButtonBase>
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
          <Box role="menu" aria-label={label} sx={{ mt: uiSize(6) }}>
            {/* The open menu is the focused region and owns its list keys. */}
            <KeyScope focused>
              <KeyClaim keys={["Esc", "↵", "h", "l", "j", "k"]} active>
                <Surface
                  variant="elevated"
                  radius="panel"
                  sx={{ width: uiSize(300), p: uiSize(6), boxShadow: tokens.shadow.overlay }}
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
                    {options.some((o) => o.key) ? null : (
                      <Keycap
                        keys={`1–${String(Math.min(9, options.length))}`}
                        size="xs"
                      />
                    )}
                  </Box>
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
                        <FirstLineGlyph
                          linePx={11.5}
                          lineHeight={1.48}
                          sx={{ color: selected ? tokens.accent.fg : tokens.text.secondary }}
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
                        {option.trailing}
                        {selected ? (
                          <CheckRounded sx={{ fontSize: uiSize(13.5), color: tokens.accent.fg }} />
                        ) : null}
                        <Keycap
                          keys={keyOf(index)}
                          size="xs"
                          state={focused ? "active" : "available"}
                        />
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
                          sx={{
                            display: "inline-flex",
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
                        {action.chord ? (
                          <Keycap keys={action.chord} size="xs" state="inactive" />
                        ) : null}
                        <Keycap
                          keys={action.key.toUpperCase()}
                          size="xs"
                          state={focused ? "active" : "available"}
                        />
                      </ButtonBase>
                    );
                  })}
                </Surface>
              </KeyClaim>
            </KeyScope>
          </Box>
        </ClickAwayListener>
      </Popper>
    </>
  );
}
