import { ContentCopyOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { useServices } from "../services";
import { UI_FONT_FAMILY, UI_ICON, UI_RADIUS, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";

/** Two equally shrinkable halves keep both ends of a path in view. Only
 * the leading half ellipsizes; the trailing half clips at its start. No
 * JS layout measurement or per-row observer is needed. */
function MiddlePath({ value }: { value: string }) {
  const chars = Array.from(value);
  const mid = Math.ceil(chars.length / 2);
  const half = {
    flex: "0 1 auto",
    minWidth: 0,
    overflow: "hidden",
    whiteSpace: "nowrap",
    overflowWrap: "normal",
  } as const;
  return (
    <Box
      component="span"
      aria-hidden
      data-sidebar-peek-path-text
      sx={{
        display: "flex",
        justifyContent: "flex-end",
        minWidth: 0,
        maxWidth: "100%",
        fontFamily: UI_FONT_FAMILY.mono,
        whiteSpace: "nowrap",
        overflow: "hidden",
      }}
    >
      <Box component="span" sx={{ ...half, textOverflow: "ellipsis", direction: "ltr" }}>
        {chars.slice(0, mid).join("")}
      </Box>
      <Box component="span" sx={{ ...half, direction: "rtl", textAlign: "right" }}>
        <bdi dir="ltr">{chars.slice(mid).join("")}</bdi>
      </Box>
    </Box>
  );
}

/** The dock stays pointer-transparent except its explicit copy targets.
 * Its fallback title tooltip uses the very same non-wrapping value, inert. */
export function SidebarPeekPath({
  label,
  value,
  copy = false,
}: {
  label: string;
  value: string;
  copy?: boolean;
}) {
  const { clipboard, notifications } = useServices();
  if (!copy)
    return (
      <Box component="span" role="note" aria-label={value} sx={{ display: "block", minWidth: 0 }}>
        <MiddlePath value={value} />
      </Box>
    );
  return (
    <ButtonBase
      data-ui-context-dock-info-action=""
      data-sidebar-copy-path={label}
      aria-label={`Copy ${label}: ${value}`}
      tabIndex={-1}
      disableRipple
      onClick={() => {
        void clipboard
          .copyText(value)
          .then((ok) =>
            notifications.notify(ok ? `${label} copied` : `Couldn't copy ${label.toLowerCase()}`),
          );
      }}
      sx={{
        display: "flex",
        justifyContent: "flex-end",
        width: "100%",
        minWidth: 0,
        font: "inherit",
        gap: uiSize(3),
        borderRadius: uiSize(UI_RADIUS.inset),
        pointerEvents: "auto",
        "&:hover": { bgcolor: tokenVar("element.hover") },
        "& svg": {
          flexShrink: 0,
          width: UI_ICON.xs,
          height: UI_ICON.xs,
          color: tokenVar("text.muted"),
        },
      }}
    >
      <MiddlePath value={value} />
      <ContentCopyOutlined />
    </ButtonBase>
  );
}
