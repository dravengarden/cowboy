import { ScrollEdges } from "@cowboy/app-shell";
import { WarningAmber } from "@mui/icons-material";
import { Box, Popover, Stack } from "@mui/material";
import { type ReactNode, useId, useRef, useState } from "react";
import { stripImageTokens } from "../attachments";
import { canCheckDelivery, nativeDeliveryReason } from "../nativeDeliveryState";
import { requestPickSession } from "../sessionPickRequest";
import { ConfirmSheet } from "../Sheet";
import type { HeldSession } from "../syncStatus";
import {
  Action,
  ChromeAction,
  OpensChevron,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiFocusSurfaceSx,
  uiSize,
  useFocusLayerTop,
  useUiTokens,
} from "../ui";
import { UI_VIEWPORT_MARGIN_PX } from "../ui/tokens/designTokens";
import {
  discardQueued,
  heldDeliveryDetails,
  notify,
  retryQueued,
  saveHeldDeliveryAsDraft,
} from "../useDeliveryAndQueueStore";
import {
  DESKTOP_FOCUS_LAYER_ATTRIBUTE,
  DESKTOP_STATUS_CLEARANCE,
  useDesktopFocusLayer,
  useTopDesktopFocusLayer,
} from "./desktopLayerFocusStore";
import { useDesktopSessionById } from "./useDesktopStoreControllers";
import { useOptionalStage } from "./tiling/stageContext";
import { sessionAvailable } from "./tiling/stageModel";
import { captureLegacyJumpPosition } from "./stage/legacyJumplistCommands";
import { desktopJumplist } from "./sessionVisits";
import { pushJump } from "./stage/jumplistStore";
import { useDesktopAttention } from "./attention";

export function heldAttentionLabel(count: number): string {
  return count === 1 ? "1 message needs attention" : `${count} messages need attention`;
}

/** The status bar button is independent of the transport's Retry action.
 * Native button focus is its keyboard path; there is no reconnect keycap. */
export function HeldMessagesPopover({
  count,
  children,
}: {
  count: number;
  children: (close: () => void) => ReactNode;
}) {
  const tokens = useUiTokens();
  const anchor = useRef<HTMLSpanElement>(null);
  const [opened, setOpened] = useState(false);
  const id = useId();
  const open = opened && count > 0;
  useDesktopFocusLayer(
    {
      id,
      kind: "popup",
      label: "Held messages",
      hints: [
        { keys: "Tab", label: "Move" },
        { keys: "Enter", label: "Action" },
        { keys: "Esc", label: "Close" },
      ],
    },
    open,
  );
  const live = useFocusLayerTop(id, open);
  const top = useTopDesktopFocusLayer();
  const close = () => setOpened(false);
  if (count === 0) return null;
  const label = heldAttentionLabel(count);
  return (
    <>
      <Box
        component="span"
        ref={anchor}
        data-desktop-held-attention
        sx={{ display: "inline-flex", flexShrink: 0 }}
      >
        <ChromeAction
          label={label}
          text={
            <Box component="span" sx={{ whiteSpace: "nowrap" }}>
              {label}
            </Box>
          }
          icon={<WarningAmber />}
          tone="warning"
          opens
          popup={{ id, open }}
          disabled={!!top && top.id !== id && top.kind !== "leader"}
          onClick={() => setOpened(!open)}
        />
      </Box>
      <Popover
        open={open}
        anchorEl={anchor.current}
        onClose={close}
        marginThreshold={UI_VIEWPORT_MARGIN_PX}
        anchorOrigin={{ vertical: "top", horizontal: "right" }}
        transformOrigin={{ vertical: "bottom", horizontal: "right" }}
        slotProps={{
          root: { [DESKTOP_FOCUS_LAYER_ATTRIBUTE]: id } as object,
          paper: {
            id,
            role: "dialog",
            "aria-label": "Held messages",
            "data-ui-exclusive-layer": "",
            "data-desktop-held-messages": "",
            sx: {
              width: uiSize(440),
              maxWidth: `calc(100vw - ${UI_VIEWPORT_MARGIN_PX * 2}px)`,
              maxHeight: `min(calc(100dvh - max(36px, ${DESKTOP_STATUS_CLEARANCE}) - ${UI_VIEWPORT_MARGIN_PX * 2}px), 62dvh)`,
              mt: `calc(-1 * (${UI_VIEWPORT_MARGIN_PX}px + max(0px, 36px - ${DESKTOP_STATUS_CLEARANCE})))`,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              borderRadius: `${UI_RADIUS.panel}px`,
              bgcolor: tokens.surface.panel,
              ...uiFocusSurfaceSx(live),
            },
          } as object,
        }}
      >
        <Box
          component="h2"
          sx={{
            m: 0,
            px: uiSize(12),
            pt: uiSize(10),
            pb: uiSize(4),
            fontSize: UI_TYPE.base,
            fontWeight: UI_WEIGHT.heading,
          }}
        >
          {label}
        </Box>
        <Box
          sx={{
            minHeight: 0,
            overflowY: "auto",
            overscrollBehavior: "contain",
            p: uiSize(10),
          }}
        >
          <Stack gap={uiSize(10)}>{open ? children(close) : null}</Stack>
          <ScrollEdges />
        </Box>
      </Popover>
    </>
  );
}

