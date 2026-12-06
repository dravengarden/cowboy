import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { CheckRounded, SearchOutlined } from "@mui/icons-material";
import {
  DropdownCaret,
  KeyClaim,
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  EXCLUSIVE_LAYER_SELECTOR,
} from "@cowboy/web/ui";

/**
 * A keyboard form for Desktop dialogs (FOCUS.md "Modals"): rows come in
 * order, `J/K` walk them, `H/L` cycle a choice in place, `Enter` opens its
 * picker (Vim list grammar, `/` filters), `I` edits a text row, `Mod+Enter`
 * submits from either mode and `Esc` unwinds one layer.
 */

/** Vim `timeoutlen` (FOCUS.md default 1000 ms) for `g`-sequences. */
export const TIMEOUTLEN_MS = 1000;

/** A modifier pressed on its own (`Shift` on the way to `G`) is never a stroke. */
export function isBareModifierKey(key: string): boolean {
  return key === "Shift" || key === "Control" || key === "Meta" || key === "Alt" || key === "AltGraph";
}

/**
 * A `g` latch with Vim `timeoutlen`: `arm()` on the first `g`; `take()`
 * returns whether it is still armed and clears it, so the caller can jump on
 * `gg` and consume any other continuation (FOCUS.md "Sequential chords").
 */
export function usePendingG(): { arm: () => void; take: () => boolean; clear: () => void } {
  const at = useRef(0);
  return useMemo(
    () => ({
      arm: () => {
        at.current = Date.now();
      },
      take: () => {
        const armed = at.current !== 0 && Date.now() - at.current < TIMEOUTLEN_MS;
        at.current = 0;
        return armed;
      },
      clear: () => {
        at.current = 0;
      },
    }),
    [],
  );
}

/**
 * Popup markers `desktopKeyOwnership.exclusiveLayerOpen` treats as layers
 * (kept in step with its private `LAYER_SELECTOR`).
 */
const STACKED_LAYER_SELECTOR = [
  EXCLUSIVE_LAYER_SELECTOR,
  "[data-ui-confirm-layer]",
  "[data-desktop-exclusive]",
  ".MuiModal-root:not(.MuiModal-hidden)",
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
].join(", ");

/**
 * An exclusive layer is stacked above `owner` (L74/L82): open, not an
 * ancestor of `owner`, and later in document order (a portalled popup, a
 * confirm or menu the modal opened). Unlike `exclusiveLayerOpen`, a layer
 * *beneath* a modal (the BTW overlay, a sentinel) never silences it, so a
 * modal's own `window` router yields only to what is on top of it.
 */
export function layerAbove(
  owner: Element | null | undefined,
  /** `subtree`: popups inside `owner` are its own (a confirm's menus). */
  scope: "self" | "subtree" = "self",
): boolean {
  if (typeof document === "undefined" || !owner) return false;
  for (const layer of Array.from(document.querySelectorAll(STACKED_LAYER_SELECTOR))) {
    if (layer.closest("[hidden], .MuiModal-hidden")) continue;
    if (layer.contains(owner)) continue;
    if (scope === "subtree" && owner.contains(layer)) continue;
    if (owner.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
  }
  return false;
}

/** Returns true when the key was consumed. */
export type DesktopKeyHandler = (event: KeyboardEvent) => boolean;
export type KeyHandlerRef = React.MutableRefObject<DesktopKeyHandler | null>;

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly glyph?: React.ReactNode;
  readonly disabled?: boolean | undefined;
  /** Indent for tree-shaped choices (folders). */
  readonly depth?: number | undefined;
}

export type FormRowSpec =
  | {
      readonly kind: "text";
      readonly id: string;
      readonly label: string;
      readonly value: string;
      readonly placeholder?: string | undefined;
      readonly source?: string | undefined;
    }
  | {
      readonly kind: "choice";
      readonly id: string;
      readonly label: string;
      readonly value: string;
      readonly options: readonly ChoiceOption[];
      readonly source?: string | undefined;
      /** Accent when the value is set on this level, muted when inherited. */
      readonly sourceTone?: "accent" | "muted" | undefined;
      /** `u` resets this row (Folder defaults: back to inherited). */
      readonly resettable?: boolean | undefined;
    };

