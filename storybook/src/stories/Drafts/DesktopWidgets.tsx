// Interactive `cowboy.widget/1` documents in the Desktop transcript
// (docs/widgets.md; parity row "Widgets inputs/tables/images/confirmation").
// The card is a transcript widget: the reader's `Tab` selects it, `Enter`/`L`
// enters its fields, `Tab`/`H`/`L` walk the fields, `J`/`K` walk a choice's
// options, `Enter` toggles an option or presses a button, `⌘↵` opens the
// product-owned confirm sheet that shows the exact message, `⌘↵` again sends
// it, `Esc` steps back out.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { imeOwnsKey, isBrowserChord } from "./desktopKeyOwnership";
import { isBareModifierKey } from "./desktopFormRows";
import { Box, ButtonBase } from "@mui/material";
import {
  ArrowDownwardOutlined,
  ArrowUpwardOutlined,
  CheckBoxOutlineBlankOutlined,
  CheckBoxOutlined,
  ErrorOutlineOutlined,
  InfoOutlined,
  RadioButtonCheckedOutlined,
  RadioButtonUncheckedOutlined,
  SendOutlined,
  WarningAmberOutlined,
  WidgetsOutlined,
} from "@mui/icons-material";
import {
  Action,
  ChromeAction,
  CloseAction,
  FirstLineGlyph,
  ModalLayer,
  Keycap,
  StatusGlyph,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type UiTone,
} from "@cowboy/web/ui";
import {
  composeInteractionMessage,
  type ButtonNode,
  type Cell,
  type ChoiceNode,
  type Column,
  type Node as WidgetNode,
  type Tone,
  type WidgetDocument,
} from "../../../../contracts/widget-v1";

export interface LightboxImage {
  readonly src: string;
  readonly alt: string;
  readonly caption?: string | undefined;
}

type Field = { kind: "choice"; node: ChoiceNode } | { kind: "button"; node: ButtonNode };

function collectFields(node: WidgetNode, out: Field[] = []): Field[] {
  if (node.type === "choice") out.push({ kind: "choice", node });
  else if (node.type === "button") out.push({ kind: "button", node });
  if ("children" in node) for (const child of node.children) collectFields(child, out);
  if (node.type === "card" && node.actions) for (const a of node.actions) out.push({ kind: "button", node: a });
  return out;
}

const TONE: Record<Tone, UiTone> = {
  neutral: "neutral",
  info: "info",
  success: "success",
  warning: "warning",
  error: "error",
  running: "accent",
};

/** One glyph per tone (V-04): warnings and errors never borrow the waiting hourglass. */
function ToneGlyph({ tone, size }: { tone: UiTone; size: number }): React.JSX.Element {
  const tokens = useUiTokens();
  if (tone === "success") return <StatusGlyph status="done" size={size} />;
  if (tone === "accent") return <StatusGlyph status="running" size={size} />;
  const Icon = tone === "error" ? ErrorOutlineOutlined : tone === "warning" ? WarningAmberOutlined : InfoOutlined;
  const color = tone === "neutral" ? tokens.text.muted : tokens.tones[tone].fg;
  return <Icon aria-hidden sx={{ fontSize: uiSize(size + 1), color, flexShrink: 0 }} />;
}

function cellValue(cell: Cell): string {
  if (cell === null) return "—";
  if (typeof cell === "object") return cell.v === null ? "—" : String(cell.v);
  return String(cell);
}

export interface InteractiveWidgetCardProps {
  readonly document: WidgetDocument;
  readonly handle: string;
  readonly revision: number;
  readonly age: string;
  /** Sends the composed message as the next user turn. */
  readonly onSubmit: (message: string) => void;
  readonly onOpenImage: (images: readonly LightboxImage[], index: number) => void;
  readonly onNotify?: ((msg: string) => void) | undefined;
  /** Leaves the widget: the reader takes focus back. */
  readonly onExit?: (() => void) | undefined;
}

/**
 * Where a pane-level modal (`ModalLayer`, absolutely positioned) mounts: the
 * work pane around `ref` — positioned, not scrolled, so the modal covers the
 * visible pane — or the page when there is no pane (standalone stories).
 * Mounting inside the reader would anchor it to the scrolled transcript
 * (off-screen once scrolled) or clip it inside a card (R3-14).
 */
export function useWorkbenchModalHost(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean,
): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setHost(ref.current?.closest<HTMLElement>("[data-ui-work-pane]") ?? globalThis.document.body);
  }, [open, ref]);
  return open ? host : null;
}

