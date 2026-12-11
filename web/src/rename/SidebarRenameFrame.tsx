import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import { Keycap, KeyClaim, KeyScope, UI_RADIUS, uiFocusControlSx, UI_TYPE, uiSize } from "../ui";
import { tokenVar } from "../ui/themes/variables";

/** A single native input keeps its own horizontal scrolling and IME. The
 * row lends its full title lane to the frame. The two-line Session row puts
 * the controls below the input; compact rows use only the trailing keycaps. */
export const sidebarRenameInputSx = {
  flex: "1 1 0",
  width: "100%",
  minWidth: 0,
  minHeight: 0,
  boxSizing: "border-box",
  px: uiSize(6),
  py: 0,
  m: 0,
  border: 0,
  outline: "none",
  bgcolor: "transparent",
  color: "inherit",
  font: "inherit",
  letterSpacing: "inherit",
  textAlign: "inherit",
} as const;

export function SidebarRenameFrame({
  children,
  validation,
  validationId,
  finish,
}: {
  children: ReactNode;
  validation?: string | undefined;
  validationId: string;
  finish: (reason: "save" | "cancel") => void;
}) {
  return (
    <KeyScope focused>
      <KeyClaim keys={["↵", "Esc"]} active>
        <Box
          component="span"
          data-rename-frame=""
          sx={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: "var(--sidebar-rename-frame-height, 100%)",
            zIndex: 1,
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "var(--sidebar-rename-direction, row)",
            alignItems: "stretch",
            overflow: "hidden",
            border: `1px solid ${validation ? tokenVar("status.error.fg") : "transparent"}`,
            borderRadius: uiSize(UI_RADIUS.inset),
            bgcolor: tokenVar("surface.inset"),
            ...uiFocusControlSx(true),
          }}
        >
          {children}
          <Box
            component="span"
            role="group"
            aria-label="Rename actions"
            data-rename-actions=""
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              height: "var(--sidebar-rename-actions-height, 100%)",
              boxSizing: "border-box",
              flexShrink: 0,
              minWidth: 0,
              px: uiSize(2),
              gap: uiSize(2),
              borderTop: "var(--sidebar-rename-actions-border, none)",
              fontSize: UI_TYPE.xs,
              lineHeight: 1,
              color: tokenVar("text.secondary"),
              "@container sidebar-row-text (max-width: calc(10em + 8px))": {
                px: 0,
                gap: 0,
                "& [data-rename-action]": { px: uiSize(1) },
                "& [data-rename-caption]": { display: "none" },
              },
            }}
          >
            {validation && (
              <Box
                component="span"
                id={validationId}
                role="alert"
                title={validation}
                sx={{
                  color: tokenVar("status.error.fg"),
                  maxWidth: uiSize(60),
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {validation}
              </Box>
            )}
            {(
              [
                ["save", "Save", "↵"],
                ["cancel", "Cancel", "Esc"],
              ] as const
            ).map(([reason, label, key]) => (
              <ButtonBase
                key={reason}
                data-rename-action={reason}
                aria-label={`${label} name (${key === "↵" ? "Enter" : key})`}
                title={`${label} name`}
                tabIndex={-1}
                disableRipple
                onClick={() => finish(reason)}
                sx={{
                  height: "100%",
                  px: uiSize(2),
                  gap: uiSize(3),
                  borderRadius: uiSize(UI_RADIUS.inset),
                  fontSize: "inherit",
                  color: "inherit",
                  "&:hover": {
                    bgcolor: tokenVar("element.hover"),
                    color: tokenVar("text.primary"),
                  },
                }}
              >
                <Box
                  component="span"
                  data-rename-caption=""
                  sx={{ display: "var(--sidebar-rename-caption, none)" }}
                >
                  {label}
                </Box>
                <Keycap keys={key} size="xs" sx={{ px: uiSize(2) }} />
              </ButtonBase>
            ))}
          </Box>
        </Box>
      </KeyClaim>
    </KeyScope>
  );
}
