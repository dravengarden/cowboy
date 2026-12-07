import { ForkRightOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { Keycap, Text, UI_ICON, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { desktopItemFocusBoxShadow } from "../DesktopEmbeddedControl";

/** Pinned below the Context reader. The caller invokes the shared
 * SessionContextSettings disclosure, never a second fork form. */
export function RunConfigReplaceCard({
  forkOnly = false,
  disabled = false,
  shortcutActive = true,
  onOpen,
}: {
  forkOnly?: boolean;
  disabled?: boolean;
  shortcutActive?: boolean;
  onOpen: () => void;
}) {
  const label = forkOnly ? "Fork" : "Replace or fork";
  return (
    <Box
      data-run-config-replace-card
      sx={{ p: uiSize(8), borderTop: `1px solid ${tokenVar("border.subtle")}` }}
    >
      <ButtonBase
        disabled={disabled}
        aria-label={label}
        aria-keyshortcuts="R"
        aria-expanded={false}
        onClick={onOpen}
        sx={{
          width: "100%",
          minHeight: uiSize(44),
          p: uiSize(8),
          gap: uiSize(8),
          justifyContent: "flex-start",
          textAlign: "left",
          borderRadius: `${UI_RADIUS.control}px`,
          bgcolor: tokenVar("surface.panel"),
          border: `1px solid ${tokenVar("border.subtle")}`,
          "&:hover": { bgcolor: tokenVar("element.hover"), borderColor: tokenVar("accent.border") },
          "&.Mui-focusVisible, &:focus-visible": { boxShadow: desktopItemFocusBoxShadow },
          "&.Mui-disabled": { opacity: 0.5 },
        }}
      >
        <ForkRightOutlined
          sx={{
            color: tokenVar("accent.fg"),
            fontSize: UI_ICON.lg,
            width: UI_ICON.lg,
            height: UI_ICON.lg,
            flexShrink: 0,
          }}
        />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Text as="div" role="body" weight={UI_WEIGHT.strong} sx={{ fontSize: UI_TYPE.md }}>
            {label}
          </Text>
          <Text as="div" role="caption" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>
            {forkOnly
              ? "Keep this conversation and start another agent"
              : "Continue with another agent, or keep both sessions"}
          </Text>
        </Box>
        <Keycap keys="R" size="xs" state={disabled || !shortcutActive ? "inactive" : "available"} />
      </ButtonBase>
    </Box>
  );
}
