import React, { useLayoutEffect, useState } from "react";
import { Box, ClickAwayListener } from "@mui/material";
import { DriveFileMoveOutlined, KeyboardOutlined } from "@mui/icons-material";
import {
  CloseAction,
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";

/**
 * A loud pick label (FOCUS.md "Labels", "Move pick"): solid accent, bold mono
 * letters. While half of a two-letter pair is typed, matching labels show the
 * typed letter dimmed and the rest fade out.
 */
export function PickLabel({
  label,
  typed = "",
  tone = "accent",
}: {
  label: string;
  typed?: string | undefined;
  tone?: "accent" | "warning" | undefined;
}): React.JSX.Element | null {
  const tokens = useUiTokens();
  const matches = label.startsWith(typed);
  const solid = tone === "warning" ? tokens.tones.warning.solid : tokens.accent.main;
  const fg = tone === "warning" ? tokens.tones.warning.solidText : tokens.accent.contrastText;
  return (
    <Box
      component="span"
      data-ui-pick-label={label}
      aria-label={`Press ${label.toUpperCase()}`}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: uiSize(18),
        height: uiSize(18),
        px: uiSize(4),
        flexShrink: 0,
        borderRadius: `${String(UI_RADIUS.tail + 1)}px`,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.sm,
        fontWeight: 800,
        lineHeight: 1,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        color: fg,
        bgcolor: solid,
        boxShadow: `0 0 0 2px ${tokens.surface.panel}, ${tokens.shadow.control}`,
        opacity: matches ? 1 : 0.18,
        transition: "opacity 90ms",
      }}
    >
      {typed && matches ? (
        <>
          <Box component="span" sx={{ opacity: 0.45 }}>
            {typed}
          </Box>
          {label.slice(typed.length)}
        </>
      ) : (
        label
      )}
    </Box>
  );
}

/**
 * The banner a pick mode puts at the top of the sidebar: what is happening,
 * which key commits, and the lit `Esc`. `Backspace` appears only while a
 * two-letter label is half typed.
 */
