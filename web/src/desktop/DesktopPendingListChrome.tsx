import { Box } from "@mui/material";
import { Add } from "@mui/icons-material";
import type { QueuedMessage } from "../store/types";
import { Action, Keycap, StatusGlyph, Text, uiSize } from "../ui";
import { firstLinePreview } from "./promptBuffer";

/** Compatibility chrome for the shared PendingPanel's Desktop-only adapter.
 * The cockpit itself renders PromptPendingList beneath the companion row. */
export function DesktopPendingHeaderTrailing({
  kind,
  reordering,
}: {
  kind: "queued" | "draft";
  visuallyCollapsed: boolean;
  reordering: boolean;
}) {
  return (
    <Box sx={{ display: "flex", gap: uiSize(5), alignItems: "center" }}>
      <Keycap keys={kind === "queued" ? "␣Q" : "␣D"} />
      {reordering && (
        <Text role="caption" tone="secondary">
          J/K move · Esc done
        </Text>
      )}
    </Box>
  );
}

export function DesktopPendingHeaderSummary({
  kind,
  items,
  reordering,
  activeEditId,
  editingHeld,
}: {
  kind: "queued" | "draft";
  items: readonly QueuedMessage[];
  reordering: boolean;
  activeEditId?: string | null | undefined;
  editingHeld?: boolean | undefined;
}) {
  return (
    <>
      {!reordering && items[0] && (
        <Box sx={{ flex: 1, minWidth: 0 }} data-desktop-pending-preview>
          <Text role="caption" tone="muted" truncate>
            {firstLinePreview(items[0].text)}
          </Text>
        </Box>
      )}
      {activeEditId && <StatusGlyph status="target" label="Editing in Prompt" />}
      {kind === "queued" && editingHeld && (
        <StatusGlyph status="interrupted" label="Auto-drain held" />
      )}
    </>
  );
}

export function DesktopEmptyDraftsRow({ onNewDraft }: { onNewDraft?: (() => void) | undefined }) {
  return (
    <Box
      data-desktop-empty-drafts-row
      sx={{ display: "flex", gap: uiSize(8), alignItems: "center", p: uiSize(8) }}
    >
      <Text role="caption" tone="muted">
        No session drafts
      </Text>
      {onNewDraft && (
        <Action shortcut="N" icon={<Add />} onClick={onNewDraft}>
          New draft
        </Action>
      )}
    </Box>
  );
}

/** Handle `DESKTOP_PENDING_ROW_EDIT_EVENT` bubbling up from a focused row. */
export function handleDesktopPendingRowEditEvent(
  event: Event,
  items: readonly QueuedMessage[],
  onEditRow?: (msg: QueuedMessage, entryMode: "insert" | "normal") => void,
): void {
  if (!onEditRow) return;
  const detail = (event as CustomEvent<{ entryMode?: "insert" | "normal" }>).detail;
  const item =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-desktop-item]")
      : null;
  const id = item?.dataset.desktopItem;
  if (!id) return;
  const found = items.find((entry) => entry.id === id);
  if (!found || found.id.startsWith("opt-") || found.status !== undefined) return;
  event.preventDefault();
  onEditRow(found, detail?.entryMode ?? "normal");
}
