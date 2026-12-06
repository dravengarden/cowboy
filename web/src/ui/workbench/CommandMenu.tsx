import { Box, type SxProps, type Theme } from "@mui/material";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { UI_RADIUS, uiSize } from "../tokens/designTokens";
import { Field } from "../primitives/Field";
import { Keycap } from "../primitives/Keycap";
import { KeyClaim } from "../primitives/KeyClaim";
import { isBareEscape } from "../primitives/KeyScope";
import { Divider, Surface, Text } from "../primitives/layout";
import { Row } from "../primitives/Row";
import { useUiTokens } from "../primitives/useUiTokens";
import { CloseAction } from "./CloseAction";

export interface CommandMenuItem {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly icon?: ReactNode | undefined;
  readonly shortcut?: string | undefined;
  readonly disabledReason?: string | undefined;
}

export interface CommandMenuProps {
  items: readonly CommandMenuItem[];
  placeholder?: string | undefined;
  onRun: (item: CommandMenuItem) => void;
  onClose?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

function CommandMenuFooter({ count }: { count: number }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        px: uiSize(12),
        py: uiSize(7),
        bgcolor: tokens.surface.subtle,
        borderRadius: `0 0 ${String(UI_RADIUS.panel)}px ${String(UI_RADIUS.panel)}px`,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10) }}>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
          <Keycap keys="↑↓" size="xs" />
          <Keycap keys="⌃J/⌃K" size="xs" />
          <Text role="micro" tone="muted">
            Move
          </Text>
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
          <Keycap keys="↵" size="xs" />
          <Text role="micro" tone="muted">
            Run
          </Text>
        </Box>
      </Box>
      <Text role="micro" tone="muted" tabular>
        {`${String(count)} commands`}
      </Text>
    </Box>
  );
}

/** The grouped result rows; a disabled command's key is dimmed (R2-06). */
function CommandMenuList({
  filtered,
  activeIndex,
  onRun,
}: {
  filtered: readonly CommandMenuItem[];
  activeIndex: number;
  onRun: (item: CommandMenuItem) => void;
}): React.JSX.Element {
  let lastGroup = "";
  return (
    <>
    {filtered.length === 0 ? (
      <Box sx={{ py: uiSize(20), textAlign: "center" }}>
        <Text role="caption" tone="muted">
          No matching commands
        </Text>
      </Box>
    ) : (
      filtered.map((item, idx) => {
        const showGroup = item.group !== lastGroup;
        lastGroup = item.group;
        const focused = idx === activeIndex;
        return (
          <Box key={item.id}>
            {showGroup ? (
              <Box sx={{ px: uiSize(10), pt: idx === 0 ? "2px" : uiSize(8), pb: uiSize(3) }}>
                <Text role="overline" tone="muted">
                  {item.group}
                </Text>
              </Box>
            ) : null}
            <Row
              leading={item.icon}
              title={item.title}
              subtitle={item.disabledReason ?? item.subtitle}
              focused={focused}
              selected={focused}
              disabled={Boolean(item.disabledReason)}
              trailing={
                item.shortcut ? (
                  <Keycap
                    keys={item.shortcut}
                    size="xs"
                    // R2-06/C-06: a disabled command's key does nothing — dimmed.
                    state={item.disabledReason ? "inactive" : focused ? "active" : "available"}
                  />
                ) : undefined
              }
              onClick={() => {
                if (!item.disabledReason) onRun(item);
              }}
            />
          </Box>
        );
      })
    )}
    </>
  );
}

/**
 * Keyboard-first Command Palette / searchable picker. The search field takes
 * focus on mount (R2-06), so a keyboard open works at once: arrows or `⌃J/⌃K`
 * move the highlight, `Enter` runs, `Esc` closes. Keys are handled on the
 * palette root, so they keep working after a click inside it.
 */
export function CommandMenu({
  items,
  placeholder = "Type a command, surface, or session…",
  onRun,
  onClose,
  sx,
}: CommandMenuProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    // R2-06/R3-16: only a bare `Esc` closes — `⇧Esc` (Chrome Task Manager),
    // `⌘⇧Esc`, a held `Esc` and IME keys are not ours.
    if (isBareEscape(event.nativeEvent)) {
      event.preventDefault();
      onClose?.();
      return;
    }
    if (filtered.length === 0) return;
    // The palette search owns every printable key (L74, FOCUS.md "Modals":
    // arrows move the highlight, Enter runs, one Esc closes). Only the
    // intentional Vim overrides `⌃J`/`⌃K` step as well; bare j/k/l/G type.
    const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    const lk = event.key.toLowerCase();
    if (event.key === "ArrowDown" || (ctrlOnly && lk === "j")) {
      event.preventDefault();
      setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
    } else if (event.key === "ArrowUp" || (ctrlOnly && lk === "k")) {
      event.preventDefault();
      setActiveIndex((prev) => Math.max(0, prev - 1));
    } else if (
      event.key === "Enter" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      const target = filtered[activeIndex];
      if (target && !target.disabledReason) {
        event.preventDefault();
        // A held Enter never runs the command twice (R2-06).
        if (!event.repeat) onRun(target);
      }
    }
  };

  return (
    <Box
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      // R2-06/L82: a modal popup — the one exclusive-layer marker and its role.
      role="dialog"
      aria-label="Command Palette"
      data-ui-exclusive-layer=""
      data-ui-command-menu=""
      sx={{ width: "100%", maxWidth: uiSize(740), outline: "none" }}
    >
    {/* L74: the palette's `Esc` (its CloseAction) is the one live `Esc`;
        every Close cap outside it dims while it is open. */}
    <KeyClaim keys={["Esc"]} active={onClose !== undefined}>
    <Surface
      variant="elevated"
      radius="panel"
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          width: "100%",
          maxWidth: uiSize(740),
          maxHeight: "calc(100vh - 32px)",
          overflow: "hidden",
          boxShadow: tokens.shadow.overlay,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box sx={{ p: uiSize(10), display: "flex", alignItems: "center", gap: uiSize(6) }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Field value={query} onChange={setQuery} placeholder={placeholder} />
        </Box>
        {onClose ? <CloseAction subject="Command Palette" onClick={onClose} /> : null}
      </Box>
      <Divider />
      <Box sx={{ maxHeight: `min(${uiSize(460)}, 60vh)`, minHeight: 0, flex: "1 1 auto", overflowY: "auto", p: uiSize(6) }}>
        <CommandMenuList filtered={filtered} activeIndex={activeIndex} onRun={onRun} />
      </Box>
      <Divider />
      <CommandMenuFooter count={filtered.length} />
    </Surface>
    </KeyClaim>
    </Box>
  );
}
