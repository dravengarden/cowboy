import {
  AttachFile,
  Check,
  CloseFullscreen,
  KeyboardHide,
  OpenInFull,
  Schedule,
  Send,
} from "@mui/icons-material";
import { Box, Button, DialogContentText, Paper } from "@mui/material";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { flushSync } from "react-dom";
import type { Attachment } from "../attachments";
import { attachmentTrayForSurface } from "../composer/attachmentPresentation";
import {
  beginMobileEditorFocusTransfer,
  releaseMobileComposerFocus,
} from "../composer/mobileComposerFocus";
import type { NativeClipboardImagePasteRequest } from "../composer/nativeClipboardImagePaste";
import {
  type ComposerEditorHandle,
  type ComposerEditorSelection,
  PlatformComposerEditor,
} from "../composer/PlatformComposerEditor";
import { ComposerToolbarSettings } from "../ComposerToolbarSettings";
import { FullscreenComposer } from "../FullscreenComposer";
import { haptic } from "../haptic";
import { isImeKeyEvent } from "../imeKey";
import { Kbd } from "../Kbd";
import {
  MobileComposerAccessoryButton,
  MobileComposerAccessoryDock,
} from "../MobileComposerAccessoryDock";
import { MobileComposerFormatActions } from "../MobileComposerFormatActions";
import { mobileComposerFocusMotion, mobileComposerPanelFrameSx } from "../mobileComposerPrimitives";
import {
  mobileComposerOutlineColor,
  mobileFocusedComposerFill,
  mobileFocusedComposerSurfaceSx,
} from "../mobileComposerSurface";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import type { AvailableCommand } from "../protocol";
import { ConfirmSheet } from "../Sheet";
import type { QueuedMessage } from "../store/types";
import { setVimMode } from "../vimModeStore";
import { AttachmentPreviews } from "./AttachmentPreviews";
import { ComposeBar } from "./PendingComposeBar";
import { addPendingEditFiles, pastePendingEditClipboardImages } from "./pendingRowHelpers";

export interface PendingRowEditViewProps {
  desktop: boolean;
  touchInput: boolean;
  keyboardOpen: boolean;
  kind: "queued" | "draft";
  sessionId: string;
  message: QueuedMessage;
  commands: () => AvailableCommand[];
  draft: string;
  editAttachments: Attachment[];
  editAttachmentsPending: boolean;
  vim: boolean;
  overlayOpen: boolean;
  mobileToolbarSettingsOpen: boolean;
  hasEditSelection: boolean;
  mobileToolbarIds: readonly string[];
  confirmDiscardEdit: boolean;
  rowRef: RefObject<HTMLDivElement | null>;
  editorRef: RefObject<ComposerEditorHandle | null>;
  overlayEditorRef: RefObject<ComposerEditorHandle | null>;
  editFileInputRef: RefObject<HTMLInputElement | null>;
  onSchedule?: (() => void) | undefined;
  onResumeKeyboardSurface?: (() => void) | undefined;
  setEditAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setOverlayOpen: Dispatch<SetStateAction<boolean>>;
  setMobileToolbarSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setHasEditSelection: Dispatch<SetStateAction<boolean>>;
  setConfirmDiscardEdit: Dispatch<SetStateAction<boolean>>;
  updateEditDraft: (next: string) => void;
  persistEdit: () => Promise<boolean>;
  saveEdit: () => Promise<void>;
  requestSaveEdit: () => void;
  requestDiscardEdit: () => void;
  discardEdit: () => void;
  sendDraftFromEdit: () => Promise<void>;
  scheduleDraftFromEdit: () => Promise<void>;
  hideMobileEditKeyboard: () => void;
}

const mobileEditPaperSx = {
  borderRadius: mobileComposerPanelFrameSx.borderRadius,
  bgcolor: "transparent",
  borderColor: mobileComposerOutlineColor,
  transition: `border-color ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}, background-color ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}, box-shadow ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}`,
  // Match the primary card: visualViewport is the keyboard authority.
  // Do not wait for :focus-within — iOS can move DOM focus to body
  // while the keyboard and caret stay up.
  "&[data-mobile-keyboard-open='true']": {
    ...mobileFocusedComposerSurfaceSx,
    backgroundImage: "none",
  },
  "&[data-mobile-keyboard-open='true'] [data-mobile-editor-area]": {
    bgcolor: mobileFocusedComposerFill,
    backgroundImage: "none",
    flex: "0 1 auto",
    maxHeight: "min(42dvh, 22rem)",
    overflow: "hidden",
  },
  "&[data-mobile-keyboard-open='true'] [data-mobile-editor-area] .cm-theme-none, &[data-mobile-keyboard-open='true'] [data-mobile-editor-area] .cm-editor, &[data-mobile-keyboard-open='true'] [data-mobile-editor-area] .cm-scroller, &[data-mobile-keyboard-open='true'] [data-mobile-editor-area] .cm-content":
    {
      bgcolor: mobileFocusedComposerFill,
      backgroundImage: "none",
      WebkitOverflowScrolling: "auto",
    },
  "&[data-mobile-keyboard-open='true'] [data-mobile-editor-area] .cm-scroller": {
    flex: "0 1 auto",
    minHeight: 0,
    height: "auto",
    maxHeight: "min(42dvh, 22rem)",
    overflowX: "hidden",
    overflowY: "auto",
    scrollPaddingBlock: "12px",
    overscrollBehavior: "contain",
    touchAction: "pan-y pinch-zoom",
  },
  "& [data-mobile-composer-accessory]": {
    flexShrink: 0,
  },
} as const;

