import type React from "react";
import { flushSync } from "react-dom";
import type { SessionAction } from "../agentCommands";
import type { Attachment } from "../attachments";
import { InlineImageActions, type useInlineImageSelection } from "../composerImageSelection";
import { SessionActionConfirmDialog } from "../ComposerSheet";
import type { ScheduleTarget, useComposerSurfaces } from "../composerSurfaces";
import type { DeliveryTarget } from "../currentTurnDelivery";
import { DeliveryPicker } from "../DeliveryPicker";
import { DraftMoveSurfaces } from "../DraftMoveSurfaces";
import { FullscreenComposer } from "../FullscreenComposer";
import { importantHaptic } from "../haptic";
import type { useNetworkActionState } from "../NetworkActionFeedback";
import { AttachmentPreviews } from "../PendingPanel";
import type { AvailableCommand } from "../protocol";
import { providerName } from "../providerPresentation";
import type { SessionContext } from "../sessionContext";
import type { QueuedMessage } from "../store/types";
import { cancelTurn, pauseQueueConfirmed } from "./useComposerStoreController";
import { StopConfirmDialog } from "./ComposerSessionControls";
import { beginMobileEditorFocusTransfer } from "./mobileComposerFocus";
import type { NativeClipboardImagePasteRequest } from "./nativeClipboardImagePaste";
import type { ComposerEditorHandle, ComposerEditorSelection } from "./PlatformComposerEditor";

export interface ComposerOverlaysProps {
  sessionId: string;
  touchInput: boolean;
  busy: boolean;
  starting: boolean;
  paused: boolean;
  sendable: boolean;
  currentTurnAvailable: boolean;
  wrapUpAvailable: boolean;
  currentContextReady: boolean;
  supportsCurrentTurn: boolean;
  queue: QueuedMessage[];
  nextAgentContext: SessionContext | undefined;
  availableCommands: AvailableCommand[];
  provider: string;
  providerVersion: string | undefined;
  providerDigest: string | undefined;
  text: string;
  setText: (next: string) => void;
  initialDraftText: React.MutableRefObject<string>;
  messagePlaceholder: string;
  fullscreenTrayAttachments: Attachment[];
  removeAttachment: (id: string) => void;
  addFiles: (
    files: File[],
    options?: { preserveFocus?: boolean; selection?: ComposerEditorSelection },
  ) => void;
  pasteClipboardImages: (request: NativeClipboardImagePasteRequest) => Promise<void>;
  editorRef: React.RefObject<ComposerEditorHandle | null>;
  queueBtnRef: React.RefObject<HTMLButtonElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  surfaces: ReturnType<typeof useComposerSurfaces>;
  deliveryAnchor: HTMLElement | null;
  closeDeliveryPicker: () => void;
  deliveryChoice: <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => void;
  deliverySourceCurrent: () => boolean;
  submitWithFeedback: (onSucceeded?: () => void) => void;
  submitFeedback: ReturnType<typeof useNetworkActionState>;
  submitTracked: () => Promise<void> | null;
  dismissAfterMobileDelivery: () => void;
  onSubmitted?: (() => void) | undefined;
  jumpToFront: () => void;
  addToCurrentTurn: (target?: DeliveryTarget, nextCheckpoint?: boolean) => void;
  addWrapUpPrompt: (target?: DeliveryTarget) => void;
  requestDelivery: (onSucceeded?: () => void) => void;
  saveDraft: () => void;
  setScheduleTarget: (target: ScheduleTarget | null) => void;
  imgSel: ReturnType<typeof useInlineImageSelection>["imgSel"];
  closeImgSel: ReturnType<typeof useInlineImageSelection>["closeImgSel"];
  imagePreviewTap: ReturnType<typeof useInlineImageSelection>["imagePreviewTap"];
  imageDeleteTap: ReturnType<typeof useInlineImageSelection>["imageDeleteTap"];
  cmdConfirm: SessionAction | null;
  confirmSessionAction: () => Promise<void>;
  composeFs: boolean;
  cancelOpen: boolean;
  moveSrcId: string | null;
}