export interface FormButtonSpec {
  readonly id: string;
  readonly label: string;
  readonly keys: string;
  readonly primary?: boolean | undefined;
}

export interface KeyFormState {
  cursor: number;
  editing: string | null;
  picker: { rowId: string; index: number; query: string; filtering: boolean } | null;
  pendingG: boolean;
}

export interface KeyFormOptions {
  rows: readonly FormRowSpec[];
  buttons: readonly FormButtonSpec[];
  /** Rows above the fields (a tab row) reachable with `K` from the first field. */
  hasTabRow?: boolean | undefined;
  onText: (rowId: string, value: string) => void;
  onChoice: (rowId: string, value: string) => void;
  onButton: (id: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  onTabStep?: ((dir: -1 | 1) => void) | undefined;
  onTabDigit?: ((digit: number) => void) | undefined;
  onReset?: ((rowId: string) => void) | undefined;
  initialEditing?: string | undefined;
}

function isMod(e: KeyboardEvent): boolean {
  return e.metaKey || e.ctrlKey;
}

export function filterOptions(options: readonly ChoiceOption[], query: string): ChoiceOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  return options.filter((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(q));
}

/**
 * The form controller. Row indices: `-1` the tab row (when present),
 * `0…rows-1` the fields, `rows…rows+buttons-1` the buttons.
 */
export function useKeyForm(opts: KeyFormOptions) {
  const firstRow = opts.hasTabRow ? -1 : 0;
  const [state, setState] = useState<KeyFormState>({
    cursor: opts.initialEditing
      ? Math.max(0, opts.rows.findIndex((r) => r.id === opts.initialEditing))
      : 0,
    editing: opts.initialEditing ?? null,
    picker: null,
    pendingG: false,
  });
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const latest = useRef(opts);
  latest.current = opts;
  const stateRef = useRef(state);
  stateRef.current = state;
  /** When `pendingG` was armed: past `timeoutlen` the latch has lapsed. */
  const pendingGAt = useRef(0);

  useEffect(() => {
    if (state.editing) {
      const el = inputRefs.current[state.editing];
      if (el && document.activeElement !== el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    } else {
      const active = document.activeElement as HTMLElement | null;
      if (active && Object.values(inputRefs.current).includes(active as HTMLInputElement)) {
        active.blur();
      }
    }
  }, [state.editing]);

  const lastRow = opts.rows.length + opts.buttons.length - 1;

  const cycle = (row: Extract<FormRowSpec, { kind: "choice" }>, dir: -1 | 1) => {
    const enabled = row.options.filter((o) => !o.disabled);
    if (enabled.length === 0) return;
    const idx = enabled.findIndex((o) => o.value === row.value);
    const next = enabled[(idx + dir + enabled.length) % enabled.length];
    if (next) latest.current.onChoice(row.id, next.value);
  };

  const handleKey: DesktopKeyHandler = (e) => {
    // N5: a composing IME owns every key (fields type natively).
    if (e.isComposing) return false;
    // Modifiers alone never complete or cancel a sequence.
    if (isBareModifierKey(e.key)) return false;
    const o = latest.current;
    const raw = stateRef.current;
    const s =
      raw.pendingG && Date.now() - pendingGAt.current >= TIMEOUTLEN_MS ? { ...raw, pendingG: false } : raw;
    const set = (patch: Partial<KeyFormState>) => {
      if (patch.pendingG) pendingGAt.current = Date.now();
      setState((prev) => ({ ...prev, ...patch }));
    };
    const k = e.key;
    const lk = k.length === 1 ? k.toLowerCase() : k;

    if (isMod(e) && k === "Enter") {
      // While a picker is open ⌘↵ belongs to the picker (it picks), never the
      // dialog's submit underneath it.
      if (s.picker) {
        const row = o.rows.find((r) => r.id === s.picker!.rowId);
        const opt = row?.kind === "choice" ? filterOptions(row.options, s.picker.query)[s.picker.index] : undefined;
        if (row && opt && !opt.disabled && !e.repeat) o.onChoice(row.id, opt.value);
        set({ picker: null });
        return true;
      }
      if (!e.repeat) o.onSubmit();
      return true;
    }

    // Insert: the text field owns its keys; Esc returns to Normal on the row.
    if (s.editing) {
      if (k === "Escape") {
        set({ editing: null });
        return true;
      }
      if (k === "Tab" && e.shiftKey) {
        set({ editing: null, cursor: Math.max(firstRow, s.cursor - 1) });
        return true;
      }
      if (k === "Enter" || k === "ArrowDown" || k === "Tab") {
        set({ editing: null, cursor: Math.min(lastRow, s.cursor + 1) });
        return true;
      }
      return false;
    }

    // C-03: past the field and ⌘↵, every ⌘/⌃/⌥ chord stays with the browser
    // (⌘R, ⌘W, ⌘L…); the filter's own ⌃J/⌃K are handled below.
    if ((e.metaKey || e.ctrlKey || e.altKey) && !s.picker?.filtering) return false;

    // An open picker runs the Vim list grammar.
    if (s.picker) {
      const row = o.rows.find((r) => r.id === s.picker!.rowId);
      if (!row || row.kind !== "choice") {
        set({ picker: null });
        return true;
      }
      const list = filterOptions(row.options, s.picker.query);
      const move = (to: number) =>
        set({ picker: { ...s.picker!, index: Math.max(0, Math.min(list.length - 1, to)) } });
      const pick = () => {
        const opt = list[s.picker!.index];
        if (opt && !opt.disabled) o.onChoice(row.id, opt.value);
        set({ picker: null });
      };
      if (s.picker.filtering) {
        // K-05: the filter is a real <input>: it types, pastes and composes
        // (IME) natively; only the list keys are handled here.
        if (e.isComposing || e.keyCode === 229) return false;
        if (k === "Escape") {
          set({ picker: { ...s.picker, filtering: false } });
          return true;
        }
        if (k === "Enter" && !e.shiftKey && !e.altKey) {
          if (!e.repeat) pick();
          return true;
        }
        // C-03: ⌃J/⌃K only (Vim overrides); ⌃N/⌃P stay with the browser.
        if (k === "ArrowDown" || (e.ctrlKey && !e.metaKey && k === "j")) return move(s.picker.index + 1), true;
        if (k === "ArrowUp" || (e.ctrlKey && !e.metaKey && k === "k")) return move(s.picker.index - 1), true;
        return false;
      }
      if (lk === "j" || k === "ArrowDown") return move(s.picker.index + 1), true;
      if (lk === "k" || k === "ArrowUp") return move(s.picker.index - 1), true;
      if (k === "G" || k === "End") return move(list.length - 1), true;
      if (k === "Home") return move(0), true;
      if (k === "g") {
        if (s.pendingG) {
          set({ pendingG: false });
          move(0);
        } else set({ pendingG: true });
        return true;
      }
      if (s.pendingG) {
        // FOCUS.md: an unknown continuation after `g` is consumed.
        set({ pendingG: false });
        return true;
      }
      if (lk === "l" || k === "Enter") return pick(), true;
      if (lk === "h" || k === "Escape") return set({ picker: null }), true;
      if (k === "/") return set({ picker: { ...s.picker, filtering: true } }), true;
      if (/^[1-9]$/.test(k)) {
        const opt = list[Number(k) - 1];
        if (opt && !opt.disabled) o.onChoice(row.id, opt.value);
        set({ picker: null });
        return true;
      }
      return true;
    }

    if (k === "Escape") {
      o.onClose();
      return true;
    }
    if (k === "g") {
      if (s.pendingG) set({ pendingG: false, cursor: firstRow });
      else set({ pendingG: true });
      return true;
    }
    if (s.pendingG) {
      // FOCUS.md "Sequential chords": an unrelated continuation is consumed.
      set({ pendingG: false });
      return true;
    }
    if (k === "G") return set({ cursor: lastRow }), true;
    if (k === "Tab") {
      // K-09: `Tab` down, `⇧Tab` up, as in every dialog.
      set({ cursor: e.shiftKey ? Math.max(firstRow, s.cursor - 1) : Math.min(lastRow, s.cursor + 1) });
      return true;
    }
    if (lk === "j" || k === "ArrowDown") {
      set({ cursor: Math.min(lastRow, s.cursor + 1) });
      return true;
    }
    if (lk === "k" || k === "ArrowUp") {
      set({ cursor: Math.max(firstRow, s.cursor - 1) });
      return true;
    }
    if (/^[1-9]$/.test(k) && o.onTabDigit) {
      o.onTabDigit(Number(k));
      return true;
    }
    if ((k === "[" || k === "]") && o.onTabStep) {
      o.onTabStep(k === "[" ? -1 : 1);
      return true;
    }
    const row = o.rows[s.cursor];
    const button = s.cursor >= o.rows.length ? o.buttons[s.cursor - o.rows.length] : undefined;
    if (lk === "h" || lk === "l" || k === "ArrowLeft" || k === "ArrowRight") {
      const dir: -1 | 1 = lk === "h" || k === "ArrowLeft" ? -1 : 1;
      if (s.cursor === -1) o.onTabStep?.(dir);
      else if (row?.kind === "choice") cycle(row, dir);
      else if (button) {
        const bi = s.cursor - o.rows.length + dir;
        if (bi >= 0 && bi < o.buttons.length) set({ cursor: o.rows.length + bi });
      }
      return true;
    }
    if (k === "Enter") {
      if (row?.kind === "text") set({ editing: row.id });
      else if (row?.kind === "choice") {
        const idx = Math.max(0, row.options.findIndex((opt) => opt.value === row.value));
        set({ picker: { rowId: row.id, index: idx, query: "", filtering: false } });
      } else if (button) o.onButton(button.id);
      return true;
    }
    if ((lk === "i" || lk === "a") && row?.kind === "text") {
      set({ editing: row.id });
      return true;
    }
    if (lk === "u" && row?.kind === "choice" && row.resettable) {
      o.onReset?.(row.id);
      return true;
    }
    if (k === "/" && row?.kind === "choice") {
      set({ picker: { rowId: row.id, index: 0, query: "", filtering: true } });
      return true;
    }
    // Every other key is swallowed: a dialog is exclusive.
    return true;
  };

  return {
    state,
    setState,
    handleKey,
    inputRefs,
    setCursor: (cursor: number) => setState((p) => ({ ...p, cursor, picker: null })),
    edit: (rowId: string) => setState((p) => ({ ...p, editing: rowId, picker: null })),
    openPicker: (rowId: string) =>
      setState((p) => {
        const row = latest.current.rows.find((r) => r.id === rowId);
        const idx =
          row?.kind === "choice"
            ? Math.max(0, row.options.findIndex((o) => o.value === row.value))
            : 0;
        return { ...p, picker: { rowId, index: idx, query: "", filtering: false } };
      }),
    closePicker: () => setState((p) => ({ ...p, picker: null })),
    setPickerQuery: (query: string) =>
      setState((p) => (p.picker ? { ...p, picker: { ...p.picker, query, index: 0 } } : p)),
    setPickerFiltering: (filtering: boolean) =>
      setState((p) => (p.picker ? { ...p, picker: { ...p.picker, filtering } } : p)),
    hasText: opts.rows.some((r) => r.kind === "text"),
    choose: (rowId: string, value: string) => latest.current.onChoice(rowId, value),
    text: (rowId: string, value: string) => latest.current.onText(rowId, value),
  };
}

export type KeyFormController = ReturnType<typeof useKeyForm>;

/** One labelled form row; the cursor row is outlined and shows its keys. */
export function KeyFormRow({
  row,
  index,
  form,
  labelWidth = 168,
}: {
  row: FormRowSpec;
  index: number;
  form: KeyFormController;
  labelWidth?: number | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const cursor = form.state.cursor === index;
  const editing = form.state.editing === row.id;
  const pickerOpen = form.state.picker?.rowId === row.id;
  const selected = row.kind === "choice" ? row.options.find((o) => o.value === row.value) : undefined;

  return (
    <Box data-ui-form-row={row.id} data-ui-cursor={cursor ? "true" : undefined}>
      <Box
        onClick={() => {
          // A press on the open choice closes its picker (L72), never reopens it.
          if (pickerOpen) {
            form.closePicker();
            return;
          }
          form.setCursor(index);
          if (row.kind === "text") form.edit(row.id);
          else form.openPicker(row.id);
        }}
        sx={{
          display: "grid",
          gridTemplateColumns: `minmax(${uiSize(96)}, ${uiSize(labelWidth)}) minmax(0, 1fr) auto`,
          alignItems: "center",
          columnGap: uiSize(10),
          minHeight: uiSize(34),
          px: uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          cursor: "pointer",
          bgcolor: cursor ? tokens.surface.selected : "transparent",
          boxShadow: cursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
          "&:hover": cursor ? undefined : { bgcolor: tokens.surface.hover },
        }}
      >
        <Text role="caption" tone={cursor ? "primary" : "secondary"} weight={cursor ? 620 : 520} truncate>
          {row.label}
        </Text>
        <Box sx={{ minWidth: 0, display: "flex", alignItems: "center", gap: uiSize(6) }}>
          {row.kind === "text" ? (
            // R3-11 / L74: while the field types it owns Esc (back to Normal),
            // so the footer `Esc · Normal` is live and the header × dims.
            <KeyClaim keys={["Esc", "↵"]} active={editing}>
            <Box
              component="input"
              ref={(el: HTMLInputElement | null) => {
                form.inputRefs.current[row.id] = el;
              }}
              value={row.value}
              placeholder={row.placeholder}
              readOnly={!editing}
              aria-label={row.label}
              data-desktop-vim="off"
              onFocus={() => {
                if (!editing) form.edit(row.id);
              }}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => form.text(row.id, e.target.value)}
              sx={{
                all: "unset",
                boxSizing: "border-box",
                flex: 1,
                minWidth: 0,
                height: uiSize(26),
                px: uiSize(6),
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.base,
                fontWeight: 560,
                color: tokens.text.primary,
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: editing ? tokens.surface.panel : "transparent",
                border: `1px solid ${editing ? tokens.accent.softBorder : "transparent"}`,
                caretColor: tokens.accent.main,
                cursor: editing ? "text" : "pointer",
                "&::placeholder": { color: tokens.text.muted, fontWeight: 450 },
              }}
            />
            </KeyClaim>
          ) : (
            <>
              {selected?.glyph ? (
                <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, color: tokens.text.secondary, "& svg": { fontSize: uiSize(13.5) } }}>
                  {selected.glyph}
                </Box>
              ) : null}
              <Text role="body" weight={600} truncate sx={{ flexShrink: 1, minWidth: uiSize(40) }}>
                {selected?.label ?? row.value}
              </Text>
              {selected?.detail ? (
                <Text role="micro" tone="muted" truncate sx={{ flex: 1, minWidth: 0 }}>
                  {selected.detail}
                </Text>
              ) : null}
            </>
          )}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), justifySelf: "end", minWidth: 0 }}>
          {row.source ? (
            <Text
              role="micro"
              tone={row.kind === "choice" && row.sourceTone === "accent" ? "accent" : "muted"}
              truncate
              sx={{ maxWidth: uiSize(150) }}
            >
              {row.source}
            </Text>
          ) : null}
          {cursor && !editing ? (
            row.kind === "choice" ? (
              <Box sx={{ display: "inline-flex", gap: uiSize(3) }}>
                <Keycap keys="H" size="xs" state="active" />
                <Keycap keys="L" size="xs" state="active" />
                <Keycap keys="↵" size="xs" state="active" />
                {row.resettable ? <Keycap keys="U" size="xs" state="available" /> : null}
              </Box>
            ) : (
              <Keycap keys="I" size="xs" state="active" />
            )
          ) : row.kind === "choice" ? (
            // D-06: the shared caret, not a hand-rolled chevron.
            <DropdownCaret open={pickerOpen} />
          ) : null}
        </Box>
      </Box>
      {pickerOpen && row.kind === "choice" ? <InlinePicker row={row} form={form} /> : null}
    </Box>
  );
}

