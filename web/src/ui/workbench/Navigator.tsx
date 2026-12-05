import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, type ReactNode } from "react";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS } from "../tokens/designTokens";
import { FocusFrame } from "../primitives/FocusFrame";
import { Divider, Text } from "../primitives/layout";
import { Keycap } from "../primitives/Keycap";
import { useUiTokens } from "../primitives/useUiTokens";

export interface NavigatorViewTab {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly count?: number | undefined;
  readonly shortcut?: string | undefined;
}

export interface NavigatorProps {
  /** Optional top activity switcher tabs; omit in Workspace-First sidebars to save 36px vertical height. */
  views?: readonly NavigatorViewTab[] | undefined;
  activeViewId?: string | undefined;
  onViewChange?: ((id: string) => void) | undefined;
  /** Leader prefix shared by the view digits, drawn once at the bar's end (e.g. `␣S`). */
  viewsPrefix?: string | undefined;
  title: string;
  /** Whether the Navigator sidebar currently owns active Desktop keyboard focus. */
  focused?: boolean | undefined;
  onActivate?: (() => void) | undefined;
  headerActions?: ReactNode | undefined;
  /**
   * Zero-height-when-idle inline list filter (Option A):
   * - Closed: renders a compact icon + `/` keycap inside the existing section
   *   header row (0 extra vertical height).
   * - Open (`/` or click): replaces the section header row in place with a
   *   single-line filter input; `Esc` clears and collapses back to 0 height.
   */
  filterOpen?: boolean | undefined;
  filterQuery?: string | undefined;
  filterPlaceholder?: string | undefined;
  filterShortcut?: string | undefined;
  filterIcon?: ReactNode | undefined;
  onFilterOpenChange?: ((open: boolean) => void) | undefined;
  onFilterQueryChange?: ((query: string) => void) | undefined;
  /** Optional custom search slot (prefer inline filter props to preserve vertical density). */
  search?: ReactNode | undefined;
  footer?: ReactNode | undefined;
  children: ReactNode;
  sx?: SxProps<Theme> | undefined;
}

function DefaultSearchGlyph(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M10.5 10.5L13.8 13.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function NavigatorHeaderRow({
  title,
  headerActions,
  filterOpen,
  filterQuery,
  filterPlaceholder,
  filterShortcut,
  filterIcon,
  onFilterOpenChange,
  onFilterQueryChange,
}: {
  title: string;
  headerActions?: ReactNode | undefined;
  filterOpen: boolean;
  filterQuery: string;
  filterPlaceholder: string;
  filterShortcut: string;
  filterIcon?: ReactNode | undefined;
  onFilterOpenChange?: ((open: boolean) => void) | undefined;
  onFilterQueryChange?: ((query: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (filterOpen) inputRef.current?.focus();
  }, [filterOpen]);

  const closeFilter = () => {
    onFilterQueryChange?.("");
    onFilterOpenChange?.(false);
  };

  if (filterOpen && onFilterOpenChange) {
    return (
      <Box
        data-ui-navigator-filter="open"
        sx={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          px: "8px",
          height: "32px",
          flexShrink: 0,
          borderBottom: `1px solid ${tokens.accent.softBorder}`,
          bgcolor: tokens.accent.focusFill,
        }}
      >
        <Box
          component="span"
          sx={{ display: "inline-flex", color: tokens.accent.main, flexShrink: 0 }}
        >
          {filterIcon ?? <DefaultSearchGlyph />}
        </Box>
        <input
          ref={inputRef}
          aria-label={filterPlaceholder}
          value={filterQuery}
          placeholder={filterPlaceholder}
          onChange={(e) => onFilterQueryChange?.(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeFilter();
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            outline: "none",
            background: "transparent",
            color: tokens.text.primary,
            fontFamily: UI_FONT_FAMILY.ui,
            fontSize: "0.75rem",
          }}
        />
        <ButtonBase
          aria-label="Close list filter"
          onClick={closeFilter}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            p: "1px",
          }}
        >
          <Keycap keys="Esc" size="xs" />
        </ButtonBase>
      </Box>
    );
  }

  return (
    <Box
      data-ui-navigator-filter="closed"
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        px: "10px",
        height: "30px",
        flexShrink: 0,
      }}
    >
      <Text role="overline" tone="muted">
        {title}
      </Text>
      <Box sx={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        {onFilterOpenChange ? (
          <ButtonBase
            data-ui-navigator-filter-trigger="true"
            aria-label={`Filter ${title.toLowerCase()} (${filterShortcut})`}
            title={`Filter ${title.toLowerCase()} (${filterShortcut})`}
            onClick={(e) => {
              e.stopPropagation();
              onFilterOpenChange(true);
            }}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              height: "22px",
              px: "5px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              color: tokens.text.muted,
              transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
              "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
            }}
          >
            {filterIcon ?? <DefaultSearchGlyph />}
            <Keycap keys={filterShortcut} size="xs" />
          </ButtonBase>
        ) : null}
        {headerActions}
      </Box>
    </Box>
  );
}