function ComposerFullscreenOverlay(props: ComposerOverlaysProps): React.JSX.Element {
  const {
    composeFs,
    editorRef,
    text,
    setText,
    requestDelivery,
    surfaces,
    queueBtnRef,
    saveDraft,
    setScheduleTarget,
    busy,
    queue,
    nextAgentContext,
    starting,
    paused,
    initialDraftText,
    fileInputRef,
    addFiles,
    pasteClipboardImages,
    sessionId,
    availableCommands,
    messagePlaceholder,
    sendable,
    fullscreenTrayAttachments,
    removeAttachment,
  } = props;
  return (
    <>
      {composeFs && (
        <FullscreenComposer
          // SHARE the composer's editor handle so addFiles/submit/clear hit the
          // fullscreen editor while it's mounted (the inline one is unmounted) —
          // otherwise a pasted image attaches but inserts no inline thumbnail.
          editorRef={editorRef}
          // The expand tap already focused this editor in-gesture (flushSync), which
          // is what ARMS the iOS long-press menu — so skip the programmatic timer
          // focus (it would re-focus over it and could disarm the menu).
          autoFocus={false}
          // Mounts fresh on open, seeding from the CURRENT in-progress text (like
          // the edit overlay) so inline text carries in; markdown stays literal.
          value={text}
          onChange={setText}
          onSubmit={(): void => requestDelivery(() => surfaces.setFullscreen(false))}
          sendButtonRef={queueBtnRef}
          onSaveDraft={(): void => {
            saveDraft();
            surfaces.setFullscreen(false);
          }}
          onSchedule={(): void => setScheduleTarget({ id: undefined, initial: null })}
          submitLabel={
            busy || queue.length > 0
              ? "Send…"
              : nextAgentContext
                ? "Send & switch"
                : starting || paused
                  ? "Enqueue"
                  : "Send"
          }
          onCollapse={(): void => {
            // Carry fullscreen edits back to the inline editor. The inline editor
            // REMOUNTS on close (it only renders while !composeFs) and seeds from
            // initialDraftText (its uncontrolled seed) — so refresh that ref to the
            // current text first, else closing reverts to the pre-expand text
            // ("展开/收缩 state 不同步"). Can't feed `text` as the inline value: it'd
            // re-apply on every keystroke and bounce the iOS caret (see line ~500).
            initialDraftText.current = text;
            // The fullscreen editor is the current focus owner. Replace it with
            // the compact editor synchronously inside this same user gesture,
            // then restore its exact selection before UIKit ends the keyboard
            // transaction. A delayed effect or focusEnd() loses the user's caret.
            const selection = editorRef.current?.getSelection();
            beginMobileEditorFocusTransfer();
            flushSync(() => surfaces.setFullscreen(false));
            if (selection) editorRef.current?.focusSelection(selection);
            else editorRef.current?.focusEnd();
          }}
          onAttach={(): void => fileInputRef.current?.click()}
          onPasteFiles={(files, selection): void =>
            addFiles(
              files,
              selection === undefined
                ? { preserveFocus: true }
                : { preserveFocus: true, selection },
            )
          }
          onPasteClipboardImages={pasteClipboardImages}
          sessionId={sessionId}
          commands={(): AvailableCommand[] => availableCommands}
          placeholder={messagePlaceholder}
          sendable={sendable}
          attachmentsSlot={
            fullscreenTrayAttachments.length > 0 ? (
              <AttachmentPreviews
                attachments={fullscreenTrayAttachments}
                onRemove={removeAttachment}
              />
            ) : undefined
          }
        />
      )}
      {/* Stop-confirm for the editor's Esc-to-stop (only fires while busy). The
          navbar's Stop button keeps its own copy in SessionControls; both reuse
          StopConfirmDialog and only one is ever open at a time. */}
    </>
  );
}

