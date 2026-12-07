import { glyphSize } from "../surface/desktopSize";
import { cssTint, tokenVar } from "../ui/themes/variables";
import { UI_BORDER, UI_ICON, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui";
import { type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { Box, ButtonBase, IconButton, useTheme } from "@mui/material";
import ExpandLessRounded from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { ToolInspectorDesktopLayout } from "./ToolLineLayoutControl";

// A reusable fold for any potentially-long tool content (command output, a read
// file, a diff, raw JSON). It clips to `maxHeight` when collapsed, with a bottom
// fade into the card surface so it reads as "there's more below", and a single
// edge toggle. Expanded controls share a sticky row above the content, so they
// never compete with copy controls or cover the first line. The toggle + fade
// only appear when the content actually overflows
// (measured) — short output stays plain with no chrome. This is the "不拥挤"
// mechanism: every block defaults compact, the user opens only what they want.

function FoldToolbar({
  sticky,
  children,
  desktop,
}: {
  sticky: boolean;
  children: ReactNode;
  desktop: boolean;
}): React.JSX.Element {
  return (
    <Box
      data-fold-toolbar
      sx={{
        // Sticking is relative to the scroller's content box, so a reader
        // that pads for the status area already places this below it.
        position: sticky ? "sticky" : "relative",
        top: 0,
        zIndex: 3,
        display: "flex",
        justifyContent: "flex-end",
        py: desktop ? uiSize(2) : 0.25,
        minWidth: 0,
        // While stuck over code, only the controls themselves occlude it.
        pointerEvents: "none",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: desktop ? uiSize(4) : 0.5,
          minWidth: 0,
          borderRadius: desktop ? `${UI_RADIUS.inset}px` : 1,
          pointerEvents: "auto",
          backgroundColor: cssTint(tokenVar("surface.canvas"), 0.88),
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

export function Collapsible({
  children,
  collapsedChildren,
  forceOverflow = false,
  maxHeight = 280,
  toolbar,
  startOpen = false,
}: {
  children: ReactNode;
  collapsedChildren?: ReactNode;
  forceOverflow?: boolean;
  maxHeight?: number;
  toolbar?: ReactNode;
  startOpen?: boolean;
}): React.JSX.Element {
  const [open, setOpen] = useState(startOpen);
  const [overflows, setOverflows] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  // Measure whether the content exceeds the clamp, so the toggle/fade only show
  // when there's genuinely hidden content. Re-measure on resize (highlighter
  // async-loads + reflows, the viewport rotates, fonts settle).
  useEffect(() => {
    const el = innerRef.current;
    if (!el) return undefined;
    const check = (): void => setOverflows(forceOverflow || el.scrollHeight > maxHeight + 4);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [forceOverflow, maxHeight]);

  const toggle = (): void => {
    const keepFocus = document.activeElement === toggleRef.current;
    setOpen(!open);
    // A sticky collapse control can be activated halfway through a very long
    // block. Once the block contracts, return its beginning to the viewport so
    // the user keeps their place instead of landing below the collapsed card.
    requestAnimationFrame(() => {
      if (keepFocus) toggleRef.current?.focus({ preventScroll: true });
      if (open) rootRef.current?.scrollIntoView({ block: "nearest" });
    });
  };

  return (
    <CollapsibleLayout
      open={open}
      overflows={overflows}
      maxHeight={maxHeight}
      toolbar={toolbar}
      rootRef={rootRef}
      innerRef={innerRef}
      toggleRef={toggleRef}
      onToggle={toggle}
    >
      {!open && collapsedChildren !== undefined ? collapsedChildren : children}
    </CollapsibleLayout>
  );
}

const desktopFoldControlSx = {
  color: tokenVar("text.secondary"),
  borderRadius: `${UI_RADIUS.inset}px`,
  "&:hover": { color: tokenVar("text.primary"), bgcolor: tokenVar("element.hover") },
  "&:focus-visible": { outline: UI_BORDER.focus, outlineOffset: -1 },
  "& .MuiSvgIcon-root": { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm },
} as const;

// The fold's layout is pure; overflow measurement and focus/scroll recovery
// remain in Collapsible. Desktop styling never depends on the pointer type.
export function CollapsibleLayout({
  open,
  overflows,
  maxHeight,
  toolbar,
  rootRef,
  innerRef,
  toggleRef,
  onToggle,
  children,
}: {
  open: boolean;
  overflows: boolean;
  maxHeight: number;
  toolbar?: ReactNode;
  rootRef: RefObject<HTMLDivElement | null>;
  innerRef: RefObject<HTMLDivElement | null>;
  toggleRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  children: ReactNode;
}): React.JSX.Element {
  const desktop = useContext(ToolInspectorDesktopLayout);
  const theme = useTheme();
  const clamped = overflows && !open;
  // Desktop tool results and their code wells use canvas, not raised panel.
  const paper = tokenVar(desktop ? "surface.canvas" : "surface.panel");
  const expandButton = (): React.JSX.Element => (
    <ButtonBase
      ref={toggleRef}
      aria-expanded={false}
      onClick={onToggle}
      sx={{
        minHeight: desktop ? uiSize(26) : 44,
        width: "100%",
        whiteSpace: "nowrap",
        ...(desktop
          ? {
              ...desktopFoldControlSx,
              gap: uiSize(3),
              fontSize: UI_TYPE.xs,
              fontWeight: UI_WEIGHT.medium,
            }
          : {
              gap: 0.375,
              color: "primary.main",
              fontSize: glyphSize(13),
              fontWeight: 650,
              "&:hover": { backgroundColor: cssTint(tokenVar("accent.solid"), 0.035) },
              "&:focus-visible": {
                outline: `2px solid ${theme.palette.primary.main}`,
                outlineOffset: 2,
              },
            }),
      }}
    >
      Expand
      <ExpandMoreRounded sx={desktop ? undefined : { fontSize: glyphSize(17) }} />
    </ButtonBase>
  );

  return (
    <Box ref={rootRef} sx={{ position: "relative", isolation: "isolate" }}>
      {(toolbar || (overflows && open)) && (
        <FoldToolbar sticky={overflows && open} desktop={desktop}>
          {toolbar}
          {overflows && open && (
            <IconButton
              ref={toggleRef}
              aria-label="Collapse content"
              aria-expanded={true}
              onClick={onToggle}
              sx={{
                flexShrink: 0,
                ...(desktop
                  ? { ...desktopFoldControlSx, width: uiSize(24), height: uiSize(24), p: 0 }
                  : {
                      width: 44,
                      height: 44,
                      color: "text.secondary",
                      "&:hover": { color: "primary.main" },
                    }),
              }}
            >
              <ExpandLessRounded sx={desktop ? undefined : { fontSize: glyphSize(18) }} />
            </IconButton>
          )}
        </FoldToolbar>
      )}
      <Box
        ref={innerRef}
        sx={{
          maxHeight: clamped ? maxHeight : "none",
          overflow: "hidden",
        }}
      >
        {children}
      </Box>
      {clamped && (
        // Fade only the clipped edge; the compact affordance floats inside the
        // content instead of adding a visually empty row below the code card.
        <Box
          aria-hidden
          sx={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: desktop ? uiSize(44) : 68,
            pointerEvents: "none",
            background: `linear-gradient(to bottom, ${cssTint(paper, 0)}, ${cssTint(paper, 0.92)} 68%, ${paper})`,
          }}
        />
      )}
      {overflows && !open && (
        <Box
          sx={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 1,
            pointerEvents: "none",
            display: "flex",
            justifyContent: "center",
            pb: desktop ? uiSize(3) : 0.5,
          }}
        >
          <Box sx={{ pointerEvents: "auto", width: "100%" }}>{expandButton()}</Box>
        </Box>
      )}
    </Box>
  );
}