/**
 * Shell-owned Left Sidebar Navigator container wrapped in zero-shift `FocusFrame`.
 * Cowboy owns the activity rail, zero-height-when-idle inline filter header,
 * keyboard focus perimeter, and collapsible footer; Providers contribute
 * `SidebarView` trees inside `children`.
 */
export function Navigator({
  views,
  viewsPrefix,
  activeViewId,
  onViewChange,
  title,
  focused = false,
  onActivate,
  headerActions,
  filterOpen = false,
  filterQuery = "",
  filterPlaceholder = "Filter list…",
  filterShortcut = "/",
  filterIcon,
  onFilterOpenChange,
  onFilterQueryChange,
  search,
  footer,
  children,
  sx,
}: NavigatorProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <FocusFrame
      focused={focused}
      radius="flush"
      regionId="navigator"
      onFocusCapture={onActivate}
      onClick={onActivate}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          minWidth: 0,
          bgcolor: tokens.surface.subtle,
          borderRight: `1px solid ${tokens.border.subtle}`,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        data-ui-navigator={focused ? "focused" : "idle"}
        sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, minWidth: 0 }}
      >
        {/* Optional activity switcher rail (omitted in Workspace-First sidebars) */}
        {views && views.length > 0 && onViewChange ? (
          <Box
            role="tablist"
            aria-label="Sidebar views"
            sx={{
              display: "flex",
              alignItems: "center",
              gap: "2px",
              px: "6px",
              height: "34px",
              borderBottom: `1px solid ${tokens.border.subtle}`,
              flexShrink: 0,
              overflowX: "auto",
              overflowY: "hidden",
              scrollbarWidth: "none",
              "&::-webkit-scrollbar": { display: "none" },
            }}
          >
            {views.map((view) => {
              const active = view.id === activeViewId;
              // Activity bar (VS Code style): an icon with its stable digit as a
              // subscript; the group's leader prefix is drawn once at the end of
              // the bar. Current view = tinted fill, never an outline.
              const digit = view.shortcut?.match(/(\d)$/)?.[1];
              return (
                <ButtonBase
                  key={view.id}
                  role="tab"
                  aria-selected={active}
                  aria-label={view.count ? `${view.label} (${String(view.count)})` : view.label}
                  title={view.shortcut ? `${view.label} · ${view.shortcut}` : view.label}
                  onClick={() => onViewChange(view.id)}
                  sx={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    width: "34px",
                    height: "26px",
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: active ? tokens.accent.softBg : "transparent",
                    color: active ? tokens.accent.main : tokens.text.muted,
                    transition: `background-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
                    "&:hover": {
                      bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
                      color: active ? tokens.accent.main : tokens.text.primary,
                    },
                  }}
                >
                  <Box
                    component="span"
                    sx={{ display: "inline-flex", fontSize: "1rem", ml: digit ? "-4px" : 0 }}
                  >
                    {view.icon}
                  </Box>
                  {digit ? (
                    <Box
                      component="span"
                      sx={{
                        position: "absolute",
                        right: "8px",
                        bottom: "4px",
                        fontFamily: UI_FONT_FAMILY.mono,
                        fontSize: "0.56rem",
                        fontWeight: 700,
                        lineHeight: 1,
                        color: active ? tokens.accent.main : tokens.text.muted,
                        opacity: active ? 1 : 0.8,
                      }}
                    >
                      {digit}
                    </Box>
                  ) : null}
                </ButtonBase>
              );
            })}
            {viewsPrefix ? (
              <Keycap
                keys={viewsPrefix}
                size="xs"
                state="inactive"
                sx={{ ml: "auto", mr: "2px" }}
              />
            ) : null}
          </Box>
        ) : null}

        {/* Section title + inline zero-height filter */}
        <NavigatorHeaderRow
          title={title}
          headerActions={headerActions}
          filterOpen={filterOpen}
          filterQuery={filterQuery}
          filterPlaceholder={filterPlaceholder}
          filterShortcut={filterShortcut}
          filterIcon={filterIcon}
          onFilterOpenChange={onFilterOpenChange}
          onFilterQueryChange={onFilterQueryChange}
        />

        {search ? <Box sx={{ px: "8px", pb: "8px", flexShrink: 0 }}>{search}</Box> : null}

        <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: "6px", pb: "10px" }}>
          {children}
        </Box>

        {footer ? (
          <>
            <Divider />
            <Box sx={{ px: "8px", py: "6px", flexShrink: 0 }}>{footer}</Box>
          </>
        ) : null}
      </Box>
    </FocusFrame>
  );
}
