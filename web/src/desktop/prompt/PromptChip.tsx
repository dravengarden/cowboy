import { Box, ButtonBase, type ButtonBaseProps } from "@mui/material";
import type { MouseEvent, ReactNode } from "react";
import {
  Keycap,
  DropdownCaret,
  OpensChevron,
  type KeycapState,
  UI_RADIUS,
  UI_CHIP_LABEL,
  uiHitSlop,
  uiSize,
  useUiTokens,
} from "../../ui";
import { desktopShortcutCaps } from "../commands/DesktopKeycap";
import { desktopCompositionActive } from "../commands/keyIntent";
import { desktopLeaderLabel } from "../commands/workspaceShortcuts";

export interface PromptChipSpec {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut?: string | undefined;
  path?: string | undefined;
  reading?: string | undefined;
  text?: string | undefined;
  tone?: "neutral" | "primary" | "danger" | "error" | undefined;
  /** Quiet action, with a tinted fill for pressed state but no frame. */
  ghost?: boolean | undefined;
  /** Square the joined edge of the two halves of split Send. */
  join?: "left" | "right" | undefined;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  onClick: () => void;
  dropdown?: boolean | "open" | undefined;
  opens?: boolean | undefined;
  foldRank?: number | undefined;
  /** Secondary actions belong in More until the bar has this much design-px room. */
  foldBelow?: number | undefined;
}

export function promptKey(spec: Pick<PromptChipSpec, "shortcut" | "path">): string | undefined {
  return spec.path
    ? desktopLeaderLabel(spec.path)
    : spec.shortcut
      ? desktopShortcutCaps(spec.shortcut).join(" ")
      : undefined;
}

/** Fence toolbar actions (including menu and plugin clicks) at dispatch time.
 * A transient IME phase must not toggle button disabled styles or geometry. */
export function guardToolbarClick(
  event: Pick<MouseEvent, "preventDefault" | "stopPropagation">,
): void {
  if (!desktopCompositionActive()) return;
  event.preventDefault();
  event.stopPropagation();
}

/** ChromeAction geometry, with the editor-specific focus-preserving pointer
 * seam and DOM/ref attributes used by the central command dispatcher. */
export function PromptChip({
  spec,
  inScope = true,
  measure = false,
  ...button
}: {
  spec: PromptChipSpec;
  inScope?: boolean;
  measure?: boolean;
} & Omit<ButtonBaseProps, "onClick" | "disabled" | "children" | "ref"> & {
    ref?: React.Ref<HTMLButtonElement> | undefined;
  }) {
  const { id, label, icon, reading, tone = "neutral", active, disabled, onClick } = spec;
  const tokens = useUiTokens();
  const keys = promptKey(spec);
  const palette =
    tone === "primary"
      ? { bg: tokens.accent.main, fg: tokens.accent.contrastText, border: tokens.accent.main }
      : tone === "danger" || tone === "error"
        ? {
            bg: tokens.tones.error.bg,
            fg: tokens.tones.error.fg,
            border: tokens.tones.error.border,
          }
        : active
          ? { bg: tokens.accent.softBg, fg: tokens.accent.fg, border: tokens.accent.softBorder }
          : { bg: tokens.surface.panel, fg: tokens.text.secondary, border: tokens.border.subtle };
  const keyState: KeycapState = disabled || !inScope ? "inactive" : active ? "active" : "available";
  const radius = `${UI_RADIUS.control}px`;
  return (
    <ButtonBase
      {...button}
      data-composer-action={measure ? undefined : id}
      data-ui-chrome-action={tone === "error" ? "danger" : tone}
      aria-label={label}
      title={keys ? `${label} · ${keys}` : label}
      aria-pressed={button["aria-pressed"] ?? (active || undefined)}
      aria-expanded={spec.dropdown ? spec.dropdown === "open" : button["aria-expanded"]}
      aria-haspopup={spec.dropdown ? "menu" : button["aria-haspopup"]}
      disabled={disabled}
      tabIndex={measure ? -1 : button.tabIndex}
      onPointerDown={(event) => {
        if (event.button === 0) event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: uiSize(4),
        height: uiSize(24),
        boxSizing: "border-box",
        ...uiHitSlop(24, spec.join ? "block" : "both"),
        pl: uiSize(6),
        pr: uiSize(tone === "primary" ? 6 : 3),
        flexShrink: 0,
        whiteSpace: "nowrap",
        borderRadius:
          spec.join === "left"
            ? `${radius} 0 0 ${radius}`
            : spec.join === "right"
              ? `0 ${radius} ${radius} 0`
              : radius,
        border: `1px solid ${spec.ghost ? "transparent" : palette.border}`,
        borderLeftColor:
          spec.join === "right" && tone === "primary"
            ? `color-mix(in oklch, ${tokens.accent.contrastText} 28%, ${palette.border})`
            : undefined,
        bgcolor: spec.ghost && !active ? "transparent" : palette.bg,
        color: palette.fg,
        ...UI_CHIP_LABEL,
        opacity: disabled ? 0.45 : 1,
        ...(tone === "primary" && { "& [data-ui-dropdown-caret]": { color: "inherit" } }),
        "&:hover:not(:disabled)": {
          bgcolor: tone === "primary" ? tokens.accent.solidHover : tokens.surface.hover,
        },
        "&.Mui-focusVisible": { outline: `2px solid ${tokens.border.focus}`, outlineOffset: -2 },
      }}
    >
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(3),
          flexShrink: 0,
          lineHeight: 0,
          "& svg": {
            display: "block",
            fontSize: uiSize(13.5),
            width: uiSize(13.5),
            height: uiSize(13.5),
            flexShrink: 0,
          },
        }}
      >
        {icon}
        {reading && (
          <Box component="span" sx={{ lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
            {reading}
          </Box>
        )}
      </Box>
      {spec.text && <Box component="span">{spec.text}</Box>}
      {spec.dropdown && <DropdownCaret open={spec.dropdown === "open"} />}
      {keys && (
        <Keycap
          keys={keys}
          state={keyState}
          size="xs"
          surface={tone === "primary" ? "onSolid" : "default"}
        />
      )}
      {spec.opens && <OpensChevron />}
    </ButtonBase>
  );
}
