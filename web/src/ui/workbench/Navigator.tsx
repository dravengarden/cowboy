import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { UI_FONT_FAMILY, UI_RADIUS, uiSize, UI_TYPE } from "../tokens/designTokens";
import { FocusFrame } from "../primitives/FocusFrame";
import { Divider, Text } from "../primitives/layout";
import { Keycap } from "../primitives/Keycap";
import { KeyClaim } from "../primitives/KeyClaim";
import { ChoiceMenu } from "./ChoiceMenu";
import { ChromeAction } from "./ChromeAction";
import { ChromeGroup } from "./ChromeGroup";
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
  /** Leader chord shown on the view switcher (views are picked with its digits). */
  viewsChord?: string | undefined;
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
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ width: uiSize(13), height: uiSize(13), flexShrink: 0 }}
    >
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
  titleNode,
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
  /** Replaces the overline title (e.g. the view switcher). */
  titleNode?: ReactNode | undefined;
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
      // The open filter consumes Esc itself (L74): its cap is the live one.
      <KeyClaim keys={["Esc"]} active>
        <Box
          data-ui-navigator-filter="open"
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            px: uiSize(8),
            height: uiSize(32),
            flexShrink: 0,
            borderBottom: `1px solid ${tokens.accent.softBorder}`,
            bgcolor: tokens.accent.focusFill,
          }}
        >
          <Box
            component="span"
            sx={{ display: "inline-flex", color: tokens.accent.fg, flexShrink: 0 }}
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
              fontSize: UI_TYPE.sm,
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
      </KeyClaim>
    );
  }

  return (
    <Box
      data-ui-navigator-filter="closed"
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: uiSize(8),
        px: uiSize(10),
        height: uiSize(30),
        flexShrink: 0,
      }}
    >
      {/* The title yields width to the actions: they keep their keys, a long
          title truncates. */}
      <Box sx={{ display: "flex", alignItems: "center", minWidth: 0, flex: "1 1 auto" }}>
        {titleNode ?? (
          <Text role="overline" tone="muted">
            {title}
          </Text>
        )}
      </Box>
      {onFilterOpenChange || headerActions ? (
        <ChromeGroup label={`${title} actions`}>
          {onFilterOpenChange ? (
            <ChromeAction
              label={`Filter ${title.toLowerCase()}`}
              icon={filterIcon ?? <DefaultSearchGlyph />}
              shortcut={filterShortcut}
              onClick={() => onFilterOpenChange(true)}
            />
          ) : null}
          {headerActions}
        </ChromeGroup>
      ) : null}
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
  viewsChord,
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
  const [viewMenuOpen, setViewMenuOpen] = useState(false);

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
        {/* Section title + inline zero-height filter */}
        <NavigatorHeaderRow
          title={title}
          titleNode={
            views && views.length > 0 && onViewChange ? (
              // The section title IS the view switcher (FOCUS.md "Sidebar views"):
              // one ChoiceMenu chip, `␣S` then the view's digit — no extra row.
              <ChoiceMenu
                label="Sidebar view"
                chord={viewsChord ?? "␣S"}
                align="start"
                appearance="title"
                options={views.map((view) => ({
                  id: view.id,
                  title: view.label,
                  short: view.label,
                  icon: (
                    <Box
                      component="span"
                      sx={{ display: "inline-flex", fontSize: UI_TYPE.lg, lineHeight: 0 }}
                    >
                      {view.icon}
                    </Box>
                  ),
                  detail: view.count !== undefined ? `${String(view.count)} items` : undefined,
                }))}
                value={activeViewId ?? views[0]!.id}
                onChange={(id) => onViewChange(id)}
                open={viewMenuOpen}
                onOpenChange={setViewMenuOpen}
              />
            ) : undefined
          }
          headerActions={headerActions}
          filterOpen={filterOpen}
          filterQuery={filterQuery}
          filterPlaceholder={filterPlaceholder}
          filterShortcut={filterShortcut}
          filterIcon={filterIcon}
          onFilterOpenChange={onFilterOpenChange}
          onFilterQueryChange={onFilterQueryChange}
        />

        {search ? <Box sx={{ px: uiSize(8), pb: uiSize(8), flexShrink: 0 }}>{search}</Box> : null}

        <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: uiSize(6), pb: uiSize(10) }}>
          {children}
        </Box>

        {footer ? (
          <>
            <Divider />
            <Box sx={{ px: uiSize(8), py: uiSize(6), flexShrink: 0 }}>{footer}</Box>
          </>
        ) : null}
      </Box>
    </FocusFrame>
  );
}
