import { cssTint, tokenVar, shadeVar } from "./ui/themes/variables";
import { type Theme } from "@mui/material";

import { USER_BUBBLE_MARKDOWN_SX } from "./markdown/markdownStyles";
import { UI_RADIUS } from "./ui/tokens/designTokens";

export const MESSAGE_BUBBLE_RADIUS_PX = UI_RADIUS.control;

/** Widest image preview or file card inside a message. A pixel value, never a
 * percentage: the user bubble is `width: fit-content`, and a percentage
 * max-width is ignored while that width is computed, so a large screenshot
 * would size the bubble by its natural width and fill the whole row. */
export const MESSAGE_PREVIEW_MAX_WIDTH_PX = 360;

export function messageBubbleBorderRadius(
  _role: "user" | "assistant",
): string {
  return `${MESSAGE_BUBBLE_RADIUS_PX}px`;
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

/** Accent share of the sent bubble's opaque fill: a phosphor-tinted panel,
 * a touch stronger on dark panels where a small tint reads weaker. */
export function userBubbleTintShare(theme: Theme): number {
  return theme.palette.mode === "dark" ? 9 : 6;
}

/** The collapse fade uses exactly the same opaque tint as the bubble. */
export function userBubbleFadeColor(theme: Theme): string {
  const share = userBubbleTintShare(theme);
  return `color-mix(in oklch, ${tokenVar("surface.panel")} ${100 - share}%, ${tokenVar("accent.solid")})`;
}

/** A soft accent hairline: present enough to mark "you", lighter than the
 * full `accent.border` so the card does not read as a selected control. */
export function userBubbleBorderColor(theme: Theme): string {
  return `color-mix(in oklch, ${tokenVar("accent.solid")} ${theme.palette.mode === "dark" ? 26 : 22}%, transparent)`;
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
    return {
      border: "1px solid",
      borderColor: failed ? "error.main" : userBubbleBorderColor(theme),
      borderRadius,
      bgcolor: userBubbleFadeColor(theme),
      // Same physical family as the assistant card: a specular top rim and
      // the control shadow, so the send sits on the page rather than in it.
      // Dark `shadow.control` already carries its own rim.
      boxShadow: dark
        ? tokenVar("shadow.control")
        : `inset 0 1px 0 ${tokenVar("border.specular")}, ${tokenVar("shadow.control")}`,
      color: "text.primary",
      overflow: "hidden",
      // `&&` outranks the Markdown root's own inline-code/quote rules, which
      // would otherwise nest a bordered accent box inside the tinted card.
      "&&": USER_BUBBLE_MARKDOWN_SX,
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
