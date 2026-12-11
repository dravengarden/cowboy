import { Box, Stack } from "@mui/material";
import { useLayoutEffect, useRef } from "react";
import { CockpitTextField } from "../desktop/modalCockpitViews";
import { Sheet } from "../Sheet";
import { useDialogInputFocus } from "../useDialogInputFocus";
import { useSheetKeyboardDiagnostics } from "../sheetKeyboardDiagnostics";
import { Action, UI_RADIUS, uiFocusControlSx, uiSize } from "../ui";
import { FocusedContextDock } from "../ui/primitives/ContextDock";
import { restoreContextDockFocus } from "../ui/primitives/layerT/contextDockHosts";
import { tooltipStorm } from "../ui/primitives/layerT/tooltipStorm";
import { tokenVar } from "../ui/themes/variables";
import {
  renameController,
  type RenameEdit,
  renameKeyIntent,
  renameValue,
} from "./renameController";
import { SidebarRenameFrame, sidebarRenameInputSx } from "./SidebarRenameFrame";

function useRenameField(edit: RenameEdit, restore?: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const endedAt = useRef(0);
  function finish(reason: "save" | "cancel" | "blur") {
    if (reason !== "cancel" && input.current) renameController.change(edit.id, input.current.value);
    if (renameController.finish(edit.id, reason) && reason !== "blur") restore?.();
  }
  return {
    input,
    finish,
    props: {
      value: edit.value,
      autoComplete: "off",
      enterKeyHint: "done" as const,
      name: "cowboy-rename-title",
      "aria-label": `Rename ${edit.target.kind}`,
      "aria-invalid": Boolean(edit.validation),
      "data-rename-input": "",
      "data-desktop-claims": "Enter Esc",
      // The ordinary native Vim field still enters Insert. Its Escape is a
      // transaction cancel, not the first half of a two-stage modal escape.
      "data-desktop-escape": "close",
      "data-desktop-keys": "own",
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        renameController.change(edit.id, event.target.value),
      onCompositionStart: () => {
        composing.current = true;
        endedAt.current = 0;
      },
      onCompositionEnd: () => {
        composing.current = false;
        endedAt.current = Date.now();
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        const intent = renameKeyIntent(event.nativeEvent, composing.current, endedAt.current);
        // Don't let a row, menu or sheet act on the candidate-selection key.
        event.stopPropagation();
        if (!intent) return;
        event.preventDefault();
        finish(intent);
      },
    },
  };
}

function focusOrigin(anchor: HTMLElement) {
  const owner =
    anchor.closest<HTMLElement>("[data-desktop-item], [role='treeitem'], [role='tab']") ??
    anchor.parentElement?.querySelector<HTMLElement>("[data-rename-trigger] button") ??
    anchor.closest<HTMLElement>("[data-desktop-region]");
  if (owner?.isConnected) owner.focus({ preventScroll: true });
}

export function InlineRenameField({ edit, anchor }: { edit: RenameEdit; anchor: HTMLElement }) {
  const field = useRenameField(edit, () => focusOrigin(anchor));
  const sidebar = anchor.hasAttribute("data-rename-row-slot");
  const validationId = `rename-validation-${edit.id}`;
  const owner =
    anchor.closest<HTMLElement>("[data-desktop-item], [role='treeitem'], [role='tab']") ?? anchor;
  useLayoutEffect(() => {
    owner.setAttribute("data-ui-inline-editing", "");
    // This is a clip-safe field, not the Desktop root's default un-inset
    // native-input halo. The edited row alone lends its title lane.
    const hadField = anchor.hasAttribute("data-ui-field");
    anchor.setAttribute("data-ui-field", "");
    const input = field.input.current;
    input?.focus({ preventScroll: true });
    input?.select();
    // Never refocus after a later blur. The departing input must not steal
    // focus back from the user's next item or composer.
    return () => {
      owner.removeAttribute("data-ui-inline-editing");
      if (!hadField) anchor.removeAttribute("data-ui-field");
      if (document.activeElement === owner) restoreContextDockFocus(tooltipStorm, owner);
    };
  }, [field.input, owner, anchor]);
  const input = (
    <Box
      component="input"
      ref={field.input}
      {...field.props}
      {...(sidebar && {
        // Names are authored text, not browser form-history or spelling
        // suggestions. Keep candidate selection with the actual IME.
        name: undefined,
        spellCheck: false,
        autoCorrect: "off",
        autoCapitalize: "none",
        "aria-errormessage": edit.validation ? validationId : undefined,
      })}
      onBlur={() => field.finish("blur")}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onDragStart={(event) => event.stopPropagation()}
      sx={
        sidebar
          ? sidebarRenameInputSx
          : {
              position: "absolute",
              inset: 0,
              display: "block",
              width: "100%",
              minWidth: 0,
              height: "100%",
              boxSizing: "border-box",
              p: 0,
              m: 0,
              border: 0,
              borderRadius: uiSize(UI_RADIUS.inset),
              bgcolor: tokenVar("surface.inset"),
              color: "inherit",
              font: "inherit",
              letterSpacing: "inherit",
              textAlign: "inherit",
              ...uiFocusControlSx(true),
            }
      }
    />
  );
  if (sidebar)
    return (
      <SidebarRenameFrame
        validation={edit.validation}
        validationId={validationId}
        finish={field.finish}
      >
        {input}
      </SidebarRenameFrame>
    );
  return (
    <>
      {input}
      <FocusedContextDock
        anchor={owner}
        label={edit.validation ?? "Rename actions"}
        boundarySelector="ul.MuiList-root, [data-desktop-region='sessions.list']"
        boundaryAxis="vertical"
        placement={edit.target.surface === "sidebar" ? "right-start" : "bottom-start"}
        actions={[
          { key: "↵", label: "Save", icon: "Save", onInvoke: () => field.finish("save") },
          { key: "Esc", label: "Cancel", icon: "Cancel", onInvoke: () => field.finish("cancel") },
        ]}
        tooltipContent={
          edit.validation && (
            <Box sx={{ p: uiSize(5), color: tokenVar("status.error.fg") }}>{edit.validation}</Box>
          )
        }
      />
    </>
  );
}