export function InteractiveWidgetCard({
  document,
  handle,
  revision,
  age,
  onSubmit,
  onOpenImage,
  onNotify,
  onExit,
}: InteractiveWidgetCardProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fields = useMemo(() => collectFields(document.root), [document.root]);
  const [entered, setEntered] = useState(false);
  const [owns, setOwns] = useState(false);
  const [fieldIdx, setFieldIdx] = useState(0);
  const [optionIdx, setOptionIdx] = useState<Record<string, number>>({});
  const [values, setValues] = useState<Record<string, readonly string[]>>(() => {
    const init: Record<string, readonly string[]> = {};
    for (const f of fields)
      if (f.kind === "choice")
        init[f.node.id] = f.node.value === undefined ? [] : Array.isArray(f.node.value) ? f.node.value : [f.node.value];
    return init;
  });
  const [confirm, setConfirm] = useState<{ message: string; note?: string | undefined; destructive: boolean } | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [sort, setSort] = useState<{ table: string; col: number; dir: 1 | -1 } | null>(null);

  const field = entered ? fields[fieldIdx] : undefined;

  // The reader selects a widget with Tab by marking it (`data-reader-selected`)
  // without focusing it; its `↵ answer` is live then too (K-10).
  const [selected, setSelected] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const read = () => setSelected(el.dataset.readerSelected === "true");
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["data-reader-selected"] });
    return () => mo.disconnect();
  }, []);

  // A confirm opened by pointer gets focus, so its Esc / ⌘↵ (handled by the
  // card's onKeyDown, which the portal still bubbles to) are live (R2-17).
  const confirmRef = useRef<HTMLDivElement | null>(null);
  const confirmOpen = confirm !== null;
  useEffect(() => {
    if (!confirmOpen) return;
    const id = requestAnimationFrame(() => confirmRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(id);
      // Dismissing the confirm (Esc, ×, scrim, send) never drops focus to
      // <body>: the card keeps the keyboard (R3-14).
      requestAnimationFrame(() => {
        const active = globalThis.document.activeElement;
        if (!active || active === globalThis.document.body) rootRef.current?.focus({ preventScroll: true });
      });
    };
  }, [confirmOpen]);
  // The confirm is a workbench modal (L8), not a card-sized one: it covers
  // the work pane instead of the card's `overflow: hidden` box (R3-14).
  const confirmHost = useWorkbenchModalHost(rootRef, confirmOpen);

  const toggleOption = (choice: ChoiceNode, value: string) => {
    setValues((prev) => {
      const current = prev[choice.id] ?? [];
      const max = choice.multiple ? (choice.max_selected ?? choice.options.length) : 1;
      let next: readonly string[];
      if (current.includes(value)) next = current.filter((v) => v !== value);
      else if (max === 1) next = [value];
      else next = current.length >= max ? current : [...current, value];
      return { ...prev, [choice.id]: next };
    });
  };

  const prepareSubmit = (f: Field | undefined) => {
    const target =
      f ??
      fields.find((x) => x.kind === "choice") ??
      fields.find((x) => x.kind === "button" && x.node.variant === "primary" && !x.node.disabled);
    if (!target) return;
    if (target.kind === "button" && target.node.disabled) {
      onNotify?.(`“${target.node.label}” is not available right now`);
      return;
    }
    if (target.kind === "choice") {
      const selected = (values[target.node.id] ?? []).map(
        (v) => target.node.options.find((o) => o.value === v)?.label ?? v,
      );
      if (!selected.length) {
        onNotify?.(`Choose an answer for “${target.node.label}” first`);
        return;
      }
      setConfirm({
        message: composeInteractionMessage(handle, revision, target.node.label, selected),
        note: target.node.submit?.confirm,
        destructive: false,
      });
    } else {
      const b = target.node;
      if (b.action.kind === "copy") {
        void navigator.clipboard?.writeText(b.action.text).catch(() => undefined);
        onNotify?.(`Copied ${b.action.text}`);
        return;
      }
      if (b.action.kind === "open") {
        onNotify?.(`Opening ${b.action.to.kind === "file" ? b.action.to.path : b.label}`);
        return;
      }
      setConfirm({
        message: composeInteractionMessage(handle, revision, b.label),
        note: b.confirm,
        destructive: b.variant === "destructive",
      });
    }
  };

  const send = () => {
    if (!confirm) return;
    onSubmit(confirm.message);
    setSent(confirm.message.split("\n")[0] ?? confirm.message);
    setConfirm(null);
    setEntered(false);
    onExit?.();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (imeOwnsKey(e.nativeEvent)) return;
    // Browser / OS chords always pass (Cmd+R/W/T/L/Q…), even behind the confirm;
    // so do ⇧Esc (Chrome's Task Manager) and a lone modifier.
    if (isBrowserChord(e.nativeEvent) || isBareModifierKey(e.key)) return;
    if (e.key === "Escape" && (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey)) return;
    if (globalThis.document.documentElement.dataset.desktopLeader === "armed" && !confirm) return;
    const mod = e.metaKey || e.ctrlKey;
    let handled = true;
    if (confirm) {
      // The confirm is modal: Esc cancels, ⌘↵ sends, Tab cycles inside it, no
      // other plain key leaks.
      if (e.key === "Escape") setConfirm(null);
      else if (mod && !e.shiftKey && !e.altKey && e.key === "Enter") {
        if (!e.repeat) send();
      } else if (e.key === "Tab" && !mod && !e.altKey) {
        const box = confirmRef.current;
        const stops = box
          ? Array.from(box.querySelectorAll<HTMLElement>("button:not([disabled]), [tabindex]:not([tabindex='-1'])"))
          : [];
        if (stops.length) {
          const at = stops.indexOf(globalThis.document.activeElement as HTMLElement);
          const next = at < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
          stops[next]?.focus();
        }
      } else if (mod || e.altKey) handled = false;
    } else if (entered && (mod || e.altKey) && !(mod && e.key === "Enter")) {
      // An entered widget binds bare keys and ⌘↵ only: app chords (⌘K, ⌥K,
      // ⌘⇧P, ⌘., ⌃H–L window motion, ⌃-) reach the cockpit (R3-14).
      handled = false;
    } else if (!entered) {
      if (mod && e.key === "Enter") prepareSubmit(undefined);
      else if ((e.key === "Enter" || e.key === "l" || e.key === "L") && fields.length > 0) {
        setEntered(true);
        setFieldIdx(0);
      } else if (e.key === "Escape" || e.key === "h" || e.key === "H") onExit?.();
      else handled = false;
    } else if (e.key === "Escape") {
      setEntered(false);
      onExit?.();
    } else if ((e.key === "h" || e.key === "H") && fieldIdx === 0) {
      // `h` on the first field steps out of the widget back to the reader (L-19).
      setEntered(false);
      onExit?.();
    } else if (e.key === "Tab" || e.key === "l" || e.key === "L" || e.key === "h" || e.key === "H") {
      const back = (e.key === "Tab" && e.shiftKey) || e.key === "h" || e.key === "H";
      if (fields.length > 0) setFieldIdx((i) => (i + (back ? -1 : 1) + fields.length) % fields.length);
    } else if (mod && e.key === "Enter") prepareSubmit(field);
    else if (field?.kind === "choice" && (e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const down = e.key === "j" || e.key === "ArrowDown";
      setOptionIdx((o) => ({
        ...o,
        [field.node.id]: Math.max(0, Math.min(field.node.options.length - 1, (o[field.node.id] ?? 0) + (down ? 1 : -1))),
      }));
    } else if (e.key === "Enter" && field) {
      if (field.kind === "choice") {
        const opt = field.node.options[optionIdx[field.node.id] ?? 0];
        if (opt) toggleOption(field.node, opt.value);
      } else if (!field.node.disabled) prepareSubmit(field);
    } else if (/^[1-9]$/.test(e.key) && field?.kind === "choice") {
      const opt = field.node.options[Number(e.key) - 1];
      if (opt) {
        setOptionIdx((o) => ({ ...o, [field.node.id]: Number(e.key) - 1 }));
        toggleOption(field.node, opt.value);
      }
    } else handled = e.key !== " ";
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const fieldFocused = (f: Field) => entered && field === f;

  const renderChoice = (node: ChoiceNode) => {
    const f = fields.find((x) => x.node === node)!;
    const focused = fieldFocused(f);
    const multi = Boolean(node.multiple);
    return (
      <Box
        key={node.id}
        role={multi ? "group" : "radiogroup"}
        aria-label={node.label}
        sx={{
          p: uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${focused ? tokens.border.focusItem : tokens.border.subtle}`,
          bgcolor: focused ? tokens.surface.subtle : "transparent",
          minWidth: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(6), mb: uiSize(4), flexWrap: "wrap" }}>
          <Text role="body" weight={650} sx={{ fontSize: UI_TYPE.base }}>
            {node.label}
          </Text>
          <Text role="micro" tone="muted">
            {multi ? `choose up to ${String(node.max_selected ?? node.options.length)}` : "choose one"}
          </Text>
          {focused ? (
            <Box component="span" sx={{ ml: "auto", display: "inline-flex", gap: uiSize(4), alignItems: "center", fontSize: UI_TYPE.xs, color: tokens.text.muted }}>
              <Keycap keys="J/K" size="xs" /> move <Keycap keys="↵" size="xs" /> {multi ? "toggle" : "pick"}
            </Box>
          ) : null}
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          {node.options.map((opt, i) => {
            const on = (values[node.id] ?? []).includes(opt.value);
            const cur = focused && (optionIdx[node.id] ?? 0) === i;
            const Icon = multi
              ? on
                ? CheckBoxOutlined
                : CheckBoxOutlineBlankOutlined
              : on
                ? RadioButtonCheckedOutlined
                : RadioButtonUncheckedOutlined;
            return (
              <ButtonBase
                key={opt.value}
                role={multi ? "checkbox" : "radio"}
                aria-checked={on}
                onClick={() => {
                  setEntered(true);
                  setFieldIdx(fields.indexOf(f));
                  setOptionIdx((o) => ({ ...o, [node.id]: i }));
                  toggleOption(node, opt.value);
                }}
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "flex-start",
                  gap: uiSize(8),
                  px: uiSize(6),
                  py: uiSize(4),
                  textAlign: "left",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: cur ? tokens.surface.selected : on ? tokens.accent.softBg : "transparent",
                  "&:hover": { bgcolor: cur ? tokens.surface.selected : tokens.surface.hover },
                }}
              >
                <FirstLineGlyph linePx={12.5} lineHeight={1.45}>
                  <Icon sx={{ fontSize: uiSize(14), color: on ? tokens.accent.fg : tokens.text.muted }} />
                </FirstLineGlyph>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Box sx={{ fontSize: UI_TYPE.base, lineHeight: 1.45, color: opt.tone ? tokens.tones[TONE[opt.tone]].fg : tokens.text.primary, fontWeight: on ? 620 : 500 }}>
                    {opt.label}
                  </Box>
                  {opt.detail ? (
                    <Box sx={{ fontSize: UI_TYPE.sm, lineHeight: 1.4, color: tokens.text.muted }}>{opt.detail}</Box>
                  ) : null}
                </Box>
                {focused ? <Keycap keys={String(i + 1)} size="xs" state={cur ? "active" : "available"} /> : null}
              </ButtonBase>
            );
          })}
        </Box>
        {node.submit ? (
          // The choice's own Send control (contract: Mobile button, Desktop ⌘↵):
          // pointer users submit the checked options here; it opens the confirm.
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), mt: uiSize(8) }}>
            <Action
              variant="primary"
              icon={<SendOutlined fontSize="inherit" />}
              shortcut={focused ? "⌘↵" : undefined}
              disabled={(values[node.id] ?? []).length === 0}
              onClick={() => {
                setEntered(true);
                setFieldIdx(fields.indexOf(f));
                prepareSubmit(f);
              }}
            >
              {node.submit.label ?? "Send"}
            </Action>
          </Box>
        ) : null}
      </Box>
    );
  };

  const renderButton = (node: ButtonNode) => {
    const f = fields.find((x) => x.node === node);
    const focused = f ? fieldFocused(f) : false;
    const primary = node.variant === "primary";
    const destructive = node.variant === "destructive";
    return (
      <ButtonBase
        key={node.id}
        disabled={node.disabled}
        onClick={() => {
          if (f) {
            setEntered(true);
            setFieldIdx(fields.indexOf(f));
            prepareSubmit(f);
          }
        }}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: uiSize(26),
          px: uiSize(10),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          fontSize: UI_TYPE.sm,
          fontWeight: 650,
          bgcolor: primary ? tokens.accent.main : destructive ? tokens.tones.error.bg : tokens.surface.panel,
          color: primary ? tokens.accent.contrastText : destructive ? tokens.tones.error.fg : tokens.text.primary,
          border: `1px solid ${focused ? tokens.border.focusItem : primary ? tokens.accent.main : destructive ? tokens.tones.error.border : tokens.border.strong}`,
          outline: focused ? `1px solid ${tokens.border.focusItem}` : "none",
          outlineOffset: "1px",
          opacity: node.disabled ? 0.45 : 1,
        }}
      >
        {node.label}
        {focused ? (
          <Keycap
            keys="↵"
            size="xs"
            surface={primary ? "onSolid" : "default"}
            // A disabled answer is not reachable: its ↵ is dimmed (C-06).
            state={node.disabled ? "inactive" : "available"}
          />
        ) : null}
      </ButtonBase>
    );
  };

  const renderTable = (node: Extract<WidgetNode, { type: "table" }>, key: string) => {
    const cols: Column[] = node.columns.map((c) => (typeof c === "string" ? { label: c } : c));
    const tableId = node.id ?? key;
    const rows = [...node.rows];
    if (sort && sort.table === tableId)
      rows.sort((a, b) => {
        const x = a[sort.col];
        const y = b[sort.col];
        const xv = x !== undefined && x !== null && typeof x === "object" ? x.v : x;
        const yv = y !== undefined && y !== null && typeof y === "object" ? y.v : y;
        return (typeof xv === "number" && typeof yv === "number" ? xv - yv : String(xv).localeCompare(String(yv))) * sort.dir;
      });
    return (
      <Box key={key} sx={{ minWidth: 0 }}>
        <Box sx={{ overflowX: "auto", borderRadius: `${String(UI_RADIUS.inset)}px`, border: `1px solid ${tokens.border.subtle}` }}>
          <Box component="table" sx={{ width: "100%", borderCollapse: "collapse", fontSize: UI_TYPE.md }}>
            <thead>
              <tr>
                {cols.map((c, ci) => (
                  <Box
                    component="th"
                    key={c.label}
                    sx={{
                      textAlign: c.align === "end" ? "right" : c.align === "center" ? "center" : "left",
                      px: uiSize(8),
                      py: uiSize(4),
                      fontWeight: 650,
                      fontSize: UI_TYPE.sm,
                      color: tokens.text.secondary,
                      bgcolor: tokens.surface.subtle,
                      borderBottom: `1px solid ${tokens.border.subtle}`,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {node.sort ? (
                      <ButtonBase
                        onClick={() =>
                          setSort((s) => ({ table: tableId, col: ci, dir: s && s.table === tableId && s.col === ci ? (s.dir === 1 ? -1 : 1) : 1 }))
                        }
                        sx={{ font: "inherit", color: "inherit", gap: uiSize(2) }}
                      >
                        {c.label}
                        {sort && sort.table === tableId && sort.col === ci ? (
                          sort.dir === 1 ? (
                            <ArrowUpwardOutlined sx={{ fontSize: uiSize(11) }} />
                          ) : (
                            <ArrowDownwardOutlined sx={{ fontSize: uiSize(11) }} />
                          )
                        ) : null}
                      </ButtonBase>
                    ) : (
                      c.label
                    )}
                  </Box>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {cols.map((c, ci) => {
                    const cell = row[ci] ?? null;
                    const tone = cell !== null && typeof cell === "object" && cell.tone ? TONE[cell.tone] : undefined;
                    return (
                      <Box
                        component="td"
                        key={c.label}
                        sx={{
                          px: uiSize(8),
                          py: uiSize(4),
                          textAlign: c.align === "end" ? "right" : c.align === "center" ? "center" : "left",
                          fontFamily: c.format === "code" || c.format === "number" ? UI_FONT_FAMILY.mono : undefined,
                          fontSize: c.format === "code" ? UI_TYPE.sm : undefined,
                          color: tone ? tokens.tones[tone].fg : tokens.text.primary,
                          borderTop: ri ? `1px solid ${tokens.border.subtle}` : undefined,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {c.format === "status" && tone ? (
                          <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
                            <ToneGlyph tone={tone} size={11} />
                            {cellValue(cell)}
                          </Box>
                        ) : (
                          cellValue(cell)
                        )}
                      </Box>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Box>
        </Box>
        {node.caption ? (
          <Text role="micro" tone="muted" sx={{ mt: uiSize(3) }}>
            {node.caption}
          </Text>
        ) : null}
      </Box>
    );
  };

  const renderNode = (node: WidgetNode, key: string): React.ReactNode => {
    switch (node.type) {
      case "stack":
        return (
          <Box
            key={key}
            sx={{
              display: "flex",
              flexDirection: node.direction === "row" ? "row" : "column",
              flexWrap: node.wrap || node.direction === "row" ? "wrap" : "nowrap",
              gap: uiSize(node.gap === "lg" ? 14 : node.gap === "sm" ? 6 : node.gap === "xs" ? 4 : 10),
              alignItems: node.align === "center" ? "center" : node.align === "end" ? "flex-end" : node.direction === "row" ? "center" : "stretch",
              minWidth: 0,
            }}
          >
            {node.children.map((c, i) => renderNode(c, `${key}.${String(i)}`))}
          </Box>
        );
      case "section":
        return (
          <Box key={key} sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
            <Text role="overline" tone="muted">
              {node.title}
            </Text>
            {node.children.map((c, i) => renderNode(c, `${key}.${String(i)}`))}
          </Box>
        );
      case "card":
        return (
          <Box key={key} sx={{ display: "flex", flexDirection: "column", gap: uiSize(10), minWidth: 0 }}>
            {node.children.map((c, i) => renderNode(c, `${key}.${String(i)}`))}
            {node.actions?.length ? (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(6), alignItems: "center" }}>
                {node.actions.map(renderButton)}
                <Box sx={{ flex: 1 }} />
                <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), fontSize: UI_TYPE.xs, color: tokens.text.muted }}>
                  {/* One live ⌘↵ (C-05): inside a field, the field's own Send owns it. */}
                  <Keycap keys="⌘↵" size="xs" state={owns && !entered ? "available" : "inactive"} /> send answer
                </Box>
              </Box>
            ) : null}
          </Box>
        );
      case "divider":
        return <Box key={key} sx={{ height: "1px", bgcolor: tokens.border.subtle }} />;
      case "text":
        return (
          <Text
            key={key}
            role={node.variant === "title" ? "section" : node.variant === "caption" ? "caption" : "body"}
            tone={node.variant === "caption" ? "muted" : node.tone === "error" ? "error" : node.tone === "warning" ? "warning" : node.tone === "success" ? "success" : undefined}
            sx={{ fontSize: node.variant === "caption" ? UI_TYPE.sm : node.variant === "title" ? UI_TYPE.lg : UI_TYPE.base, lineHeight: 1.5 }}
          >
            {node.text}
          </Text>
        );
      case "kv":
        return (
          <Box key={key} sx={{ display: "grid", gridTemplateColumns: `minmax(${uiSize(90)}, max-content) minmax(0, 1fr)`, columnGap: uiSize(12), rowGap: uiSize(3), fontSize: UI_TYPE.md }}>
            {node.items.map((it) => (
              <React.Fragment key={it.k}>
                <Box sx={{ color: tokens.text.muted }}>{it.k}</Box>
                <Box sx={{ color: it.tone ? tokens.tones[TONE[it.tone]].fg : tokens.text.primary, fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.sm, overflowWrap: "anywhere" }}>
                  {String(it.v)}
                </Box>
              </React.Fragment>
            ))}
          </Box>
        );
      case "table":
        return renderTable(node, key);
      case "gallery": {
        const images: LightboxImage[] = node.images.map((im) => ({
          src: im.src.kind === "artifact" ? im.src.url : "",
          alt: im.alt,
          caption: im.caption,
        }));
        return (
          <Box key={key} sx={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(128)}, 1fr))`, gap: uiSize(8) }}>
            {images.map((im, i) => (
              <ButtonBase
                key={im.alt}
                onClick={() => onOpenImage(images, i)}
                aria-label={`Open image: ${im.alt}`}
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: uiSize(4),
                  p: uiSize(4),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  border: `1px solid ${tokens.border.subtle}`,
                  bgcolor: tokens.surface.subtle,
                  "&:hover": { borderColor: tokens.border.strong },
                }}
              >
                <Box component="img" src={im.src} alt={im.alt} sx={{ width: "100%", aspectRatio: "4 / 3", objectFit: "contain", borderRadius: `${String(UI_RADIUS.inset)}px`, bgcolor: tokens.surface.canvas }} />
                {im.caption ? (
                  <Box sx={{ fontSize: UI_TYPE.xs, color: tokens.text.muted, textAlign: "left", lineHeight: 1.35 }}>{im.caption}</Box>
                ) : null}
              </ButtonBase>
            ))}
          </Box>
        );
      }
      case "choice":
        return renderChoice(node);
      case "button":
        return renderButton(node);
      case "alert":
        return (
          <Box
            key={key}
            sx={{
              display: "flex",
              gap: uiSize(8),
              px: uiSize(10),
              py: uiSize(6),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.tones[node.severity].bg,
              border: `1px solid ${tokens.tones[node.severity].border}`,
            }}
          >
            <FirstLineGlyph linePx={12.5} lineHeight={1.45}>
              <ToneGlyph tone={node.severity} size={12} />
            </FirstLineGlyph>
            <Box sx={{ fontSize: UI_TYPE.base, lineHeight: 1.45, color: tokens.text.primary }}>
              {node.title ? <b>{`${node.title} · `}</b> : null}
              {node.text}
            </Box>
          </Box>
        );
      default:
        return null;
    }
  };

  return (
    <Box
      ref={rootRef}
      tabIndex={-1}
      data-reader-widget="interactive"
      data-cowboy-widget={handle}
      aria-label={`Widget ${document.title}`}
      onKeyDown={onKeyDown}
      onFocus={() => setOwns(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOwns(false);
          // Leaving the card leaves its fields too; the next visit starts at `↵ answer`.
          if (!confirm) setEntered(false);
        }
      }}
      sx={{
        position: "relative",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        border: `1px solid ${owns ? tokens.border.focusItem : tokens.border.subtle}`,
        bgcolor: tokens.surface.panel,
        overflow: "hidden",
        minWidth: 0,
        outline: "none",
      }}
    >
      <Box
        sx={{
          minHeight: uiSize(36),
          px: uiSize(10),
          py: uiSize(6),
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          flexWrap: "wrap",
        }}
      >
        <Box
          sx={{
            width: uiSize(22),
            height: uiSize(22),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: tokens.accent.softBg,
            border: `1px solid ${tokens.accent.softBorder}`,
            color: tokens.accent.fg,
            display: "grid",
            placeItems: "center",
            flexShrink: 0,
          }}
        >
          <WidgetsOutlined sx={{ fontSize: uiSize(12.5) }} />
        </Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Text as="div" role="caption" weight={660} truncate>
            {document.title}
          </Text>
          {document.summary ? (
            <Text as="div" role="micro" tone="muted" truncate>
              {sent ? `Answered · ${sent}` : document.summary}
            </Text>
          ) : null}
        </Box>
        <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>{`#${handle} · r${String(revision)} · ${age}`}</Text>
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), fontSize: UI_TYPE.xs, color: tokens.text.muted }}>
          {confirm ? null : entered ? (
            <>
              <Keycap keys="⇥" size="xs" />
              <Keycap keys="H/L" size="xs" /> fields <Keycap keys="Esc" size="xs" />
            </>
          ) : (
            <>
              <Keycap keys="↵" size="xs" state={owns || selected ? "available" : "inactive"} /> answer
            </>
          )}
        </Box>
      </Box>
      <Box sx={{ p: uiSize(10), display: "flex", flexDirection: "column", gap: uiSize(10), opacity: sent ? 0.72 : 1 }}>
        {renderNode(document.root, "root")}
      </Box>
      {confirm && confirmHost ? createPortal(
        // The card's confirm sits in the shared modal layer (L8): scrim click
        // and Esc dismiss, and it owns Esc/⌘↵ while open. React still bubbles
        // its keys to the card's onKeyDown through the portal.
        <ModalLayer onDismiss={() => setConfirm(null)} zIndex={50}>
          <Box
            ref={confirmRef}
            tabIndex={-1}
            role="alertdialog"
            aria-label="Confirm widget answer"
            sx={{
              outline: "none",
              width: "100%",
              maxWidth: uiSize(560),
              p: uiSize(12),
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${confirm.destructive ? tokens.tones.error.border : tokens.border.strong}`,
              boxShadow: tokens.shadow.overlay,
              display: "flex",
              flexDirection: "column",
              gap: uiSize(8),
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8) }}>
              <Text role="section" sx={{ flex: 1 }}>
                {confirm.destructive ? "Send this destructive answer?" : "Send this answer to the agent?"}
              </Text>
              <CloseAction onClick={() => setConfirm(null)} subject="confirmation" />
            </Box>
            {confirm.note ? (
              <Text role="caption" tone="secondary">
                <b>Agent note: </b>
                {confirm.note}
              </Text>
            ) : null}
            <Box
              component="pre"
              sx={{
                m: 0,
                p: uiSize(8),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.subtle,
                border: `1px solid ${tokens.border.subtle}`,
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.sm,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                color: tokens.text.primary,
              }}
            >
              {confirm.message}
            </Box>
            <Text role="micro" tone="muted">
              This exact message becomes your next turn; the widget sends nothing else.
            </Text>
            <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6) }}>
              <ChromeAction
                label="Send answer"
                icon={<SendOutlined fontSize="inherit" />}
                shortcut="⌘↵"
                tone={confirm.destructive ? "danger" : "primary"}
                onClick={send}
              />
            </Box>
          </Box>
        </ModalLayer>,
        confirmHost,
      ) : null}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Fixture: the staging dry-run question the main agent publishes before the
// gated step (plan item 5, "Prepare staging dry-run; wait for operator approval").

function snapshotSvg(title: string, dark: boolean, landscape: boolean, lines: readonly string[]): string {
  const w = landscape ? 320 : 180;
  const h = landscape ? 180 : 320;
  const bg = dark ? "#0f1115" : "#f5f6f8";
  const card = dark ? "#1b1e25" : "#ffffff";
  const fg = dark ? "#e6e8ee" : "#1c1f26";
  const mute = dark ? "#8b90a0" : "#6b7080";
  const cards = lines
    .map((line, i) => {
      const y = 46 + i * 42;
      return `<rect x="10" y="${String(y)}" width="${String(w - 20)}" height="34" rx="7" fill="${card}" stroke="${dark ? "#2a2e38" : "#e3e5ea"}"/>
<circle cx="24" cy="${String(y + 17)}" r="6" fill="${i === 0 ? "#f59e0b" : "#22c55e"}"/>
<text x="36" y="${String(y + 15)}" font-family="sans-serif" font-size="9" fill="${fg}">${line}</text>
<text x="36" y="${String(y + 27)}" font-family="sans-serif" font-size="7.5" fill="${mute}">cardea · hawk · just now</text>`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(w)}" height="${String(h)}" viewBox="0 0 ${String(w)} ${String(h)}">
<rect width="${String(w)}" height="${String(h)}" rx="16" fill="${bg}"/>
<text x="12" y="30" font-family="sans-serif" font-size="13" font-weight="700" fill="${fg}">${title}</text>
${cards}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const STAGING_DRY_RUN_WIDGET: WidgetDocument = {
  schema: "cowboy.widget/1",
  title: "Staging dry-run · choose scope",
  summary: "Waiting for your answer before `wrangler deploy --env staging --dry-run`",
  presentation: { inline: true, height: "lg" },
  root: {
    type: "card",
    id: "dry-run",
    children: [
      {
        type: "text",
        text: "The outbox suite is green. Before the gated dry-run, confirm which checks it should include and review the iOS inbox snapshots.",
        variant: "body",
      },
      {
        type: "kv",
        items: [
          { k: "Worktree", v: "feat/cardea-v3-outbox @ 3b66c29f" },
          { k: "Target", v: "cardea-stg (D1, Workers)" },
          { k: "Strict v3", v: "off (CARDEA_REQUIRE_V3_CBOR unset)", tone: "warning" },
        ],
      },
      {
        type: "table",
        id: "outbox-rows",
        caption: "cardea_apns_badge_sync_outbox · staging rows touched by migration 0014",
        sort: true,
        columns: [
          { label: "Device", format: "code" },
          { label: "Last status", align: "end", format: "number" },
          { label: "Attempts", align: "end", format: "number" },
          { label: "State", format: "status" },
        ],
        rows: [
          ["dev-iphone16pro-9a2f", 200, 1, { v: "delivered", tone: "success" }],
          ["dev-ipad-sim-03e1", 410, 1, { v: "terminal_410", tone: "warning" }],
          ["dev-mba-m4-4c18", 503, 3, { v: "pending", tone: "info" }],
          ["dev-iphone15-77b0", 429, 2, { v: "pending", tone: "info" }],
        ],
      },
      {
        type: "gallery",
        images: [
          {
            src: { kind: "artifact", url: snapshotSvg("Inbox", false, false, ["Approve staging dry-run", "APNs 410 pruned", "Review: approve"]) },
            alt: "iPhone inbox, portrait, light",
            caption: "Portrait · light",
          },
          {
            src: { kind: "artifact", url: snapshotSvg("Inbox", true, false, ["Approve staging dry-run", "APNs 410 pruned", "Review: approve"]) },
            alt: "iPhone inbox, portrait, dark",
            caption: "Portrait · dark",
          },
          {
            src: { kind: "artifact", url: snapshotSvg("Inbox", false, true, ["请检查审批卡片文本是否截断", "Approve staging dry-run"]) },
            alt: "iPhone inbox, landscape, long Chinese caption",
            caption: "Landscape · 中文 caption wraps to two lines",
          },
        ],
      },
      {
        type: "choice",
        id: "checks",
        label: "Include in the dry-run",
        multiple: true,
        max_selected: 3,
        value: ["migration", "worker"],
        options: [
          { value: "migration", label: "D1 migration 0014 (plan only)", detail: "Prints the SQL against cardea-stg; nothing is applied" },
          { value: "worker", label: "Worker bundle size and bindings", detail: "wrangler deploy --dry-run --outdir dist" },
          { value: "strict", label: "Strict v3 flag preview", detail: "Simulates CARDEA_REQUIRE_V3_CBOR=1 against 24 legacy fixtures", tone: "warning" },
        ],
        submit: { label: "Run the dry-run", confirm: "Staging only. Production stays untouched (暂时不要发布生产环境)." },
      },
    ],
    actions: [
      { type: "button", id: "skip", label: "Skip the dry-run for now", action: { kind: "prompt" }, variant: "secondary" },
      {
        type: "button",
        id: "discard",
        label: "Discard the staging plan",
        action: { kind: "prompt" },
        variant: "destructive",
        confirm: "Deletes the generated plan files under dist/; the worktree keeps your code.",
      },
    ],
  },
};