function PendingRowFullscreenEdit({
  props,
  editSendable,
  editTrayAttachments,
  addEditFiles,
  pasteEditClipboardImages,
}: {
  props: PendingRowEditViewProps;
  editSendable: boolean;
  editTrayAttachments: Attachment[];
  addEditFiles: (
    files: File[],
    options?: { preserveFocus?: boolean; selection?: ComposerEditorSelection },
  ) => void;
  pasteEditClipboardImages: (request: NativeClipboardImagePasteRequest) => Promise<void>;
}): React.JSX.Element {
  const { touchInput, desktop } = props;
  return (
    <FullscreenComposer
      editorRef={props.overlayEditorRef}
      value={props.draft}
      onChange={props.updateEditDraft}
      onSubmit={(): void => {
        if (props.touchInput) {
          void props
            .persistEdit()
            .then((saved) => {
              if (saved) props.setOverlayOpen(false);
            })
            .catch(() => undefined);
        } else void props.saveEdit().catch(() => undefined);
      }}
      onSaveDraft={(): void => {
        if (props.touchInput) {
          void props
            .persistEdit()
            .then((saved) => {
              if (saved) props.setOverlayOpen(false);
            })
            .catch(() => undefined);
        } else void props.saveEdit().catch(() => undefined);
      }}
      onCollapse={(): void => {
        void props
          .persistEdit()
          .then((saved) => {
            if (saved) props.setOverlayOpen(false);
          })
          .catch(() => undefined);
      }}
      onAttach={(): void => props.editFileInputRef.current?.click()}
      onPasteFiles={(files, selection): void =>
        addEditFiles(
          files,
          selection === undefined ? { preserveFocus: true } : { preserveFocus: true, selection },
        )
      }
      onPasteClipboardImages={pasteEditClipboardImages}
      sessionId={props.sessionId}
      commands={props.commands}
      placeholder="Edit message…"
      sendable={editSendable}
      // The originating accessory tap owns exactly one focus transfer.
      autoFocus={false}
      focusEndOnMount={desktop}
      showCollapse={false}
      submitLabel={touchInput ? "Collapse editor" : "Save changes"}
      saveOnly={props.desktop}
      submitIcon={touchInput ? <CloseFullscreen /> : <Check />}
      vim={props.vim}
      onVimMode={setVimMode}
      onDiscard={props.discardEdit}
      attachmentsSlot={
        editTrayAttachments.length > 0 ? (
          <AttachmentPreviews
            attachments={editTrayAttachments}
            onRemove={(id): void =>
              props.setEditAttachments((prev) => prev.filter((a) => a.id !== id))
            }
          />
        ) : undefined
      }
    />
  );
}

