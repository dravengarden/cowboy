import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CloseOutlined,
  DragIndicatorOutlined,
  ScienceOutlined,
  VisibilityOffOutlined,
} from "@mui/icons-material";
import type { ConversationEmptyKind } from "@cowboy/web/components";
import {
  Keycap,
  Stack,
  StatusDot,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import {
  TRANSCRIPT_PROVIDER_PRESETS,
  type TranscriptCaseId,
  type TranscriptProviderId,
} from "./transcriptRichFixtures";

export type QuotaPlacementMode = "bottom-compact" | "bottom-full" | "top";
export type SettingsNavLayout = "tabs" | "rail";

export interface PrototypeDevWidgetProps {
  transcriptCase: TranscriptCaseId;
  onChangeTranscriptCase: (next: TranscriptCaseId) => void;
  providerId: TranscriptProviderId;
  onChangeProviderId: (next: TranscriptProviderId) => void;
  emptyKind: ConversationEmptyKind;
  onChangeEmptyKind: (next: ConversationEmptyKind) => void;
  /** Desktop-only simulation & layout A/B controls. */
  desktop?: boolean | undefined;
  showApproval?: boolean | undefined;
  onToggleApproval?: (() => void) | undefined;
  quotaPlacement?: QuotaPlacementMode | undefined;
  onChangeQuotaPlacement?: ((next: QuotaPlacementMode) => void) | undefined;
  settingsNavLayout?: SettingsNavLayout | undefined;
  onChangeSettingsNavLayout?: ((next: SettingsNavLayout) => void) | undefined;
  onOpenModal?:
    | ((kind: "workspace" | "runconfig" | "picker" | "palette" | "confirm") => void)
    | undefined;
}

type OpacityPreset = "ghost" | "calm" | "solid";

const OPACITY_VALUES: Record<OpacityPreset, number> = {
  ghost: 0.28,
  calm: 0.48,
  solid: 0.92,
};

const CASE_OPTIONS: readonly { id: TranscriptCaseId; label: string }[] = [
  { id: "full", label: "Live Session" },
  { id: "tools", label: "Tools & Widgets" },
  { id: "recovery", label: "Recovery" },
  { id: "empty", label: "Empty" },
  { id: "loading", label: "Skeletons" },
];

const EMPTY_OPTIONS: readonly { id: ConversationEmptyKind; label: string }[] = [
  { id: "ready", label: "Ready" },
  { id: "preparing", label: "Preparing" },
  { id: "blocked", label: "Blocked" },
  { id: "cleared", label: "Cleared" },
];

const PILL_W = 68;
const PILL_H = 26;
const EDGE_MARGIN = 10;

function ChipRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    // One line per control: label left, choices right. Choices never wrap;
    // a long set scrolls horizontally inside its own track.
    <Box
      data-ui-dev-row=""
      sx={{
        display: "grid",
        gridTemplateColumns: `${uiSize(104)} minmax(0, 1fr)`,
        alignItems: "center",
        columnGap: uiSize(8),
        minHeight: uiSize(26),
      }}
    >
      <Text
        role="overline"
        tone="muted"
        sx={{
          fontSize: UI_TYPE.xs,
          letterSpacing: "0.06em",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {label}
      </Text>
      <Box
        sx={{
          display: "flex",
          flexWrap: "nowrap",
          gap: uiSize(3),
          minWidth: 0,
          overflowX: "auto",
          scrollbarWidth: "none",
          "&::-webkit-scrollbar": { display: "none" },
          "& > *": { flexShrink: 0 },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

function LabPill({
  active,
  onClick,
  children,
  dataAttr,
}: {
  active?: boolean | undefined;
  onClick: () => void;
  children: React.ReactNode;
  dataAttr?: string | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      {...(dataAttr ? { "data-ui-dev-option": dataAttr } : {})}
      aria-pressed={active}
      onClick={onClick}
      sx={{
        height: uiSize(22),
        px: uiSize(7),
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: active ? tokens.accent.softBg : tokens.surface.subtle,
        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
        color: active ? tokens.accent.main : tokens.text.secondary,
        fontSize: UI_TYPE.xs,
        fontWeight: active ? 660 : 520,
        whiteSpace: "nowrap",
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
          borderColor: active ? tokens.accent.softBorder : tokens.border.strong,
          color: active ? tokens.accent.main : tokens.text.primary,
        },
      }}
    >
      {children}
    </ButtonBase>
  );
}

/**
 * Storybook-only draggable, translucent, magnetic edge-snapping Prototype Lab Widget.
 * Keeps ALL non-production demo switchers completely outside real App UI surfaces
 * while matching Cowboy's active Curlseal theme with minimal visual distraction.
 */
export function PrototypeDevWidget({
  transcriptCase,
  onChangeTranscriptCase,
  providerId,
  onChangeProviderId,
  emptyKind,
  onChangeEmptyKind,
  desktop = true,
  showApproval,
  onToggleApproval,
  quotaPlacement = "bottom-compact",
  onChangeQuotaPlacement,
  settingsNavLayout = "tabs",
  onChangeSettingsNavLayout,
  onOpenModal,
}: PrototypeDevWidgetProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [expanded, setExpanded] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [opacityPreset, setOpacityPreset] = useState<OpacityPreset>("calm");
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number; side: "left" | "right" }>(() => {
    const w = typeof window !== "undefined" ? window.innerWidth : 1440;
    const h = typeof window !== "undefined" ? window.innerHeight : 900;
    return {
      x: Math.max(EDGE_MARGIN, w - PILL_W - EDGE_MARGIN),
      // Mid-height on the right edge: clear of the approval dock and the status bar.
      y: Math.max(48, Math.round(h * 0.42)),
      side: "right",
    };
  });

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setPos((prev) => ({
        side: prev.side,
        x: prev.side === "left" ? EDGE_MARGIN : Math.max(EDGE_MARGIN, w - PILL_W - EDGE_MARGIN),
        y: Math.min(Math.max(44, prev.y), Math.max(44, h - PILL_H - 42)),
      }));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        e.preventDefault();
        setHidden((v) => !v);
        setExpanded(false);
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or non-active pointers may not support capture
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      setDragging(true);
    }
    if (!drag.moved) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nx = Math.min(
      Math.max(EDGE_MARGIN, drag.originX + dx),
      Math.max(EDGE_MARGIN, w - PILL_W - EDGE_MARGIN),
    );
    const ny = Math.min(Math.max(40, drag.originY + dy), Math.max(40, h - PILL_H - 12));
    setPos((prev) => ({ ...prev, x: nx, y: ny }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (!drag.moved) {
      setDragging(false);
      setExpanded((v) => !v);
      return;
    }
    // Magnetic snap to nearest left or right viewport edge using fresh pointer delta
    const w = window.innerWidth;
    const h = window.innerHeight;
    const finalX = Math.min(
      Math.max(EDGE_MARGIN, drag.originX + (e.clientX - drag.startX)),
      Math.max(EDGE_MARGIN, w - PILL_W - EDGE_MARGIN),
    );
    const finalY = Math.min(
      Math.max(44, drag.originY + (e.clientY - drag.startY)),
      Math.max(44, h - PILL_H - 42),
    );
    const centerX = finalX + PILL_W / 2;
    const snapSide: "left" | "right" = centerX < w / 2 ? "left" : "right";
    const snappedX =
      snapSide === "left" ? EDGE_MARGIN : Math.max(EDGE_MARGIN, w - PILL_W - EDGE_MARGIN);
    setDragging(false);
    setPos({ x: snappedX, y: finalY, side: snapSide });
  };

  if (hidden) {
    return (
      <ButtonBase
        data-ui-dev-widget-restore="true"
        aria-label="Restore Prototype Lab (⌘.)"
        title="Restore Prototype Lab (⌘.)"
        onClick={() => setHidden(false)}
        sx={{
          position: "fixed",
          right: "2px",
          bottom: uiSize(48),
          zIndex: 1350,
          width: uiSize(6),
          height: uiSize(36),
          borderRadius: "999px",
          bgcolor: tokens.accent.softBorder,
          opacity: 0.45,
          transition: `opacity ${UI_MOTION.fast}, width ${UI_MOTION.fast}`,
          "&:hover": { opacity: 0.95, width: uiSize(10), bgcolor: tokens.accent.main },
        }}
      />
    );
  }

  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const openUpward = pos.y > vh * 0.48;
  const restOpacity = expanded || hovered || dragging ? 0.98 : OPACITY_VALUES[opacityPreset];

  return (
    <Box
      data-ui-dev-widget={expanded ? "expanded" : "collapsed"}
      data-ui-dev-edge={pos.side}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      sx={{
        position: "fixed",
        left: `${String(pos.x)}px`,
        top: `${String(pos.y)}px`,
        zIndex: 1350,
        opacity: restOpacity,
        transition: dragging
          ? "opacity 120ms ease"
          : "left 240ms cubic-bezier(0.2, 0.9, 0.2, 1), top 240ms cubic-bezier(0.2, 0.9, 0.2, 1), opacity 160ms ease",
        userSelect: "none",
      }}
    >
      {/* Draggable Edge-Snapped Handle Pill */}
      <Box
        data-ui-dev-handle="true"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label="Prototype Lab controls (drag to reposition)"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        sx={{
          width: `${String(PILL_W)}px`,
          height: `${String(PILL_H)}px`,
          px: uiSize(7),
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(4),
          borderRadius: "999px",
          cursor: dragging ? "grabbing" : "grab",
          bgcolor: `color-mix(in srgb, ${tokens.surface.elevated} 82%, transparent)`,
          backdropFilter: "blur(14px) saturate(150%)",
          WebkitBackdropFilter: "blur(14px) saturate(150%)",
          border: `1px solid ${expanded ? tokens.accent.softBorder : tokens.border.strong}`,
          boxShadow: tokens.shadow.panel,
          color: tokens.text.primary,
          touchAction: "none",
          "&:hover": { borderColor: tokens.accent.softBorder },
        }}
      >
        <DragIndicatorOutlined
          sx={{ fontSize: UI_TYPE.md, color: tokens.text.muted, ml: "-2px" }}
        />
        <ScienceOutlined sx={{ fontSize: uiSize(11.5), color: tokens.accent.main }} />
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.xs,
            fontWeight: 680,
            letterSpacing: "0.02em",
          }}
        >
          LAB
        </Box>
      </Box>

      {/* Smart Inward-Opening Floating Popover */}
      {expanded ? (
        <Box
          data-ui-dev-panel="true"
          sx={{
            position: "absolute",
            ...(pos.side === "right" ? { right: 0 } : { left: 0 }),
            ...(openUpward
              ? { bottom: `${String(PILL_H + 8)}px` }
              : { top: `${String(PILL_H + 8)}px` }),
            // Scales with the font (L50); capped by the window (unscaled margin).
            width: `min(${uiSize(500)}, calc(100vw - 24px))`,
            maxHeight: "min(74vh, 540px)",
            overflowY: "auto",
            borderRadius: `${String(UI_RADIUS.panel)}px`,
            bgcolor: `color-mix(in srgb, ${tokens.surface.elevated} 92%, transparent)`,
            backdropFilter: "blur(20px) saturate(160%)",
            WebkitBackdropFilter: "blur(20px) saturate(160%)",
            border: `1px solid ${tokens.border.strong}`,
            boxShadow: tokens.shadow.overlay,
            p: `${uiSize(10)} ${uiSize(12)}`,
            display: "flex",
            flexDirection: "column",
            gap: uiSize(10),
          }}
        >
          <Stack direction="row" justify="space-between" align="center">
            <Stack direction="row" gap="xs" align="center">
              <StatusDot tone="accent" size={6} />
              <Text role="caption" weight={700}>
                Prototype Lab
              </Text>
              <Text role="micro" tone="muted">
                Not part of app UI
              </Text>
            </Stack>
            <Stack direction="row" gap="xxs" align="center">
              <ButtonBase
                aria-label="Hide Prototype Lab (⌘.)"
                title="Hide (⌘.)"
                onClick={() => {
                  setHidden(true);
                  setExpanded(false);
                }}
                sx={{
                  width: uiSize(22),
                  height: uiSize(22),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  color: tokens.text.muted,
                  "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                }}
              >
                <VisibilityOffOutlined sx={{ fontSize: uiSize(12.5) }} />
              </ButtonBase>
              <ButtonBase
                aria-label="Collapse Prototype Lab"
                onClick={() => setExpanded(false)}
                sx={{
                  width: uiSize(22),
                  height: uiSize(22),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  color: tokens.text.muted,
                  "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                }}
              >
                <CloseOutlined sx={{ fontSize: uiSize(12.5) }} />
              </ButtonBase>
            </Stack>
          </Stack>

          <ChipRow label="Provider">
            {TRANSCRIPT_PROVIDER_PRESETS.map((p) => (
              <LabPill
                key={p.id}
                dataAttr={`provider:${p.id}`}
                active={providerId === p.id}
                onClick={() => onChangeProviderId(p.id)}
              >
                {p.shortLabel}
              </LabPill>
            ))}
          </ChipRow>

          <ChipRow label="Transcript">
            {CASE_OPTIONS.map((c) => (
              <LabPill
                key={c.id}
                dataAttr={`case:${c.id}`}
                active={transcriptCase === c.id}
                onClick={() => onChangeTranscriptCase(c.id)}
              >
                {c.label}
              </LabPill>
            ))}
          </ChipRow>

          {transcriptCase === "empty" ? (
            <ChipRow label="Empty state">
              {EMPTY_OPTIONS.map((opt) => (
                <LabPill
                  key={opt.id}
                  dataAttr={`empty:${opt.id}`}
                  active={emptyKind === opt.id}
                  onClick={() => onChangeEmptyKind(opt.id)}
                >
                  {opt.label}
                </LabPill>
              ))}
            </ChipRow>
          ) : null}

          {desktop && onChangeQuotaPlacement ? (
            <ChipRow label="Quota">
              <LabPill
                dataAttr="quota:bottom-compact"
                active={quotaPlacement === "bottom-compact"}
                onClick={() => onChangeQuotaPlacement("bottom-compact")}
              >
                1-line
              </LabPill>
              <LabPill
                dataAttr="quota:bottom-full"
                active={quotaPlacement === "bottom-full"}
                onClick={() => onChangeQuotaPlacement("bottom-full")}
              >
                2-line
              </LabPill>
              <LabPill
                dataAttr="quota:top"
                active={quotaPlacement === "top"}
                onClick={() => onChangeQuotaPlacement("top")}
              >
                Top
              </LabPill>
            </ChipRow>
          ) : null}

          {desktop && onChangeSettingsNavLayout ? (
            <ChipRow label="Settings nav">
              <LabPill
                dataAttr="settings-nav:tabs"
                active={settingsNavLayout === "tabs"}
                onClick={() => onChangeSettingsNavLayout("tabs")}
              >
                Tabs
              </LabPill>
              <LabPill
                dataAttr="settings-nav:rail"
                active={settingsNavLayout === "rail"}
                onClick={() => onChangeSettingsNavLayout("rail")}
              >
                Rail
              </LabPill>
            </ChipRow>
          ) : null}

          {onToggleApproval ? (
            <ChipRow label="Events">
              <LabPill
                dataAttr="event:approval"
                active={Boolean(showApproval)}
                onClick={onToggleApproval}
              >
                {showApproval ? "Hide approval" : "Approval"}
              </LabPill>
            </ChipRow>
          ) : null}

          {desktop && onOpenModal ? (
            <ChipRow label="Modals">
              <LabPill dataAttr="modal:workspace" onClick={() => onOpenModal("workspace")}>
                Settings
              </LabPill>
              <LabPill dataAttr="modal:runconfig" onClick={() => onOpenModal("runconfig")}>
                Run Config
              </LabPill>
              <LabPill dataAttr="modal:picker" onClick={() => onOpenModal("picker")}>
                Picker
              </LabPill>
              <LabPill dataAttr="modal:palette" onClick={() => onOpenModal("palette")}>
                Commands
              </LabPill>
              <LabPill dataAttr="modal:confirm" onClick={() => onOpenModal("confirm")}>
                Confirm
              </LabPill>
            </ChipRow>
          ) : null}

          <Box
            sx={{
              pt: uiSize(6),
              borderTop: `1px solid ${tokens.border.subtle}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: uiSize(6),
            }}
          >
            <Stack direction="row" gap="xxs" align="center">
              {(["ghost", "calm", "solid"] as const).map((preset) => (
                <LabPill
                  key={preset}
                  active={opacityPreset === preset}
                  onClick={() => setOpacityPreset(preset)}
                >
                  {preset === "ghost" ? "28%" : preset === "calm" ? "48%" : "92%"}
                </LabPill>
              ))}
            </Stack>
            <Stack direction="row" gap="xxs" align="center">
              <Text role="micro" tone="muted">
                Hide
              </Text>
              <Keycap keys="⌘." size="xs" />
            </Stack>
          </Box>
        </Box>
      ) : null}
    </Box>
  );
}