export function PickBanner({
  icon,
  title,
  subject,
  typed,
  hint,
  onCancel,
}: {
  icon?: React.ReactNode;
  title: string;
  subject?: string | undefined;
  typed: string;
  hint: string;
  onCancel: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-ui-pick-banner="true"
      role="status"
      aria-live="polite"
      sx={{
        mx: uiSize(6),
        mt: uiSize(6),
        mb: uiSize(4),
        px: uiSize(8),
        py: uiSize(6),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(4),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.accent.softBg,
        border: `1px solid ${tokens.accent.softBorder}`,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(6), minWidth: 0 }}>
        <Box
          component="span"
          sx={{ display: "inline-flex", color: tokens.accent.main, flexShrink: 0, pt: "1px", "& svg": { fontSize: uiSize(15) } }}
        >
          {icon ?? <DriveFileMoveOutlined />}
        </Box>
        <Text
          role="caption"
          weight={680}
          sx={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflowWrap: "anywhere",
          }}
        >
          {title}
          {subject ? (
            <Box component="span" sx={{ fontWeight: 560, color: tokens.text.secondary }}>
              {" "}
              {subject}
            </Box>
          ) : null}
        </Text>
        <CloseAction subject={title} onClick={onCancel} />
      </Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          columnGap: uiSize(8),
          rowGap: uiSize(3),
        }}
      >
        <Text role="micro" tone="secondary" sx={{ minWidth: 0 }}>
          {hint}
        </Text>
        <Box sx={{ flex: 1 }} />
        {typed ? (
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
            <Keycap keys={typed.toUpperCase() + "…"} size="xs" state="active" />
            <Keycap keys="⌫" size="xs" state="available" />
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

interface HoleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Darkens everything except the given regions (the sidebar and the top tab
 * strip during Move pick). An even-odd SVG path keeps the holes crisp at any
 * scale; a click on the dark area cancels.
 */
export function PickScrim({
  holeSelectors,
  onCancel,
}: {
  holeSelectors: readonly string[];
  onCancel: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [box, setBox] = useState<{ w: number; h: number; holes: HoleRect[] }>({
    w: 0,
    h: 0,
    holes: [],
  });
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const host = hostRef.current;
      if (!host) return;
      const origin = host.getBoundingClientRect();
      const holes = holeSelectors.flatMap((sel) => {
        const el = document.querySelector(sel);
        if (!el) return [];
        const r = el.getBoundingClientRect();
        return [{ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }];
      });
      setBox({ w: origin.width, h: origin.height, holes });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (hostRef.current) ro.observe(hostRef.current);
    for (const sel of holeSelectors) {
      const el = document.querySelector(sel);
      if (el) ro.observe(el);
    }
    return () => ro.disconnect();
  }, [holeSelectors]);
  const d = [
    `M0 0H${String(box.w)}V${String(box.h)}H0Z`,
    ...box.holes.map(
      (r) => `M${String(r.x)} ${String(r.y)}h${String(r.w)}v${String(r.h)}h${String(-r.w)}Z`,
    ),
  ].join(" ");
  return (
    <Box
      ref={hostRef}
      data-ui-pick-scrim="true"
      // R2-04: exclusive for every other key router, standalone too.
      data-ui-exclusive-layer=""
      sx={{ position: "absolute", inset: 0, zIndex: 30, pointerEvents: "none" }}
    >
      <svg width={box.w} height={box.h} style={{ display: "block" }} aria-hidden="true">
        <path
          d={d}
          fillRule="evenodd"
          fill={tokens.surface.scrim}
          style={{ pointerEvents: "visiblePainted", cursor: "default" }}
          onMouseDown={(e) => {
            e.preventDefault();
            onCancel();
          }}
        />
        {box.holes.map((r, i) => (
          <rect
            key={i}
            x={r.x + 0.5}
            y={r.y + 0.5}
            width={Math.max(0, r.w - 1)}
            height={Math.max(0, r.h - 1)}
            fill="none"
            stroke={tokens.accent.softBorder}
            strokeWidth={1}
            rx={2}
          />
        ))}
      </svg>
    </Box>
  );
}

/** Floating which-key-style panel for one leader group (bottom-right, FOCUS.md "Leader"). */
export function GroupKeyPanel({
  chord,
  title,
  entries,
  onRun,
  onClose,
}: {
  chord: string;
  title: string;
  entries: readonly { keys: string; label: string; id: string; disabled?: boolean | undefined }[];
  onRun: (id: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // D-09/L72: a press outside the panel dismisses it (mousedown, so controls
  // that stop click propagation still count).
  return (
    <ClickAwayListener mouseEvent="onMouseDown" onClickAway={onClose}>
    <Box
      data-ui-group-panel={chord}
      // R2-04: exclusive for every other key router, standalone too.
      data-ui-exclusive-layer=""
      role="group"
      aria-label={`${title} group`}
      sx={{
        position: "absolute",
        right: uiSize(12),
        bottom: uiSize(36),
        zIndex: 36,
        width: uiSize(300),
        maxWidth: "calc(100% - 24px)",
        p: uiSize(8),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(6),
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.accent.softBorder}`,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6) }}>
        <KeyboardOutlined sx={{ fontSize: uiSize(13.5), color: tokens.accent.main }} />
        <Keycap keys={chord} size="xs" state="active" />
        <Text role="caption" weight={680} sx={{ flex: 1 }}>
          {title}
        </Text>
        <Keycap keys="⌫" size="xs" state="available" />
        <CloseAction subject={`${title} group`} onClick={onClose} />
      </Box>
      <Box sx={{ display: "flex", flexDirection: "column", gap: "1px" }}>
        {entries.map((e) => (
          <Box
            key={e.id}
            component="button"
            type="button"
            disabled={e.disabled}
            onClick={() => onRun(e.id)}
            sx={{
              all: "unset",
              boxSizing: "border-box",
              display: "grid",
              gridTemplateColumns: `${uiSize(24)} minmax(0, 1fr)`,
              alignItems: "center",
              gap: uiSize(8),
              px: uiSize(6),
              minHeight: uiSize(24),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              cursor: e.disabled ? "default" : "pointer",
              opacity: e.disabled ? 0.45 : 1,
              fontFamily: "inherit",
              "&:hover": e.disabled ? undefined : { bgcolor: tokens.surface.hover },
            }}
          >
            <Keycap keys={e.keys} size="xs" state={e.disabled ? "inactive" : "active"} />
            <Text role="caption" truncate>
              {e.label}
            </Text>
          </Box>
        ))}
      </Box>
    </Box>
    </ClickAwayListener>
  );
}