export function ComposerOverlays(props: ComposerOverlaysProps): React.JSX.Element {
  const {
    sessionId,
    touchInput,
    busy,
    starting,
    paused,
    currentTurnAvailable,
    wrapUpAvailable,
    currentContextReady,
    supportsCurrentTurn,
    queue,
    provider,
    providerVersion,
    providerDigest,
    surfaces,
    deliveryAnchor,
    closeDeliveryPicker,
    deliveryChoice,
    deliverySourceCurrent,
    submitWithFeedback,
    submitFeedback,
    submitTracked,
    dismissAfterMobileDelivery,
    onSubmitted,
    jumpToFront,
    addToCurrentTurn,
    addWrapUpPrompt,
    imgSel,
    closeImgSel,
    imagePreviewTap,
    imageDeleteTap,
    cmdConfirm,
    confirmSessionAction,
    cancelOpen,
    moveSrcId,
  } = props;
  return (
    <>
      {/* One-shot delivery actions share the same picker. */}
      <DeliveryPicker
        sessionId={sessionId}
        anchor={deliveryAnchor}
        busy={busy}
        steerReady={currentTurnAvailable}
        wrapUpReady={wrapUpAvailable}
        contextReady={currentContextReady}
        disallowSteer={!supportsCurrentTurn}
        paused={paused}
        queueCount={queue.length}
        onClose={closeDeliveryPicker}
        onNextTurn={deliveryChoice(() => submitWithFeedback(() => surfaces.setFullscreen(false)))}
        onQueueFront={deliveryChoice(jumpToFront)}
        onSteer={deliveryChoice(addToCurrentTurn)}
        onWrapUp={deliveryChoice(addWrapUpPrompt)}
        onSendAndPause={deliveryChoice(() => {
          void submitFeedback.run(async () => {
            await pauseQueueConfirmed(sessionId);
            // The editor may change while the pause is acknowledged.
            if (!deliverySourceCurrent()) return;
            const confirmation = submitTracked();
            if (confirmation === null) return;
            await confirmation;
            dismissAfterMobileDelivery();
            surfaces.setFullscreen(false);
            onSubmitted?.();
          });
        })}
        onStop={(): void => {
          // Replaces the picker in the slot.
          surfaces.open({ kind: "stop" });
        }}
      />
      {/* Inline-image actions are deliberately non-modal. MUI Popover is built on
          Modal/FocusTrap, which steals CM6 focus and closes the iOS keyboard as
          soon as the image is tapped. Popper keeps the active editor and native
          selection alive while still positioning this toolbar by the image. */}
      <InlineImageActions
        imgSel={imgSel}
        closeImgSel={closeImgSel}
        imagePreviewTap={imagePreviewTap}
        imageDeleteTap={imageDeleteTap}
      />
      {/* Confirm for the session-lifecycle actions. Compact sends the agent's
          slash-command; Clear is a cowboy session RESET (fresh agent context).
          Both meaningfully change context, so neither fires on a bare tap; Clear
          is styled destructive (it discards the agent's memory of the chat). */}
      {cmdConfirm !== null && (
        <SessionActionConfirmDialog
          action={cmdConfirm}
          sessionId={sessionId}
          provider={providerName(provider, providerVersion, providerDigest)}
          activeTurn={busy || starting}
          disableRestoreFocus={touchInput && cmdConfirm.kind === "reset"}
          onClose={(): void => surfaces.close("context")}
          onConfirm={confirmSessionAction}
        />
      )}
      {/* Mobile fullscreen compose (the ↗ on touch). A near-full-screen sheet for
          comfortable long-form writing — the first-class editor + future home of a
          markdown / rich-text toolbar + preview. Shares the composer's `text` +
          attachments; the inline editor is hidden while this is open (xor), so the
          shared editorRef points at the one mounted here. */}
      <ComposerFullscreenOverlay {...props} />
      {cancelOpen && (
        <StopConfirmDialog
          open
          onClose={(): void => surfaces.close("stop")}
          onConfirm={(): void => {
            importantHaptic();
            cancelTurn(sessionId);
            surfaces.close("stop");
          }}
        />
      )}
      {/* Owned here (not in the drafts panel) so the undo snackbar survives
          when moving the LAST draft unmounts that panel. */}
      <DraftMoveSurfaces
        sessionId={sessionId}
        moveSrcId={moveSrcId}
        closeMove={(): void => surfaces.close("move")}
      />
    </>
  );
}
