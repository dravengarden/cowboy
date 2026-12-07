import { createContext, useContext } from "react";
import { Box, ButtonBase, Tooltip, useMediaQuery } from "@mui/material";
import { SwapHorizRounded, WrapTextRounded } from "@mui/icons-material";

/** The Desktop inspector is explicitly a Desktop surface, even on a
 * keyboard-only or touch-capable display. Other tool views retain their
 * existing pointer-dependent layout. */
export const ToolInspectorDesktopLayout = createContext(false);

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
      sx={{ display: "flex", bgcolor: "action.hover", borderRadius: 1, p: 0.25 }}
    >
      {([false, true] as const).map((value) => (
        <ButtonBase
          key={String(value)}
          aria-pressed={wrapped === value}
          onClick={(): void => onChange(value)}
          sx={{
            minHeight: 28,
            px: 0.875,
            borderRadius: 0.75,
            fontSize: "0.6875rem",
            color: wrapped === value ? "text.primary" : "text.disabled",
            bgcolor: wrapped === value ? "background.paper" : "transparent",
            boxShadow: wrapped === value ? 1 : 0,
          }}
        >
          {value ? "Wrap" : "Scroll"}
        </ButtonBase>
      ))}
    </Box>
  );
}
