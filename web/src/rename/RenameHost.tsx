import { Box, Popper } from "@mui/material";
import { memo, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useOptionalStage } from "../desktop/tiling/stageContext";
import { productSessionSignal } from "../productSessionEnd";
import { ToastStack, ToastSurface } from "../ui/toast";
import { tooltipStorm } from "../ui/primitives/layerT/tooltipStorm";
import { renameController, type RenameEdit, type RenameTarget } from "./renameController";
import { InlineRenameField, MobileRenameSheet, RenamePopoverContent } from "./RenameFields";
import { renameFallbackAnchor, REVEAL_RENAME_ROW, visibleRenameSlot } from "./renameRouting";

type Destination = { id: number; anchor: HTMLElement; inline: boolean };

function useRenameDestination(
  edit: RenameEdit | null,
  desktop: boolean,
  reveal?: (target: RenameTarget) => void,
) {
  const [destination, setDestination] = useState<Destination | null>(null);
  const id = edit?.id;
  useLayoutEffect(() => {
    if (!edit || !desktop) return undefined;
    let frame = 0;
    let attempts = 0;
    let revealed = false;
    // The command palette and MUI menus restore focus when they close. Wait
    // through that handoff before claiming an input, never retry focus after
    // the editor has been mounted.
    const place = () => {
      attempts++;
      const slot = visibleRenameSlot(edit.target);
      if (slot && attempts >= 2) {
        slot.scrollIntoView({ block: "nearest", inline: "nearest" });
        tooltipStorm.interact(new Event("rename"));
        setDestination({ id: edit.id, anchor: slot, inline: true });
        return;
      }
      if (!revealed && attempts >= 3) {
        revealed = true;
        reveal?.(edit.target);
      }
      const row = revealed && visibleRenameSlot(edit.target, "sidebar");
      if (row && attempts >= 5) {
        row.scrollIntoView({ block: "nearest", inline: "nearest" });
        tooltipStorm.interact(new Event("rename"));
        setDestination({ id: edit.id, anchor: row, inline: true });
        return;
      }
      if (attempts < 24) frame = requestAnimationFrame(place);
      else
        setDestination({ id: edit.id, anchor: renameFallbackAnchor(edit.target), inline: false });
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [id, desktop]);
  return destination?.id === id ? destination : null;
}

function PendingRenameNotice({ edit }: { edit: RenameEdit }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 250);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? (
    <ToastStack>
      <ToastSurface
        variant="info"
        title="Saving name…"
        detail={edit.value.trim()}
        persistent
        role="status"
      />
    </ToastStack>
  ) : null;
}

const PendingRename = memo(function PendingRename({ edit }: { edit: RenameEdit }) {
  const slot =
    visibleRenameSlot(edit.target) ??
    visibleRenameSlot(edit.target, "sidebar") ??
    visibleRenameSlot(edit.target, "title");
  if (!slot) return <PendingRenameNotice edit={edit} />;
  return createPortal(
    <Box
      component="span"
      data-rename-pending=""
      role="status"
      aria-label="Saving name"
      sx={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        height: "1px",
        bgcolor: "primary.main",
        opacity: 0.5,
      }}
    />,
    slot,
  );
});

function DesktopRenameEditor({
  edit,
  destination,
}: {
  edit: RenameEdit;
  destination: Destination;
}) {
  useLayoutEffect(() => {
    if (!destination.inline) return undefined;
    // Folding/removing the edited item may remove its focused DOM node without
    // dispatching blur. Treat that navigation like any other departure.
    const observer = new MutationObserver(() => {
      if (!destination.anchor.isConnected || destination.anchor.closest("[hidden]"))
        renameController.finish(edit.id, "blur");
    });
    // Observe only the direct ancestor chain, not each streaming transcript
    // mutation in the page. Its layout/visibility boundary owns this edit.
    for (let node: HTMLElement | null = destination.anchor; node; node = node.parentElement)
      observer.observe(node, { childList: true, attributes: true, attributeFilter: ["hidden"] });
    return () => observer.disconnect();
  }, [edit.id, destination]);
  if (destination.inline)
    return createPortal(
      <InlineRenameField edit={edit} anchor={destination.anchor} />,
      destination.anchor,
    );
  return (
    <Popper
      open
      anchorEl={destination.anchor}
      placement="bottom-start"
      sx={{ zIndex: (theme) => theme.zIndex.modal }}
    >
      <RenamePopoverContent edit={edit} anchor={destination.anchor} />
    </Popper>
  );
}

function DesktopRenameRequest({ edit }: { edit: RenameEdit }) {
  const stage = useOptionalStage();
  const destination = useRenameDestination(edit, true, (target) => {
    stage?.revealSidebar("workspace");
    window.dispatchEvent(new CustomEvent(REVEAL_RENAME_ROW, { detail: target.key }));
  });
  return destination ? <DesktopRenameEditor edit={edit} destination={destination} /> : null;
}

/** One host per app. No per-row subscriptions or sync observers in the
 * memoized Sessions list. A rename mounts only the actually edited field. */
export function RenameHost({ desktop }: { desktop: boolean }) {
  const snapshot = useSyncExternalStore(renameController.subscribe, renameController.get);
  useLayoutEffect(() => {
    const signal = productSessionSignal();
    const reset = () => renameController.reset();
    signal.addEventListener("abort", reset, { once: true });
    if (signal.aborted) reset();
    return () => signal.removeEventListener("abort", reset);
  }, []);
  return (
    <>
      {snapshot.editing &&
        (desktop ? (
          <DesktopRenameRequest key={snapshot.editing.id} edit={snapshot.editing} />
        ) : (
          <MobileRenameSheet key={snapshot.editing.id} edit={snapshot.editing} />
        ))}
      {snapshot.pending.map((edit) => (
        <PendingRename key={edit.id} edit={edit} />
      ))}
      {snapshot.failures.length > 0 && (
        <ToastStack>
          {snapshot.failures.map((failure) => (
            <ToastSurface
              key={failure.id}
              variant="error"
              title={`Could not rename ${failure.target.kind}`}
              detail={failure.message}
              body={<Box sx={{ overflowWrap: "anywhere" }}>Your name: {failure.value}</Box>}
              persistent
              attributes={{ "data-rename-failure": "" }}
              onDismiss={() => renameController.dismiss(failure.id)}
              actions={[
                { label: "Retry", kind: "primary", onClick: () => renameController.retry(failure) },
              ]}
            />
          ))}
        </ToastStack>
      )}
    </>
  );
}