function InlinePicker({
  row,
  form,
}: {
  row: Extract<FormRowSpec, { kind: "choice" }>;
  form: KeyFormController;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const picker = form.state.picker!;
  const list = filterOptions(row.options, picker.query);
  const listRef = useRef<HTMLDivElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (picker.filtering) filterRef.current?.focus();
    else if (document.activeElement === filterRef.current) filterRef.current?.blur();
  }, [picker.filtering]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-ui-picker-index="${String(picker.index)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [picker.index]);
  // D-09: a press outside the picker and its row closes it (the row's own
  // click already toggles it).
  const rootRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(form.closePicker);
  closeRef.current = form.closePicker;
  useEffect(() => {
    const onPress = (e: PointerEvent) => {
      const rowEl = rootRef.current?.parentElement;
      if (rowEl && e.target instanceof Node && !rowEl.contains(e.target)) closeRef.current();
    };
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, []);
  return (
    // R3-11 / L74: the open picker owns Esc (`H Esc · back`); its filter's
    // nested claim wins while typing (`Esc · stop filter`).
    <KeyClaim keys={["Esc"]} active>
    <Box
      ref={rootRef}
      role="listbox"
      aria-label={row.label}
      sx={{
        mt: uiSize(2),
        mb: uiSize(4),
        ml: uiSize(8),
        mr: uiSize(8),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        border: `1px solid ${tokens.border.strong}`,
        bgcolor: tokens.surface.panel,
        boxShadow: tokens.shadow.panel,
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          px: uiSize(8),
          height: uiSize(26),
          borderBottom: `1px solid ${tokens.border.subtle}`,
          color: tokens.text.muted,
        }}
      >
        <SearchOutlined sx={{ fontSize: uiSize(12.5) }} />
        {/* L74: while the filter types it owns Esc (stop filtering) and ↵ (pick). */}
        <KeyClaim keys={["Esc", "↵"]} active={picker.filtering}>
          <Box
            component="input"
            ref={filterRef}
            value={picker.query}
            placeholder="Filter"
            aria-label={`Filter ${row.label}`}
            data-desktop-vim="off"
            onClick={(e: React.MouseEvent) => e.stopPropagation()}
            onFocus={() => {
              if (!picker.filtering) form.setPickerFiltering(true);
            }}
            onBlur={() => {
              if (picker.filtering) form.setPickerFiltering(false);
            }}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => form.setPickerQuery(e.target.value)}
            sx={{
              all: "unset",
              boxSizing: "border-box",
              flex: 1,
              minWidth: 0,
              height: uiSize(22),
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.sm,
              color: tokens.text.primary,
              caretColor: tokens.accent.main,
              cursor: "text",
              "&::placeholder": { color: tokens.text.muted },
            }}
          />
        </KeyClaim>
        <Keycap keys="/" size="xs" state={picker.filtering ? "inactive" : "available"} />
        <Text role="micro" tone="muted">
          {`${String(list.length)} of ${String(row.options.length)}`}
        </Text>
      </Box>
      <Box ref={listRef} sx={{ maxHeight: uiSize(212), overflowY: "auto", py: uiSize(3) }}>
        {list.length === 0 ? (
          <Text role="caption" tone="muted" sx={{ px: uiSize(10), py: uiSize(8) }}>
            No match
          </Text>
        ) : (
          list.map((opt, i) => {
            const active = i === picker.index;
            const current = opt.value === row.value;
            return (
              <ButtonBase
                key={opt.value}
                role="option"
                aria-selected={current}
                disabled={opt.disabled}
                data-ui-picker-index={i}
                onClick={(e) => {
                  e.stopPropagation();
                  form.closePicker();
                  if (!opt.disabled) form.choose(row.id, opt.value);
                }}
                sx={{
                  width: "100%",
                  display: "grid",
                  gridTemplateColumns: `${uiSize(16)} ${uiSize(16)} minmax(0, auto) minmax(0, 1fr) auto`,
                  alignItems: "center",
                  columnGap: uiSize(6),
                  pl: uiSize(8 + (opt.depth ?? 0) * 12),
                  pr: uiSize(8),
                  minHeight: uiSize(28),
                  textAlign: "left",
                  bgcolor: active ? tokens.surface.selected : "transparent",
                  opacity: opt.disabled ? 0.45 : 1,
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <Box component="span" sx={{ display: "inline-flex", color: tokens.accent.fg }}>
                  {current ? <CheckRounded sx={{ fontSize: uiSize(13.5) }} /> : null}
                </Box>
                <Box component="span" sx={{ display: "inline-flex", color: tokens.text.secondary, "& svg": { fontSize: uiSize(13.5) } }}>
                  {opt.glyph}
                </Box>
                <Text role="caption" weight={active ? 650 : 540} truncate>
                  {opt.label}
                </Text>
                <Text role="micro" tone="muted" truncate>
                  {opt.detail ?? ""}
                </Text>
                {/* C-06: digits type into the filter while it has focus. */}
                {i < 9 ? (
                  <Keycap
                    keys={String(i + 1)}
                    size="xs"
                    state={picker.filtering || opt.disabled ? "inactive" : active ? "active" : "available"}
                  />
                ) : (
                  <span />
                )}
              </ButtonBase>
            );
          })
        )}
      </Box>
    </Box>
    </KeyClaim>
  );
}

/** The legend items for the current mode only (FOCUS.md "Create"). */
export function keyFormLegendItems(
  form: KeyFormController,
  extra?: readonly { keys: string; label: string }[] | undefined,
): { keys: string; label: string }[] {
  return form.state.editing
    ? [
        { keys: "Esc", label: "Normal" },
        { keys: "↵", label: "next" },
      ]
    : form.state.picker
      ? form.state.picker.filtering
        ? [
            { keys: "↵", label: "pick" },
            { keys: "Esc", label: "stop filter" },
          ]
        : [
            { keys: "J K", label: "move" },
            { keys: "L ↵", label: "pick" },
            { keys: "/", label: "filter" },
            { keys: "H Esc", label: "back" },
          ]
      : [
          { keys: "J K", label: "field" },
          { keys: "H L", label: "change" },
          { keys: "↵", label: "pick" },
          ...(form.hasText ? [{ keys: "I", label: "edit" }] : []),
          ...(extra ?? []),
        ];
}

/** The footer legend naming only the current mode's keys. */
export function KeyFormLegend({
  form,
  extra,
}: {
  form: KeyFormController;
  extra?: readonly { keys: string; label: string }[] | undefined;
}): React.JSX.Element {
  const items = keyFormLegendItems(form, extra);
  return (
    <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: uiSize(10), rowGap: uiSize(3), minWidth: 0 }}>
      {items.map((it) => (
        <Box key={it.keys + it.label} sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
          <Keycap keys={it.keys} size="xs" state="available" />
          <Text role="micro" tone="muted">
            {it.label}
          </Text>
        </Box>
      ))}
    </Box>
  );
}
