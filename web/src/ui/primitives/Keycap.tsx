import { Box, type SxProps, type Theme } from "@mui/material";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS, uiSize, UI_TYPE } from "../tokens/designTokens";
import { useUiTokens } from "./useUiTokens";

export type KeycapState = "available" | "active" | "inactive";

/**
 * `default` sits on neutral chrome; `onSolid` sits inside a solid accent
 * button (Send), where the accent-tinted `active` cap would vanish.
 */
export type KeycapSurface = "default" | "onSolid";

export interface KeycapProps {
  /** Key sequence displayed inside the machined cap, e.g. `␣V`, `⌘K`, `gt`. */
  keys: string;
  state?: KeycapState | undefined;
  size?: "xs" | "sm" | undefined;
  surface?: KeycapSurface | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * The leader key drawn as a miniature space bar: an outlined key the width of
 * one glyph, centred on the x-height. The `␣` character sits on the baseline
 * and reads as a bracket at keycap size; a raised `␣` reads as "U", `SPC`
 * costs three characters per cap, and a bar reads as a minus sign.
 */
function SpaceGlyph({ trailing }: { trailing: boolean }): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      data-ui-keycap-space=""
      sx={{
        display: "inline-block",
        width: "0.82em",
        height: "0.44em",
        border: "1px solid currentColor",
        borderRadius: "0.14em",
        boxSizing: "border-box",
        opacity: 0.85,
        mr: trailing ? "0.18em" : 0,
        flexShrink: 0,
      }}
    />
  );
}

/** Renders `keys`, drawing every `␣` as the space-bar glyph. */
function KeyLabel({ keys }: { keys: string }): React.JSX.Element {
  if (!keys.includes("␣")) return <>{keys}</>;
  const parts = keys.split("␣");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i} style={{ display: "contents" }}>
          {part}
          {i < parts.length - 1 ? <SpaceGlyph trailing={(parts[i + 1] ?? "").length > 0} /> : null}
        </span>
      ))}
    </>
  );
}

/**
 * Precision machined micro-keycap used uniformly across Desktop chrome,
 * tab bars, command menus, and modal shortcut bars.
 */
export function Keycap({
  keys,
  state = "available",
  size = "sm",
  surface = "default",
  sx,
}: KeycapProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isActive = state === "active";
  const isInactive = state === "inactive";

  return (
    <Box
      component="kbd"
      data-ui-keycap=""
      aria-label={keys.replaceAll("␣", "Space ")}
      data-shortcut-state={state}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          minWidth: size === "xs" ? "1.1rem" : "1.25rem",
          height: size === "xs" ? "1.05rem" : "1.2rem",
          px: size === "xs" ? uiSize(4) : uiSize(5),
          borderRadius: `${String(UI_RADIUS.tail + 1)}px`,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: size === "xs" ? UI_TYPE.xs : UI_TYPE.xs,
          fontWeight: isActive ? 700 : 600,
          lineHeight: 1,
          letterSpacing: "0.02em",
          whiteSpace: "nowrap",
          userSelect: "none",
          flexShrink: 0,
          color: isActive
            ? tokens.accent.main
            : isInactive
              ? tokens.text.muted
              : tokens.text.secondary,
          bgcolor: isActive
            ? tokens.accent.softBg
            : tokens.mode === "dark"
              ? "rgba(255, 255, 255, 0.055)"
              : "rgba(16, 16, 24, 0.045)",
          border: `1px solid ${isActive ? tokens.accent.softBorder : tokens.border.strong}`,
          boxShadow: isActive
            ? `0 0 0 1px ${tokens.accent.focusHalo}`
            : tokens.mode === "dark"
              ? "inset 0 1px 0 rgba(255,255,255,0.06), 0 1px 0 rgba(0,0,0,0.45)"
              : "0 1px 0 rgba(16,18,28,0.12)",
          opacity: isInactive ? 0.48 : 1,
          ...(surface === "onSolid"
            ? {
                color: tokens.accent.contrastText,
                bgcolor: "rgba(0, 0, 0, 0.16)",
                border: "1px solid rgba(0, 0, 0, 0.18)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18)",
                opacity: 0.92,
              }
            : {}),
          transition: `background-color ${UI_MOTION.fast}, border-color ${UI_MOTION.fast}, color ${UI_MOTION.fast}`,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <KeyLabel keys={keys} />
    </Box>
  );
}
