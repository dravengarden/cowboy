import { uiSize, UI_TYPE } from "../tokens/designTokens";
import { Box, type SxProps, type Theme } from "@mui/material";
import { type ReactNode, useCallback, useRef } from "react";
import { useUiTokens } from "./useUiTokens";

export interface CollectionItem {
  readonly id: string;
}

export interface CollectionProps<T extends CollectionItem> {
  items: readonly T[];
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onSelect?: ((item: T) => void) | undefined;
  renderItem: (item: T, state: { active: boolean; index: number }) => ReactNode;
  ariaLabel: string;
  empty?: ReactNode | undefined;
  gap?: number | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Keyboard- and Vim-navigable collection container (`j`/`k`, arrows, `gg`/`G`,
 * `Enter`/`l`) decoupled from row presentation so any Provider can plug in
 * `Row` without reimplementing list navigation.
 */
export function Collection<T extends CollectionItem>({
  items,
  activeId,
  onActiveChange,
  onSelect,
  renderItem,
  ariaLabel,
  empty,
  gap = 2,
  sx,
}: CollectionProps<T>): React.JSX.Element {
  const tokens = useUiTokens();
  const pendingG = useRef(false);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): void => {
      if (items.length === 0) return;
      const idx = Math.max(
        0,
        items.findIndex((item) => item.id === activeId),
      );

      if (event.key === "g" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (pendingG.current) {
          event.preventDefault();
          pendingG.current = false;
          const first = items[0];
          if (first) onActiveChange(first.id);
        } else {
          pendingG.current = true;
        }
        return;
      }
      pendingG.current = false;

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        const next = items[Math.min(items.length - 1, idx + 1)];
        if (next) onActiveChange(next.id);
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        const prev = items[Math.max(0, idx - 1)];
        if (prev) onActiveChange(prev.id);
      } else if (event.key === "G" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        const last = items[items.length - 1];
        if (last) onActiveChange(last.id);
      } else if ((event.key === "Enter" || event.key === "l") && onSelect) {
        const current = items[idx];
        if (current) {
          event.preventDefault();
          onSelect(current);
        }
      }
    },
    [items, activeId, onActiveChange, onSelect],
  );

  if (items.length === 0) {
    return (
      <Box
        sx={{
          py: uiSize(20),
          px: uiSize(12),
          textAlign: "center",
          color: tokens.text.muted,
          fontSize: UI_TYPE.md,
        }}
      >
        {empty ?? "Nothing here yet."}
      </Box>
    );
  }

  return (
    <Box
      role="listbox"
      tabIndex={0}
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          gap: uiSize(gap),
          outline: "none",
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {items.map((item, index) => (
        <Box key={item.id} role="option" aria-selected={item.id === activeId}>
          {renderItem(item, { active: item.id === activeId, index })}
        </Box>
      ))}
    </Box>
  );
}
