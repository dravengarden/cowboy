import { cssTint, tokenVar } from "../../ui/themes/variables";
import { UI_ICON, UI_TYPE } from "../../ui/tokens/designTokens";
import { Search } from "@mui/icons-material";
import { Box, Divider, InputBase, Stack, Typography } from "@mui/material";
import type React from "react";
import { desktopSize } from "../../surface/desktopSize";
import { DESKTOP_INSET_RADIUS } from "../DesktopEmbeddedControl";
import { DesktopKeycap, DesktopShortcut } from "./DesktopKeycap";
import { desktopImeOwnsKey } from "./imeShortcut";
import type { ShortcutRow } from "./shortcutCatalog";
import { workspaceCommandKey } from "./workspaceCommandKey";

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
        key.includes("+")
          ? <DesktopShortcut key={`${key}-${String(index)}`} shortcut={key} />
          : <DesktopKeycap key={`${key}-${String(index)}`} keyLabel={key} />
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
          }}
        >
          <KeySequence keys={row.keys} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={650}>{row.title}</Typography>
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


export function ShortcutsFilterBar({
  inputRef,
  query,
  onChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <Box sx={{ px: 1.5, pt: 1.25 }}>
      <Box
        sx={{
          minHeight: desktopSize(38),
          px: 1.25,
          display: "flex",
          alignItems: "center",
          gap: 1,
          border: 1,
          borderColor: cssTint(tokenVar("text.primary"), 0.9),
          borderRadius: `${DESKTOP_INSET_RADIUS}px`,
          bgcolor: cssTint(tokenVar("surface.panel"), 0.52),
          "&:focus-within": {
            borderColor: "primary.main",
            bgcolor: "background.paper",
          },
        }}
      >
        <Search aria-hidden sx={{ fontSize: UI_ICON.xs, color: "text.secondary" }} />
        <InputBase
          inputRef={inputRef}
          fullWidth
          value={query}
          onChange={(event): void => onChange(event.target.value)}
          onKeyDown={(event): void => {
            if (desktopImeOwnsKey(event.nativeEvent)) return;
            if (event.key === "Escape" && query.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              onChange("");
            }
          }}
          placeholder="Filter shortcuts… (press / to focus)"
          inputProps={{
            "aria-label": "Filter keyboard shortcuts",
            "data-desktop-escape": "close",
            "data-desktop-vim": "off",
          }}
          sx={{ fontSize: UI_TYPE.md }}
        />
      </Box>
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
  if (desktopImeOwnsKey(native) || event.metaKey || event.altKey) return;
  const key = workspaceCommandKey(native);
  const scroller = bodyRef.current?.parentElement ?? null;
  if (event.ctrlKey && !event.shiftKey) {
    const lower = key.toLowerCase();
    if (scroller && ["d", "u", "f", "b"].includes(lower)) {
      const dir = lower === "d" || lower === "f" ? 1 : -1;
      const share = lower === "d" || lower === "u" ? 0.5 : 0.9;
      scroller.scrollBy({ top: dir * scroller.clientHeight * share });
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
      scroller.scrollTo({ top: 0 });
    } else {
      pendingGo.current = now;
    }
    return;
  }
  pendingGo.current = 0;
  if (key === "G") {
    scroller.scrollTo({ top: scroller.scrollHeight });
    event.preventDefault();
    event.stopPropagation();
  } else if (key === "j" || key === "k") {
    scroller.scrollBy({ top: key === "j" ? 64 : -64 });
    event.preventDefault();
    event.stopPropagation();
  }
}


