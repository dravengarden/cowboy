import { cssTint, tokenVar } from "../../ui/themes/variables";
import { UI_RADIUS, uiSize } from "../../ui/tokens/designTokens";
import { uiFocusItemSx } from "../../ui/primitives/focusStyles";
import { Box, Divider, Stack, Typography } from "@mui/material";
import { useId, useLayoutEffect } from "react";
import type React from "react";
import { desktopSize } from "../../surface/desktopSize";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import {
  InputPickerFooter,
  InputPickerSearchBar,
} from "../../ui/workbench/InputPickerChrome";
import { DesktopKeycap, DesktopShortcut } from "./DesktopKeycap";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
  inputPickerMotionKey,
} from "./inputPickerNavigation";
import type { ShortcutRow } from "./shortcutCatalog";

export function KeySequence({ keys }: { keys: string[] }): React.JSX.Element {
  return (
    <Stack
      data-shortcut-reference
      direction="row"
      spacing={0.4}
      alignItems="center"
      flexWrap="wrap"
      useFlexGap
    >
      {keys.map((key, index) =>
        key.includes("+") ? (
          <DesktopShortcut key={`${key}-${String(index)}`} shortcut={key} />
        ) : (
          <DesktopKeycap key={`${key}-${String(index)}`} keyLabel={key} />
        ),
      )}
    </Stack>
  );
}

