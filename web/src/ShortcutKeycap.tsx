import { cssTint, tokenVar, shadeVar, rimVar } from "./ui/themes/variables";
import { Box, type SxProps, type Theme } from "@mui/material";
import type { ShortcutAvailability } from "./desktop/commands/shortcutAvailability";

export type ShortcutKeycapVariant = "default" | "global" | "context" | "modal";
export type ShortcutKeycapAvailability = ShortcutAvailability;

export function displayShortcutKey(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized === "mod") {
    return navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";
  }
  if (normalized === "ctrl" || normalized === "control") {
    return navigator.platform.toLowerCase().includes("mac") ? "⌃" : "Ctrl";
  }
  if (normalized === "shift") return "⇧";
  if (normalized === "alt") {
    return navigator.platform.toLowerCase().includes("mac") ? "⌥" : "Alt";
  }
  if (normalized === "escape" || normalized === "esc") return "Esc";
  if (normalized === "enter" || normalized === "return" || normalized === "↵") {
    return "↵";
  }
  if (normalized === "backspace") return "⌫";
  if (normalized === "space" || normalized === "spc") return "SPC";
  return key.length === 1 ? key.toUpperCase() : key;
}

/**
 * One visual grammar for every Desktop shortcut hint.
 *
 * - global: quiet, persistent labels beside globally reachable targets;
 * - context: compact floating labels that appear with a focused region;
 * - modal: explicit Enter/Escape affordances inside dialog actions;
 * - default: command palette / shortcut guide keycaps.
 *
 * Product-surface gating belongs to callers such as `Kbd`; this primitive only
 * owns the shared visual grammar.
 */
export function ShortcutKeycap({
  keyLabel,
  variant = "default",
  accent = false,
  onPrimary = false,
  availability = "available",
  sx,
}: {
  keyLabel: string;
  variant?: ShortcutKeycapVariant;
  accent?: boolean;
  /** High-contrast inverted styling when embedded inside a solid contained primary button. */
  onPrimary?: boolean;
  availability?: ShortcutKeycapAvailability;
  sx?: SxProps<Theme>;
}): React.JSX.Element {
  const rendered = displayShortcutKey(keyLabel);
  const quiet = variant === "global";
  const compact = quiet || variant === "context" || variant === "modal";
  const inactive = availability === "inactive";
  const active = availability === "active";
  return (
    <Box
      component="kbd"
      aria-hidden
      data-shortcut-state={availability}
      sx={[
        {
          display: "inline-grid",
          placeItems: "center",
          minWidth: compact
            ? (rendered.length > 2 ? "1.5rem" : "1.125rem")
            : (rendered.length > 2 ? "1.75rem" : "1.25rem"),
          height: compact ? "1.125rem" : "1.25rem",
          px: compact ? "0.175rem" : "0.25rem",
          borderRadius: "0.4rem",
          border: 1,
          borderColor: (_theme) => {
            if (onPrimary) {
              return cssTint(tokenVar("accent.onSolid"), inactive ? 0.2 : active ? 0.72 : 0.36);
            }
            if (inactive) {
              return cssTint(tokenVar("text.muted"), 0.18);
            }
            if (active) return cssTint(tokenVar("accent.solid"), 0.72);
            if (variant === "context") {
              return cssTint(
                tokenVar("accent.solid"),
                0.34,
              );
            }
            if (accent) {
              return cssTint(
                tokenVar("accent.solid"),
                quiet ? 0.28 : 0.42,
              );
            }
            return cssTint(tokenVar("text.primary"), quiet ? 0.52 : 0.78);
          },
          bgcolor: (_theme) => {
            if (onPrimary) {
              return cssTint(tokenVar("accent.onSolid"), inactive ? 0.08 : active ? 0.24 : 0.14);
            }
            if (inactive) {
              return cssTint(tokenVar("text.primary"), 0.12);
            }
            if (active) return cssTint(tokenVar("accent.solid"), 0.18);
            if (variant === "context") {
              return cssTint(
                tokenVar("surface.panel"),
                0.94,
              );
            }
            if (accent) {
              return cssTint(
                tokenVar("accent.solid"),
                quiet ? 0.055 : 0.1,
              );
            }
            return cssTint(tokenVar("surface.panel"), quiet ? 0.24 : 0.88);
          },
          color: onPrimary
            ? "primary.contrastText"
            : inactive
            ? "text.disabled"
            : active
            ? "primary.main"
            : variant === "context" || accent
            ? "primary.main"
            : (quiet ? "text.disabled" : "text.secondary"),
          boxShadow: onPrimary || inactive
            ? "none"
            : active
            ? (theme) =>
              `0 0 0 2px ${cssTint(tokenVar("accent.solid"), 0.13)}, inset 0 0 0 1px ${cssTint(rimVar(theme.palette.mode), 0.12)}`
            : quiet
            ? "none"
            : (theme) =>
              `0 1px 3px ${
                cssTint(
                  shadeVar(theme.palette.mode),
                  theme.palette.mode === "dark" ? 0.22 : 0.09,
                )
              }`,
          pointerEvents: "none",
          userSelect: "none",
          fontFamily:
            "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          // Protect keycap typography even when placed in MUI Button endIcon/startIcon slots.
          fontSize: variant === "context" ? "0.5625rem !important" : "0.625rem !important",
          fontWeight: active ? 820 : 750,
          lineHeight: 1,
          whiteSpace: "nowrap",
          opacity: inactive ? 0.32 : 1,
          // Keep keycap state changes off the GPU compositor: opacity/filter
          // transitions on repeated keycaps promote temporary layers that tear
          // down macOS WebKit's column-reverse transcript backing store.
          transition:
            "color 120ms ease, background-color 120ms ease, border-color 120ms ease",
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {rendered}
    </Box>
  );
}