function RenameFormField({
  edit,
  field,
  blurSaves,
}: {
  edit: RenameEdit;
  field: ReturnType<typeof useRenameField>;
  blurSaves?: boolean;
}) {
  const { value, onChange, onKeyDown, ...inputProps } = field.props;
  return (
    <CockpitTextField
      cockpit
      inputRef={field.input}
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      onBlur={blurSaves ? () => field.finish("blur") : undefined}
      slotProps={{ htmlInput: inputProps }}
      error={Boolean(edit.validation)}
      sx={{
        "& .MuiInputBase-root": { minHeight: blurSaves ? uiSize(32) : 44 },
        // A 16 CSS px field avoids iOS zoom on focus.
        ...(!blurSaves && { "& .MuiInputBase-input": { fontSize: "1rem" } }),
      }}
    />
  );
}

function RenameFormActions({
  edit,
  field,
  mobile,
}: {
  edit: RenameEdit;
  field: ReturnType<typeof useRenameField>;
  mobile: boolean;
}) {
  const canSave = renameValue(edit.target, edit.value);
  return (
    <Stack
      direction="row"
      justifyContent="flex-end"
      gap={uiSize(6)}
      // A desktop popover's buttons are intentionally pointer-accessible
      // without blurring/committing the field before the click.
      onMouseDown={mobile ? undefined : (event) => event.preventDefault()}
    >
      <Action
        variant="ghost"
        density={mobile ? "touch" : "compact"}
        shortcut={mobile ? undefined : "Esc"}
        onClick={() => field.finish("cancel")}
      >
        Cancel
      </Action>
      <Action
        variant="primary"
        density={mobile ? "touch" : "compact"}
        shortcut={mobile ? undefined : "↵"}
        disabled={canSave === null || canSave === edit.target.title}
        onClick={() => field.finish("save")}
      >
        Save
      </Action>
    </Stack>
  );
}

export function MobileRenameSheet({ edit }: { edit: RenameEdit }) {
  const field = useRenameField(edit);
  useDialogInputFocus(field.input, false);
  useSheetKeyboardDiagnostics(
    edit.target.kind === "session"
      ? "session-rename"
      : edit.target.kind === "folder"
        ? "session-folder-name"
        : "draft-rename",
    true,
    () => field.input.current?.closest("[role='dialog']") ?? null,
  );
  return (
    <Sheet
      forceSheet
      open
      title={`Rename ${edit.target.kind}`}
      mobileDismiss="none"
      onClose={() => field.finish("cancel")}
      actions={<RenameFormActions edit={edit} field={field} mobile />}
    >
      <RenameFormField edit={edit} field={field} />
      {edit.validation && (
        <Box role="alert" sx={{ color: tokenVar("status.error.fg"), mt: 1 }}>
          {edit.validation}
        </Box>
      )}
    </Sheet>
  );
}

export function RenamePopoverContent({ edit, anchor }: { edit: RenameEdit; anchor: HTMLElement }) {
  const field = useRenameField(edit, () => focusOrigin(anchor));
  useDialogInputFocus(field.input, false);
  return (
    <Stack
      data-rename-popover=""
      gap={uiSize(6)}
      sx={{
        width: `min(${uiSize(280)}, calc(100vw - 24px))`,
        bgcolor: tokenVar("surface.elevated"),
        boxShadow: tokenVar("shadow.overlay"),
        border: `1px solid ${tokenVar("border.subtle")}`,
        borderRadius: uiSize(UI_RADIUS.control),
        p: uiSize(6),
      }}
    >
      <RenameFormField edit={edit} field={field} blurSaves />
      {edit.validation && (
        <Box role="alert" sx={{ color: tokenVar("status.error.fg") }}>
          {edit.validation}
        </Box>
      )}
      <RenameFormActions edit={edit} field={field} mobile={false} />
    </Stack>
  );
}
