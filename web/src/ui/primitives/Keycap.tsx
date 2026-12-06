import { Box, type SxProps, type Theme } from "@mui/material";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS, uiSize, UI_TYPE } from "../tokens/designTokens";
import { isGlobalKey, useKeyScope } from "./KeyScope";
import { slotSpotlight, useLeaderSpotlight } from "./LeaderSpotlight";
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
 * The leader key drawn as a centred dot (requirements L61, revised): a small
 * filled circle on the x-height, the lightest mark that still reads as "the
 * leader" — the baseline `␣` read as a bracket and the miniature space key
 * was too heavy beside one or two letters.
 */
function SpaceGlyph({ trailing }: { trailing: boolean }): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      data-ui-keycap-space=""
      sx={{
        display: "inline-block",
        width: "0.32em",
        height: "0.32em",
        borderRadius: "50%",
        bgcolor: "currentColor",
        opacity: 0.7,
        mr: trailing ? "0.22em" : 0,
        flexShrink: 0,
      }}
    />
  );
}

/**
 * Renders `keys`, drawing every `␣` as the space-bar glyph. With a typed
 * leader prefix (`␣T` typed of `␣TR`) the keys already pressed go quiet and
 * the next key to press stays bright (L67).
 */
function KeyLabel({
  keys,
  typedLength = 0,
}: {
  keys: string;
  typedLength?: number;
}): React.JSX.Element {
  if (typedLength > 0 && keys.startsWith("␣")) {
    const done = keys.slice(1, 1 + typedLength);
    const next = keys.slice(1 + typedLength);
    return (
      <>
        <span style={{ display: "contents" }}>
          <Box
            component="span"
            sx={{ display: "inline-flex", alignItems: "center", opacity: 0.42 }}
          >
            <SpaceGlyph trailing />
            {done}
          </Box>
          {next}
        </span>
      </>
    );
  }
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
  // The leader spotlight (L67) overrides the resting state while armed: a
  // reachable slot is active, anything else inactive. An explicitly inactive
  // cap (its scope lacks focus) stays inactive.
  const spot = slotSpotlight(keys, useLeaderSpotlight());
  // L70: a region's own key is unusable while the region lacks focus.
  const scope = useKeyScope();
  const scoped = scope !== null && !scope.focused && !isGlobalKey(keys) && state !== "active";
  const resting: KeycapState = scoped ? "inactive" : state;
  const effective: KeycapState =
    spot.reach === null || resting === "inactive"
      ? resting
      : spot.reach === "reachable"
        ? "active"
        : "inactive";
  const isActive = effective === "active";
  const isInactive = effective === "inactive";

  return (
    <Box
      component="kbd"
      data-ui-keycap=""
      aria-label={keys.replaceAll("␣", "Space ")}
      data-shortcut-state={effective}
      data-slot-reach={spot.reach ?? undefined}
      data-slot-hit={spot.hit ? "true" : undefined}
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
      <KeyLabel keys={keys} typedLength={spot.reach === "reachable" ? spot.typedLength : 0} />
    </Box>
  );
}
