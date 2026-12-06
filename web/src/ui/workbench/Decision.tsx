import { Box, keyframes, type SxProps, type Theme } from "@mui/material";
import { useEffect, useState } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  type UiDensity,
  uiSize,
  UI_TYPE,
  UI_WEIGHT,
} from "../tokens/designTokens";
import { Action } from "../primitives/Action";
import { StatusBadge } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";

const armSweepKeyframes = keyframes`
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
`;

export interface DecisionProps {
  /** Stable request identifier — changing it restarts the 400ms arming guard. */
  requestId: string;
  sourceLabel: string;
  summary: string;
  detail?: string | undefined;
  density?: UiDensity | undefined;
  /** Milliseconds to lock approve/deny buttons on appearance (default 400ms). */
  armingMs?: number | undefined;
  onDeny: () => void;
  onAllowOnce: () => void;
  onInspect?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Shell-level Trusted Decision / Approval Bar reusable across Agent, Review,
 * Swarm, and Mobile Right Workbench.
 *
 * Includes a 400ms arming sweep so a suddenly arriving approval never hijacks
 * an in-flight thumb tap; 1-tap admits one-shot approval only while broader
 * policies stay inside `onInspect`.
 */
export function Decision({
  requestId,
  sourceLabel,
  summary,
  detail,
  density = "compact",
  armingMs = UI_MOTION.armingMs,
  onDeny,
  onAllowOnce,
  onInspect,
  sx,
}: DecisionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [armed, setArmed] = useState(armingMs <= 0);

  useEffect(() => {
    if (armingMs <= 0) {
      setArmed(true);
      return undefined;
    }
    setArmed(false);
    const timer = globalThis.setTimeout(() => setArmed(true), armingMs);
    return () => globalThis.clearTimeout(timer);
  }, [requestId, armingMs]);

  const warn = tokens.tones.warning;
  const isTouch = density === "touch";

  return (
    <Box
      role="region"
      aria-label={`Approval required: ${sourceLabel}`}
      data-ui-decision={armed ? "armed" : "arming"}
      sx={[
        {
          position: "relative",
          display: "flex",
          flexDirection: isTouch ? "column" : "row",
          alignItems: isTouch ? "stretch" : "center",
          justifyContent: "space-between",
          gap: isTouch ? uiSize(8) : uiSize(12),
          px: uiSize(12),
          py: isTouch ? uiSize(10) : uiSize(8),
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          bgcolor: `color-mix(in oklch, ${warn.solid} ${tokens.mode === "dark" ? "5%" : "4%"}, ${tokens.surface.elevated})`,
          border: `1px solid ${warn.border}`,
          boxShadow: tokens.shadow.panel,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: uiSize(3) }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flexWrap: "wrap" }}>
          <StatusBadge label="Approval" tone="warning" dot={armed} loading={!armed} size="xs" />
          <Box
            component="span"
            sx={{
              fontSize: UI_TYPE.sm,
              fontWeight: UI_WEIGHT.strong,
              color: tokens.text.secondary,
            }}
          >
            {sourceLabel}
          </Box>
          {!armed ? (
            <Box
              key={requestId}
              sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6) }}
            >
              <Box
                component="span"
                sx={{ fontSize: UI_TYPE.xs, color: warn.fg, fontFamily: UI_FONT_FAMILY.mono }}
              >
                arming…
              </Box>
              <Box
                aria-hidden="true"
                sx={{
                  width: uiSize(40),
                  height: uiSize(4),
                  borderRadius: `${String(UI_RADIUS.pill)}px`,
                  bgcolor: warn.bg,
                  overflow: "hidden",
                }}
              >
                <Box
                  sx={{
                    width: "100%",
                    height: "100%",
                    borderRadius: "inherit",
                    bgcolor: warn.solid,
                    transformOrigin: "left center",
                    animation:
                      armingMs > 0
                        ? `${armSweepKeyframes} ${String(armingMs)}ms linear forwards`
                        : "none",
                    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
                  }}
                />
              </Box>
            </Box>
          ) : null}
        </Box>
        <Box
          component="code"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.md,
            color: tokens.text.primary,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {summary}
        </Box>
        {detail ? (
          <Box component="span" sx={{ fontSize: UI_TYPE.sm, color: tokens.text.muted }}>
            {detail}
          </Box>
        ) : null}
      </Box>

      <DecisionActions {...{ density, armed, isTouch, onInspect, onDeny, onAllowOnce }} />
    </Box>
  );
}

function DecisionActions({
  density,
  armed,
  isTouch,
  onInspect,
  onDeny,
  onAllowOnce,
}: Pick<DecisionProps, "onInspect" | "onDeny" | "onAllowOnce"> & {
  density: NonNullable<DecisionProps["density"]>;
  armed: boolean;
  isTouch: boolean;
}) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        flexShrink: 0,
        justifyContent: "flex-end",
      }}
    >
      {onInspect ? (
        <Action variant="ghost" density={density} disabled={!armed} onClick={onInspect}>
          Details
        </Action>
      ) : null}
      <Action
        variant="danger"
        density={density}
        disabled={!armed}
        shortcut={isTouch ? undefined : "N"}
        onClick={onDeny}
      >
        Deny
      </Action>
      <Action
        variant="primary"
        density={density}
        disabled={!armed}
        shortcut={isTouch ? undefined : "Y"}
        onClick={onAllowOnce}
      >
        Allow once
      </Action>
    </Box>
  );
}