function PendingRowMobileEditDock({
  props,
  editSendable,
  pasteEditClipboardImages,
  expandMobileEdit,
}: {
  props: PendingRowEditViewProps;
  editSendable: boolean;
  pasteEditClipboardImages: (request: NativeClipboardImagePasteRequest) => Promise<void>;
  expandMobileEdit: () => void;
}): React.JSX.Element {
  const { kind, message, sendDraftFromEdit, hideMobileEditKeyboard, editAttachmentsPending } =
    props;
  const editFormatActions = (
    <MobileComposerFormatActions
      commandIds={
        props.hasEditSelection
          ? ["undo", "redo", "bold", "italic", "code", "link"]
          : [...props.mobileToolbarIds]
      }
      editorRef={props.editorRef}
      onAttach={(): void => props.editFileInputRef.current?.click()}
      onPasteImages={pasteEditClipboardImages}
      onCustomize={(): void => {
        releaseMobileComposerFocus();
        props.setMobileToolbarSettingsOpen(true);
      }}
    />
  );
  return (
    <MobileComposerAccessoryDock
      embedded
      mode={props.hasEditSelection ? "selection" : "insert"}
      formatActions={editFormatActions}
      utilityActions={
        <>
          <MobileComposerAccessoryButton
            title="Attach file"
            onClick={(): void => props.editFileInputRef.current?.click()}
          >
            <AttachFile />
          </MobileComposerAccessoryButton>
          {props.kind === "draft" && props.onSchedule && (
            <MobileComposerAccessoryButton
              title={message.schedule ? "Reschedule send" : "Schedule send"}
              disabled={!editSendable}
              onClick={(): void => {
                haptic();
                void props.scheduleDraftFromEdit().catch(() => undefined);
              }}
            >
              <Schedule />
            </MobileComposerAccessoryButton>
          )}
          {props.kind === "draft" && (
            <MobileComposerAccessoryButton title="Expand editor" onClick={expandMobileEdit}>
              <OpenInFull />
            </MobileComposerAccessoryButton>
          )}
        </>
      }
      fixedAction={
        <MobileComposerAccessoryButton
          title="Hide keyboard"
          preserveEditorFocus={false}
          disabled={editAttachmentsPending}
          onClick={hideMobileEditKeyboard}
        >
          <KeyboardHide />
        </MobileComposerAccessoryButton>
      }
      primaryLabel={kind === "draft" ? "Send draft" : "Expand editor"}
      primaryDisabled={kind === "draft" ? !editSendable : false}
      onPrimary={kind === "draft" ? sendDraftFromEdit : expandMobileEdit}
      primaryIcon={kind === "draft" ? <Send /> : <OpenInFull />}
    />
  );
}

function PendingRowDiscardEditSheet({
  open,
  kind,
  onClose,
  onDiscard,
}: {
  open: boolean;
  kind: "queued" | "draft";
  onClose: () => void;
  onDiscard: () => void;
}): React.JSX.Element {
  return (
    <ConfirmSheet
      open={open}
      onClose={onClose}
      title="Discard message edits?"
      actions={
        <>
          <Button onClick={onClose}>
            Keep editing
            <Kbd keys="Esc" />
          </Button>
          <Button color="error" onClick={onDiscard}>
            Discard changes
            <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
          </Button>
        </>
      }
    >
      <DialogContentText>
        Your unsaved changes to this {kind === "queued" ? "queued message" : "draft"} will be lost.
      </DialogContentText>
    </ConfirmSheet>
  );
}

function PendingRowInlineEditFooter({
  props,
  editSendable,
  pasteEditClipboardImages,
  expandMobileEdit,
}: {
  props: PendingRowEditViewProps;
  editSendable: boolean;
  pasteEditClipboardImages: (request: NativeClipboardImagePasteRequest) => Promise<void>;
  expandMobileEdit: () => void;
}): React.JSX.Element {
  return props.desktop ? (
    <ComposeBar
      desktop={props.desktop}
      dead={false}
      sendable={editSendable}
      attachments={props.editAttachments}
      onRemoveAttachment={(id): void =>
        props.setEditAttachments((prev) => prev.filter((a) => a.id !== id))
      }
      onTrigger={(t): void => props.editorRef.current?.insertTrigger(t)}
      onAttach={(): void => props.editFileInputRef.current?.click()}
      onSend={props.requestSaveEdit}
      submitLabel="Save changes"
      submitShortcut="save"
      submitIcon={<Check />}
      onExpand={(): void => props.setOverlayOpen(true)}
    />
  ) : (
    <PendingRowMobileEditDock
      props={props}
      editSendable={editSendable}
      pasteEditClipboardImages={pasteEditClipboardImages}
      expandMobileEdit={expandMobileEdit}
    />
  );
}

function PendingRowInlineEditorSurface({
  props,
  editTrayAttachments,
  addEditFiles,
}: {
  props: PendingRowEditViewProps;
  editTrayAttachments: Attachment[];
  addEditFiles: (
    files: File[],
    options?: { preserveFocus?: boolean; selection?: ComposerEditorSelection },
  ) => void;
}): React.JSX.Element {
  const { desktop, touchInput, onResumeKeyboardSurface } = props;
  return (
    <Box
      data-mobile-editor-area={touchInput ? "true" : undefined}
      onPointerDown={
        touchInput
          ? (): void => {
              onResumeKeyboardSurface?.();
            }
          : undefined
      }
      sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      {props.touchInput && editTrayAttachments.length > 0 && (
        <AttachmentPreviews
          attachments={editTrayAttachments}
          onRemove={(id): void =>
            props.setEditAttachments((previous) =>
              previous.filter((attachment) => attachment.id !== id),
            )
          }
        />
      )}
      <PlatformComposerEditor
        ref={props.editorRef}
        value={props.draft}
        borderless
        {...(props.touchInput ? { endInset: 36 } : {})}
        vim={props.touchInput ? false : props.vim}
        focusEndOnMount={desktop}
        onVimMode={setVimMode}
        onChange={props.updateEditDraft}
        onSubmit={props.desktop ? undefined : props.requestSaveEdit}
        sessionId={props.sessionId}
        commands={props.commands}
        placeholder="Edit message…"
        onPasteFiles={(files): void => addEditFiles(files, { preserveFocus: true })}
        onSelectionChange={props.setHasEditSelection}
        onEscape={(): boolean => {
          if (props.desktop) props.requestDiscardEdit();
          else props.hideMobileEditKeyboard();
          return true;
        }}
      />
    </Box>
  );
}