type HeldDetail = ReturnType<typeof heldDeliveryDetails>[number];

export function HeldMessageCard({
  row,
  canGo,
  pending,
  onGo,
  onRetry,
  onDraft,
  onDiscard,
}: {
  row: HeldDetail;
  canGo: boolean;
  pending?: "draft" | "discard" | null;
  onGo: () => void;
  onRetry: () => void;
  onDraft: () => void;
  onDiscard: () => void;
}) {
  const tokens = useUiTokens();
  const summary =
    stripImageTokens(row.text).trim() ||
    (row.attachments > 0 ? "Attachment-only message" : "Unconfirmed delivery");
  return (
    <Stack
      data-desktop-held-message={row.id}
      gap={uiSize(6)}
      sx={{
        p: uiSize(8),
        bgcolor: tokens.surface.subtle,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.control}px`,
      }}
    >
      <Box
        sx={{
          fontSize: UI_TYPE.sm,
          display: "-webkit-box",
          WebkitLineClamp: 3,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
          overflowWrap: "anywhere",
        }}
      >
        {summary}
      </Box>
      {row.attachments > 0 && (
        <Box sx={{ color: tokens.text.secondary, fontSize: UI_TYPE.xs }}>
          {row.attachments} {row.attachments === 1 ? "attachment" : "attachments"}
        </Box>
      )}
      {row.currentTurn && <Box sx={{ fontSize: UI_TYPE.sm }}>{nativeDeliveryReason(row)}</Box>}
      <Stack direction="row" flexWrap="wrap" gap={uiSize(4)}>
        <Action trailingIcon={<OpensChevron />} disabled={!canGo} onClick={onGo}>
          Go
        </Action>
        {canCheckDelivery(row) && <Action variant="primary" disabled={!!pending} onClick={onRetry}>
          {row.currentTurn ? "Check receipt" : "Retry"}
        </Action>}
        {!row.nativeConsumeSource && <Action
          pending={pending === "draft"}
          disabled={!!pending || !row.canSaveDraft}
          onClick={onDraft}
        >
          Save as draft
        </Action>}
        <Action
          variant="danger"
          pending={pending === "discard"}
          disabled={!!pending}
          onClick={onDiscard}
        >
          Discard
        </Action>
      </Stack>
    </Stack>
  );
}

/** The exact originating session and operation id fence every action. A
 * settled row or a new active session must never be acted on accidentally. */
function HeldDeliveryRow({
  sessionId,
  row,
  canGo,
  onGo,
}: {
  sessionId: string;
  row: HeldDetail;
  canGo: boolean;
  onGo: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<"draft" | "discard" | null>(null);
  const running = useRef(false);
  const stillHeld = () => heldDeliveryDetails(sessionId).find((item) => item.id === row.id);
  const act = async (kind: "draft" | "discard") => {
    const current = stillHeld();
    if (running.current || !current || (kind === "draft" && !current.canSaveDraft)) return;
    running.current = true;
    setPending(kind);
    try {
      await (kind === "draft"
        ? saveHeldDeliveryAsDraft(sessionId, row.id)
        : discardQueued(sessionId, row.id));
    } catch (error) {
      notify(
        `Could not ${kind === "draft" ? "save held message as draft" : "discard held message"}: ${String(error)}`,
        "warning",
      );
    } finally {
      running.current = false;
      setPending(null);
      setConfirming(false);
    }
  };
  return (
    <>
      <HeldMessageCard
        row={row}
        canGo={canGo}
        pending={pending}
        onGo={onGo}
        onRetry={() => {
          if (running.current || !stillHeld()) return;
          try {
            retryQueued(sessionId, row.id);
          } catch (error) {
            notify(`Could not retry held message: ${String(error)}`, "warning");
          }
        }}
        onDraft={() => void act("draft")}
        onDiscard={() => {
          if (!running.current && stillHeld()) setConfirming(true);
        }}
      />
      {confirming && (
        <ConfirmSheet
          open
          onClose={() => {
            if (!running.current) setConfirming(false);
          }}
          title="Discard unconfirmed message?"
          confirm={{
            label: "Discard",
            color: "error",
            busy: pending === "discard",
            onConfirm: () => act("discard"),
          }}
        >
          This removes the selected local unconfirmed delivery, not a server-accepted message.
        </ConfirmSheet>
      )}
    </>
  );
}

function HeldSessionGroup({ session, onGo }: { session: HeldSession; onGo: (id: string) => void }) {
  const meta = useDesktopSessionById(session.id);
  const rows = heldDeliveryDetails(session.id).filter((row) => session.ids.includes(row.id));
  if (!rows.length) return null;
  return (
    <Stack data-desktop-held-session={session.id} gap={uiSize(6)}>
      <Box sx={{ fontSize: UI_TYPE.sm, fontWeight: UI_WEIGHT.heading, overflowWrap: "anywhere" }}>
        {meta?.title || session.id}
      </Box>
      {rows.map((row) => (
        <HeldDeliveryRow
          key={row.id}
          sessionId={session.id}
          row={row}
          canGo={sessionAvailable(meta)}
          onGo={() => onGo(session.id)}
        />
      ))}
    </Stack>
  );
}

function useGoToHeldSession() {
  const stage = useOptionalStage();
  const attention = useDesktopAttention();
  return (id: string) => {
    attention?.cancelAutoReturn();
    if (!stage) {
      captureLegacyJumpPosition();
      requestPickSession(id);
      return;
    }
    if (id !== stage.rootKey) {
      // The ordinary stage picker captures the precise origin before
      // navigation; the app's visit recording pushes it on actual arrival.
      stage.nav.pick(id);
      return;
    }
    // The Prompt may be pinned to another session within this root. Go can
    // still select its session tab, which is a stage-local jump.
    const nav = stage.nav.navigation;
    const origin = nav.captureLocation();
    stage.nav.cancelPending();
    void Promise.resolve(nav.openSession(id, "held-messages", false))
      .then((opened) => {
        const destination = nav.captureLocation();
        if (
          opened &&
          origin &&
          (origin.itemId !== destination?.itemId || origin.paneId !== destination?.paneId)
        )
          desktopJumplist().update((state) => pushJump(state, origin));
      })
      .catch((error) => notify(`Could not open session: ${String(error)}`, "warning"));
  };
}

/** The existing store is read only when the popup is open. The status bar
 * itself needs only the compact held-session identity summary. */
export function HeldMessagesStatus({ sessions }: { sessions: readonly HeldSession[] }) {
  const go = useGoToHeldSession();
  const count = sessions.reduce((sum, session) => sum + session.ids.length, 0);
  return (
    <HeldMessagesPopover count={count}>
      {(close) =>
        sessions.map((session) => (
          <HeldSessionGroup
            key={session.id}
            session={session}
            onGo={(id) => {
              close();
              go(id);
            }}
          />
        ))
      }
    </HeldMessagesPopover>
  );
}