export function ShortcutSection({
  title,
  rows,
  active = false,
}: {
  title: string;
  rows: ShortcutRow[];
  active?: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const id = useId();
  return (
    <Box
      sx={{
        border: 1,
        borderColor: cssTint(
          active ? tokenVar("accent.solid") : tokenVar("text.primary"),
          active ? 0.34 : 0.72,
        ),
        borderRadius: 2,
        bgcolor: cssTint(
          active ? tokenVar("accent.solid") : tokenVar("surface.canvas"),
          active ? 0.055 : 0.28,
        ),
        overflow: "hidden",
      }}
    >
      <Typography
        variant="overline"
        color={active ? "primary.main" : "text.secondary"}
        sx={{ display: "block", px: 1.5, py: 1, fontWeight: 750, lineHeight: 1 }}
      >
        {title}
      </Typography>
      <Divider />
      {rows.map((row, index) => (
        <Box
          key={`${row.title}-${String(index)}`}
          id={`${id}-shortcut-${index}`}
          tabIndex={-1}
          data-shortcut-catalog-row=""
          data-desktop-claims={INPUT_PICKER_CLAIMS}
          sx={{
            minHeight: desktopSize(46),
            px: 1.5,
            py: 0.8,
            display: "grid",
            gridTemplateColumns: "minmax(118px, auto) 1fr",
            alignItems: "center",
            gap: 1.5,
            borderTop: index === 0 ? 0 : 1,
            borderColor: "divider",
            scrollMarginTop: uiSize(92),
            borderRadius: uiSize(UI_RADIUS.control - 1),
            ...uiFocusItemSx(true, false),
            "&[data-shortcut-catalog-cursor], &:focus-visible": {
              ...uiFocusItemSx(true),
              bgcolor: tokens.accent.softBg,
            },
          }}
        >
          <KeySequence keys={row.keys} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={650}>
              {row.title}
            </Typography>
            {row.description && (
              <Typography variant="caption" color="text.secondary">
                {row.description}
              </Typography>
            )}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

const CATALOG_ROW = "[data-shortcut-catalog-row]";

function catalogBody(search: HTMLElement | null): HTMLElement | null {
  return search?.closest<HTMLElement>("[data-desktop-modal-keys='own']") ?? null;
}

function catalogRows(body: HTMLElement | null): HTMLElement[] {
  return [...(body?.querySelectorAll<HTMLElement>(CATALOG_ROW) ?? [])];
}

function catalogCursor(rows: readonly HTMLElement[]): HTMLElement | undefined {
  return (
    rows.find((row) => row === document.activeElement) ??
    rows.find((row) => row.hasAttribute("data-shortcut-catalog-cursor")) ??
    rows[0]
  );
}

/** The shortcut reference is read-only: L enters the highlighted row for
 * reading, never executes the shortcut described by that row. */
function markCatalogCursor(
  rows: readonly HTMLElement[],
  next: HTMLElement | undefined,
  { focus = false, scroll = true }: { focus?: boolean; scroll?: boolean } = {},
): void {
  for (const row of rows) row.toggleAttribute("data-shortcut-catalog-cursor", row === next);
  if (focus) next?.focus({ preventScroll: true });
  if (scroll) next?.scrollIntoView({ block: "nearest" });
}

function moveCatalogCursor(body: HTMLElement | null, delta: number, focus: boolean) {
  const rows = catalogRows(body);
  const current = catalogCursor(rows);
  const index = current ? rows.indexOf(current) : 0;
  markCatalogCursor(rows, rows[Math.max(0, Math.min(rows.length - 1, index + delta))], { focus });
}

function catalogHalfPage(body: HTMLElement | null): number {
  const height = body?.querySelector<HTMLElement>(CATALOG_ROW)?.offsetHeight ?? 0;
  const viewport = body?.parentElement?.clientHeight ?? 0;
  return height ? Math.max(1, Math.floor(viewport / height / 2)) : 8;
}

export function ShortcutsFilterBar({
  inputRef,
  query,
  onChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  useLayoutEffect(() => {
    const rows = catalogRows(catalogBody(inputRef.current));
    markCatalogCursor(rows, rows[0], { scroll: false });
  }, [query, inputRef]);
  return (
    <Box
      sx={{
        px: uiSize(8),
        pt: uiSize(6),
        position: "sticky",
        top: 0,
        zIndex: 1,
        bgcolor: tokens.surface.panel,
      }}
    >
      <InputPickerSearchBar
        inputRef={inputRef}
        fullWidth
        value={query}
        onChange={(event): void => onChange(event.target.value)}
        onKeyDown={(event): void => {
          const native = event.nativeEvent;
          if (desktopImeOwnsKey(native)) {
            event.stopPropagation();
            return;
          }
          const motion = inputPickerMotionKey(native);
          const body = catalogBody(inputRef.current);
          if (motion) {
            consumeInputPickerKey(event);
            if (motion === "h") {
              if (event.repeat) return;
              if (query) onChange("");
              else body?.parentElement?.focus({ preventScroll: true });
            } else if (motion === "l") {
              if (event.repeat) return;
              const rows = catalogRows(body);
              markCatalogCursor(rows, catalogCursor(rows), { focus: true });
            } else
              moveCatalogCursor(body, inputPickerMotionDelta(motion, catalogHalfPage(body)), false);
            return;
          }
          const key = shortcutKey(native);
          if (
            key === "Escape" &&
            query.length > 0 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey
          ) {
            consumeInputPickerKey(event);
            if (event.repeat) return;
            onChange("");
          }
        }}
        placeholder="Filter shortcuts… (press / to focus)"
        inputProps={{
          "aria-label": "Filter keyboard shortcuts",
          "data-desktop-escape": "close",
          "data-desktop-vim": "off",
          "data-desktop-claims": INPUT_PICKER_CLAIMS,
        }}
      />
      <InputPickerFooter
        hints={[
          { keys: "⌃J/K", label: "Move" },
          { keys: "⌃H", label: query ? "Clear" : "Back" },
          { keys: "⌃L", label: "Read" },
        ]}
        sx={{ mt: uiSize(4) }}
      />
    </Box>
  );
}

export function handleShortcutsDialogKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  searchRef: React.RefObject<HTMLInputElement | null>,
  bodyRef: React.RefObject<HTMLDivElement | null>,
  pendingGo: React.MutableRefObject<number>,
): void {
  if (document.activeElement === searchRef.current) return;
  const native = event.nativeEvent;
  if (desktopImeOwnsKey(native)) {
    event.stopPropagation();
    return;
  }
  const motion = inputPickerMotionKey(native);
  if (motion) {
    consumeInputPickerKey(event);
    pendingGo.current = 0;
    const body = bodyRef.current;
    if (motion === "h") {
      if (!event.repeat) searchRef.current?.focus({ preventScroll: true });
    } else if (motion === "l") {
      if (!event.repeat) {
        const rows = catalogRows(body);
        markCatalogCursor(rows, catalogCursor(rows), { focus: true });
      }
    } else moveCatalogCursor(body, inputPickerMotionDelta(motion, catalogHalfPage(body)), true);
    return;
  }
  if (event.metaKey || event.altKey) return;
  const key = shortcutKey(native);
  if (key === null) return;
  const scroller = bodyRef.current?.parentElement ?? null;
  if (event.ctrlKey && !event.shiftKey) {
    const lower = key.toLowerCase();
    if (scroller && (lower === "f" || lower === "b")) {
      const dir = lower === "f" ? 1 : -1;
      scroller.scrollBy({ top: dir * scroller.clientHeight * 0.9 });
      event.preventDefault();
      event.stopPropagation();
    }
    pendingGo.current = 0;
    return;
  }
  if (event.ctrlKey) return;
  if (key === "/") {
    pendingGo.current = 0;
    event.preventDefault();
    event.stopPropagation();
    searchRef.current?.focus();
    return;
  }
  if (!scroller) return;
  if (key === "g" && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const now = Date.now();
    if (pendingGo.current && now - pendingGo.current <= 1200) {
      pendingGo.current = 0;
      const rows = catalogRows(bodyRef.current);
      markCatalogCursor(rows, rows[0], { focus: true, scroll: false });
      scroller.scrollTo({ top: 0 });
    } else {
      pendingGo.current = now;
    }
    return;
  }
  pendingGo.current = 0;
  if (key === "G") {
    const rows = catalogRows(bodyRef.current);
    markCatalogCursor(rows, rows.at(-1), { focus: true, scroll: false });
    scroller.scrollTo({ top: scroller.scrollHeight });
    event.preventDefault();
    event.stopPropagation();
  } else if (key === "j" || key === "k") {
    consumeInputPickerKey(event);
    moveCatalogCursor(bodyRef.current, key === "j" ? 1 : -1, true);
  } else if (key === "h" || key === "l") {
    consumeInputPickerKey(event);
    if (event.repeat) return;
    if (key === "h") searchRef.current?.focus({ preventScroll: true });
    else {
      const rows = catalogRows(bodyRef.current);
      markCatalogCursor(rows, catalogCursor(rows), { focus: true });
    }
  }
}