export function PendingRowEditView(props: PendingRowEditViewProps): React.JSX.Element {
  const { touchInput, draft, editAttachments, editAttachmentsPending } = props;
  const editSendable = (!!draft.trim() || editAttachments.length > 0) && !editAttachmentsPending;
  const editTrayAttachments = attachmentTrayForSurface(editAttachments, draft);
  const activeEditEditor = (): ComposerEditorHandle | null =>
    props.overlayEditorRef.current ?? props.editorRef.current;

  const addEditFiles = (
    files: File[],
    options: { preserveFocus?: boolean; selection?: ComposerEditorSelection } = {},
  ): void =>
    addPendingEditFiles({
      sessionId: props.sessionId,
      kind: props.kind,
      messageId: props.message.id,
      files,
      options,
      activeEditEditor,
      setEditAttachments: props.setEditAttachments,
    });

  const pasteEditClipboardImages = (request: NativeClipboardImagePasteRequest): Promise<void> =>
    pastePendingEditClipboardImages({
      sessionId: props.sessionId,
      kind: props.kind,
      messageId: props.message.id,
      request,
      activeEditEditor,
      setEditAttachments: props.setEditAttachments,
    });

  const expandMobileEdit = (): void => {
    haptic();
    const selection = props.editorRef.current?.getSelection();
    beginMobileEditorFocusTransfer();
    flushSync(() => props.setOverlayOpen(true));
    if (selection) props.overlayEditorRef.current?.focusSelection(selection);
    else props.overlayEditorRef.current?.focusEnd();
  };

  return (
    <>
      {/* One file input for BOTH the inline edit and the overlay's attach button. */}
      <input
        ref={props.editFileInputRef}
        type="file"
        accept="image/*,text/*,application/pdf,.md,.json,.csv,.log"
        multiple
        hidden
        onChange={(e): void => {
          addEditFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <Paper
        ref={props.rowRef}
        variant="outlined"
        tabIndex={props.desktop ? -1 : undefined}
        data-mobile-focus-composer={props.touchInput ? "true" : undefined}
        data-mobile-pending-editor={touchInput ? "true" : undefined}
        data-mobile-keyboard-open={props.touchInput && props.keyboardOpen ? "true" : undefined}
        sx={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          ...(props.desktop
            ? { p: 0.75, border: 0, borderRadius: 0, bgcolor: "transparent" }
            : mobileEditPaperSx),
        }}
        onKeyDownCapture={
          props.desktop
            ? (event): void => {
                if (event.key !== "Escape" || isImeKeyEvent(event.nativeEvent)) return;
                if (!props.editorRef.current?.escapeBelongsToApp()) return;
                event.preventDefault();
                event.stopPropagation();
                props.requestDiscardEdit();
              }
            : undefined
        }
      >
        {/* Inline editor — hidden while the focused overlay owns the edit. */}
        {!props.overlayOpen && (
          <PendingRowInlineEditorSurface
            props={props}
            editTrayAttachments={editTrayAttachments}
            addEditFiles={addEditFiles}
          />
        )}
        {!props.overlayOpen && (
          <PendingRowInlineEditFooter
            props={props}
            editSendable={editSendable}
            pasteEditClipboardImages={pasteEditClipboardImages}
            expandMobileEdit={expandMobileEdit}
          />
        )}
      </Paper>
      {props.overlayOpen && (
        <PendingRowFullscreenEdit
          props={props}
          editSendable={editSendable}
          editTrayAttachments={editTrayAttachments}
          addEditFiles={addEditFiles}
          pasteEditClipboardImages={pasteEditClipboardImages}
        />
      )}
      <ComposerToolbarSettings
        open={props.mobileToolbarSettingsOpen}
        onClose={(): void => props.setMobileToolbarSettingsOpen(false)}
      />
      <PendingRowDiscardEditSheet
        open={props.confirmDiscardEdit}
        kind={props.kind}
        onClose={(): void => props.setConfirmDiscardEdit(false)}
        onDiscard={props.discardEdit}
      />
    </>
  );
}
