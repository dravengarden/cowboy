import { createContext, type ReactNode, useContext } from "react";
import { Box, ButtonBase, CircularProgress, Tooltip, useMediaQuery } from "@mui/material";
import { SwapHorizRounded, WrapTextRounded } from "@mui/icons-material";
import { LoadingMark, tokenVar, UI_BORDER, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui";

/** The Desktop inspector is explicitly a Desktop surface, even on a
 * keyboard-only or touch-capable display. Other tool views retain their
 * existing pointer-dependent layout. */
export const ToolInspectorDesktopLayout = createContext(false);

/** Shared by the inspector's format, shell-presentation and line-layout
 * segments. The Desktop surface, not the pointer type, selects this scale. */
export const desktopToolSegmentsSx = {
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  height: "auto",
  p: "1px",
  border: UI_BORDER.subtle,
  borderRadius: `${UI_RADIUS.inset}px`,
  bgcolor: tokenVar("surface.canvas"),
  "& > button": {
    minHeight: uiSize(22),
    height: uiSize(22),
    px: uiSize(7),
    borderRadius: `${UI_RADIUS.tail}px`,
    fontSize: UI_TYPE.xs,
    fontWeight: UI_WEIGHT.medium,
    whiteSpace: "nowrap",
    bgcolor: "transparent",
    color: tokenVar("text.muted"),
    boxShadow: "none",
    "&[aria-pressed='true']": {
      bgcolor: tokenVar("surface.elevated"),
      color: tokenVar("text.primary"),
      fontWeight: UI_WEIGHT.strong,
      boxShadow: tokenVar("shadow.control"),
    },
    "&:focus-visible": { outline: UI_BORDER.focus },
  },
} as const;

/** One line-layout interaction across every tool body. Touch surfaces expose
 * one roomy toggle; Desktop keeps both states visible for faster scanning. */
export function LineLayoutControl({
  wrapped,
  onChange,
  label,
}: {
  wrapped: boolean;
  onChange: (wrapped: boolean) => void;
  label: string;
}): React.JSX.Element {
  const touch = useMediaQuery("(hover:none), (pointer:coarse)");
  const desktopInspector = useContext(ToolInspectorDesktopLayout);
  if (touch && !desktopInspector) {
    return (
      <Tooltip title={wrapped ? "Use horizontal scrolling" : "Wrap long lines"}>
        <ButtonBase
          aria-label={`${label}: ${wrapped ? "use horizontal scrolling" : "wrap long lines"}`}
          aria-pressed={wrapped}
          onClick={(): void => onChange(!wrapped)}
          sx={{
            minWidth: 44,
            minHeight: 44,
            px: 0.875,
            gap: 0.375,
            borderRadius: 1,
            fontSize: "0.6875rem",
            color: "text.secondary",
            bgcolor: "action.hover",
            "&:active": { bgcolor: "action.selected" },
          }}
        >
          {wrapped ? (
            <WrapTextRounded sx={{ fontSize: "1.25em" }} />
          ) : (
            <SwapHorizRounded sx={{ fontSize: "1.25em" }} />
          )}
          {wrapped ? "Wrap" : "Scroll"}
        </ButtonBase>
      </Tooltip>
    );
  }
  return (
    <Box
      role="group"
      aria-label={label}
      sx={
        desktopInspector
          ? desktopToolSegmentsSx
          : { display: "flex", bgcolor: "action.hover", borderRadius: 1, p: 0.25 }
      }
    >
      {([false, true] as const).map((value) => (
        <ButtonBase
          key={String(value)}
          aria-pressed={wrapped === value}
          onClick={(): void => onChange(value)}
          sx={
            desktopInspector
              ? undefined
              : {
                  minHeight: 28,
                  px: 0.875,
                  borderRadius: 0.75,
                  fontSize: "0.6875rem",
                  color: wrapped === value ? "text.primary" : "text.disabled",
                  bgcolor: wrapped === value ? "background.paper" : "transparent",
                  boxShadow: wrapped === value ? 1 : 0,
                }
          }
        >
          {value ? "Wrap" : "Scroll"}
        </ButtonBase>
      ))}
    </Box>
  );
}

export type ShellPresentationMode = "readable" | "nested" | "source";

/** The shell formatter owns which presentations are available; this control
 * only draws those states and preserves the pending formatter's width. */
export function ShellPresentationControl({
  mode,
  pending,
  enhanced,
  nested,
  touch,
  onChange,
}: {
  mode: ShellPresentationMode;
  pending: boolean;
  enhanced: boolean;
  nested: boolean;
  touch: boolean;
  onChange: (mode: ShellPresentationMode) => void;
}): React.JSX.Element | null {
  const desktop = useContext(ToolInspectorDesktopLayout);
  if (!pending && !enhanced) return null;
  const presentations: { value: ShellPresentationMode; content: ReactNode; minWidth: number }[] = [
    {
      value: "readable",
      content: pending ? (
        desktop ? (
          <LoadingMark size={10} decorative />
        ) : (
          <CircularProgress size="0.8125rem" />
        )
      ) : (
        "Readable"
      ),
      minWidth: 70,
    },
    ...(nested ? [{ value: "nested" as const, content: "Nested", minWidth: 0 }] : []),
    { value: "source", content: "Source", minWidth: 0 },
  ];
  return (
    <Box
      role="group"
      aria-label="Shell command presentation"
      sx={
        desktop
          ? desktopToolSegmentsSx
          : {
              display: "flex",
              height: touch ? 44 : 28,
              boxSizing: "border-box",
              bgcolor: "action.hover",
              borderRadius: 1,
              p: 0.25,
            }
      }
    >
      {presentations.map(({ value, content, minWidth }) => (
        <ButtonBase
          key={value}
          aria-pressed={mode === value}
          disabled={value !== "source" && !enhanced}
          onClick={(): void => onChange(value)}
          sx={
            desktop
              ? { minWidth: minWidth ? uiSize(56) : 0 }
              : {
                  height: "100%",
                  minHeight: 0,
                  minWidth,
                  px: 0.875,
                  borderRadius: 0.75,
                  fontSize: "0.6875rem",
                  color: mode === value ? "text.primary" : "text.disabled",
                  bgcolor: mode === value ? "background.paper" : "transparent",
                  boxShadow: mode === value ? 1 : 0,
                }
          }
        >
          {content}
        </ButtonBase>
      ))}
    </Box>
  );
}
