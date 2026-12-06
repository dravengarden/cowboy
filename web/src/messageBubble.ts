import { cssTint, tokenVar, shadeVar } from "./ui/themes/variables";
import { type Theme } from "@mui/material";

/** Three corners match the transcript card family (12px). Only the bottom
 * corner on the speaker side is tighter — assistant bottom-left, user bottom-right. */
export const MESSAGE_BUBBLE_RADIUS_PX = 12;
export const MESSAGE_BUBBLE_TAIL_RADIUS_PX = 4;

/** Widest image preview or file card inside a message. A pixel value, never a
 * percentage: the user bubble is `width: fit-content`, and a percentage
 * max-width is ignored while that width is computed, so a large screenshot
 * would size the bubble by its natural width and fill the whole row. */
export const MESSAGE_PREVIEW_MAX_WIDTH_PX = 360;

export function messageBubbleBorderRadius(
  role: "user" | "assistant",
): string {
  const round = `${MESSAGE_BUBBLE_RADIUS_PX}px`;
  const tail = `${MESSAGE_BUBBLE_TAIL_RADIUS_PX}px`;
  return role === "user"
    ? `${round} ${round} ${tail} ${round}`
    : `${round} ${round} ${round} ${tail}`;
}

/** Assistant replies are reading surface: use the full column. User sends
 * shrink to their text so "hi" stays a compact chip, then grow up to the
 * same column so a long prompt is not a floating island. */
export function messageBubbleLayoutSx(role: "user" | "assistant"): {
  alignSelf: "stretch" | "flex-end";
  width: string;
  maxWidth: string;
  minWidth: number;
  boxSizing: "border-box";
} {
  if (role === "user") {
    return {
      alignSelf: "flex-end",
      width: "fit-content",
      maxWidth: "100%",
      minWidth: 0,
      boxSizing: "border-box",
    };
  }
  return {
    alignSelf: "stretch",
    width: "100%",
    maxWidth: "100%",
    minWidth: 0,
    boxSizing: "border-box",
  };
}

/** Bottom fill color of a user bubble, used by CollapsibleUserBody's gradient
 *  fade so dark-mode clamped prompts fade into the velvet surface cleanly. */
export function userBubbleFadeColor(theme: Theme): string {
  if (theme.palette.mode === "dark") {
    return `color-mix(in oklch, ${tokenVar("surface.canvas")} 84%, ${tokenVar("accent.solid")})`;
  }
  return theme.palette.primary.main;
}

/** Tactile elevated glass-paper surfaces matching ToolCard, TaskRow, and
 *  ThoughtCard so the entire transcript reads as one cohesive material family. */
export function messageBubbleSurfaceSx(
  role: "user" | "assistant",
  theme: Theme,
  failed = false,
): Record<string, unknown> {
  const borderRadius = messageBubbleBorderRadius(role);
  const dark = theme.palette.mode === "dark";
  if (role === "user") {
    if (dark) {
      // Dark mode `primary.main` is lightened to a bright pastel for 4.6:1 text
      // contrast on `#101014`. Painting an entire send bubble with it creates a
      // glaring pastel slab and breaks `invert` white-on-dark markdown chips.
      // Mix `primary.main` deeply into the obsidian canvas so the user bubble
      // reads as rich velvet-tinted glass with crisp `text.primary` ink.
      const canvas = tokenVar("surface.canvas");
      const primary = tokenVar("accent.solid");
      const top = `color-mix(in oklch, ${canvas} 78%, ${primary})`;
      const bottom = userBubbleFadeColor(theme);
      return {
        border: "1px solid",
        borderColor: failed ? "error.main" : cssTint(primary, 0.28),
        borderRadius,
        bgcolor: bottom,
        backgroundImage: `linear-gradient(165deg, ${top} 0%, ${bottom} 100%)`,
        boxShadow: `0 2px 10px ${cssTint(shadeVar(theme.palette.mode), 0.34)}`,
        color: "text.primary",
        overflow: "hidden",
      };
    }
    return {
      border: failed ? "1px solid" : "none",
      borderColor: failed ? "error.main" : "transparent",
      borderRadius,
      bgcolor: "primary.main",
      backgroundImage:
        "linear-gradient(155deg, color-mix(in oklch, var(--cb-accent-onSolid) 12%, transparent) 0%, transparent 58%)",
      boxShadow: `0 2px 10px ${cssTint(tokenVar("accent.solid"), 0.20)}`,
      color: "primary.contrastText",
      overflow: "hidden",
    };
  }
  return {
    border: "none",
    borderRadius,
    bgcolor: theme.palette.background.paper,
    backgroundImage: dark
      ? "linear-gradient(180deg, color-mix(in oklch, var(--cb-text-primary) 2.5%, transparent) 0%, transparent 45%)"
      : "none",
    boxShadow: dark
      ? `0 2px 10px ${cssTint(shadeVar(theme.palette.mode), 0.30)}, inset 0 1px 0 var(--cb-border-specular)`
      : "0 2px 10px color-mix(in oklch, var(--cb-text-primary) 4.5%, transparent), 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent), inset 0 1px 0 var(--cb-border-specular)",
    color: "text.primary",
    overflow: "hidden",
  };
}
