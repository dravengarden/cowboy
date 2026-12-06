// Type-specific viewers for the artifact browser (docs/design/artifact-browser.md
// §3). Each viewer is the Viewer region's content and owns its keymap while the
// region has focus; the browser forwards `[x` / `]x` bracket pairs it does not
// claim itself (`[f` `]f` are files) as a `ViewerCommand`.
//
// Markdown is the existing `DesktopDocReview` and is mounted by the browser.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase, InputBase } from "@mui/material";
import {
  ArrowDownwardOutlined,
  ChevronLeftOutlined,
  ChevronRightOutlined,
  ChevronRightRounded,
  CodeOutlined,
  EditNoteOutlined,
  ContentCopyOutlined,
  FitScreenOutlined,
  InsertDriveFileOutlined,
  OpenInNewOutlined,
  PushPinOutlined,
  SearchOutlined,
  VerticalAlignBottomRounded,
  VerticalSplitOutlined,
  ViewAgendaOutlined,
  ZoomInOutlined,
} from "@mui/icons-material";
import {
  Action,
  ChromeAction,
  CloseAction,
  KeyScope,
  ChromeGroup,
  KeyClaim,
  Keycap,
  MicroBadge,
  Tag,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import { decodePatch } from "@cowboy/web/desktop/review/unifiedPatchDecoder";
import { splitDiff, type SplitRowKind } from "@cowboy/web/desktop/review/splitDiffModel";
import type { ArtifactFile, ArtifactNote, WorkItemMeta } from "./artifactBrowserFixtures";
import { isBareModifierKey, TIMEOUTLEN_MS, usePendingG } from "./desktopFormRows";
import { imeOwnsKey } from "./desktopKeyOwnership";

/** A key sequence the browser hands to the open viewer (`[c`, `]` …). */
export interface ViewerCommand {
  readonly seq: number;
  readonly kind: "bracket";
  readonly dir: -1 | 1;
  /** Second key of the pair, or `null` when `[` / `]` stood alone (timeout). */
  readonly key: string | null;
}

export interface ArtifactViewerProps {
  readonly file: ArtifactFile;
  /** Images in the same folder, for the filmstrip. */
  readonly siblings: readonly ArtifactFile[];
  readonly notes: readonly ArtifactNote[];
  readonly focused: boolean;
  readonly command: ViewerCommand | null;
  readonly meta: WorkItemMeta;
  readonly onAddNote: (section: string, quote: string, comment: string) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onNotify: (msg: string) => void;
  /** Orphaned notes (missing files) can still be resolved or removed. */
  readonly onResolveNote?: ((id: string) => void) | undefined;
  readonly onRemoveNote?: ((id: string) => void) | undefined;
}

// ---------------------------------------------------------------------------
// Shared pieces.

export function isTextTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
}

/**
 * Keys that continue the cockpit's leader (`␣` then a letter) while focus is
 * in the artifact pane. The hub owns them (R2-02), so they must reach it with
 * `defaultPrevented` still false; viewers skip them through this mark instead.
 */
const leaderKeys = new WeakSet<Event>();
/** The hub's leader groups that wait for a second key (`␣W` `␣T` `␣U` `␣S` `␣Z` `␣A` `␣V`). */
export const LEADER_GROUP_KEYS: ReadonlySet<string> = new Set(["w", "t", "u", "s", "z", "a", "v"]);
export function markLeaderKey(event: Event): void {
  leaderKeys.add(event);
}
export function isLeaderKey(e: React.SyntheticEvent | Event): boolean {
  return leaderKeys.has("nativeEvent" in e ? e.nativeEvent : e);
}

/** Viewer keys run only for plain keys that nobody upstream consumed. */
function plainKey(e: React.KeyboardEvent): boolean {
  return !(
    e.defaultPrevented ||
    isLeaderKey(e) ||
    isBareModifierKey(e.key) ||
    e.nativeEvent.isComposing ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    isTextTarget(e.target)
  );
}

/** A pending sequence key (`g`, `z`) with Vim `timeoutlen`; `take()` clears it. */
function usePendingKey<K extends string>(): { arm: (key: K) => void; take: () => K | null } {
  const ref = useRef<{ key: K; at: number } | null>(null);
  return useMemo(
    () => ({
      arm: (key: K) => {
        ref.current = { key, at: Date.now() };
      },
      take: () => {
        const p = ref.current;
        ref.current = null;
        return p && Date.now() - p.at < TIMEOUTLEN_MS ? p.key : null;
      },
    }),
    [],
  );
}

function copy(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

function useCommand(command: ViewerCommand | null, run: (c: ViewerCommand) => void): void {
  const last = useRef(command?.seq ?? 0);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!command || command.seq === last.current) return;
    last.current = command.seq;
    runRef.current(command);
  }, [command]);
}

/** Keeps the row with `data-row={index}` in view as the cursor moves. */
function useScrollCursor(ref: React.RefObject<HTMLElement | null>, index: number): void {
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>(`[data-row="${String(index)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [ref, index]);
}

function Legend({ items }: { items: readonly (readonly [string, string])[] }): React.JSX.Element {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        minWidth: 0,
        overflow: "hidden",
        flexShrink: 1,
      }}
    >
      {items.map(([keys, label]) => (
        <Box
          key={keys}
          sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3), flexShrink: 0 }}
        >
          <Keycap keys={keys} size="xs" />
          <Box component="span" data-legend-label="">
            <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
              {label}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/**
 * Viewer chrome: one toolbar (what is shown · its keys · its actions) above a
 * scrolling body. The legend sheds its words first when the pane is tight —
 * keycaps never go.
 */
function ViewerFrame({
  viewerId,
  label,
  legend,
  actions,
  footer,
  onKeyDown,
  bodyRef,
  bodySx,
  children,
}: {
  viewerId: string;
  label: React.ReactNode;
  legend: readonly (readonly [string, string])[];
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  bodyRef?: React.RefObject<HTMLDivElement | null> | undefined;
  bodySx?: Record<string, unknown> | undefined;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // The legend and actions are live only while the viewer owns the keys and
  // no text field inside it has focus (L70/L74: no bare letter while typing).
  const [live, setLive] = useState(false);
  return (
    <Box
      tabIndex={0}
      data-artifact-viewer={viewerId}
      data-desktop-keys="own"
      onKeyDown={onKeyDown}
      onFocusCapture={(e) => setLive(!isTextTarget(e.target))}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setLive(false);
      }}
      sx={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        outline: "none",
        bgcolor: tokens.surface.canvas,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(10),
          px: uiSize(12),
          minHeight: uiSize(34),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          minWidth: 0,
          containerType: "inline-size",
          [`@container (max-width: ${uiSize(620)})`]: {
            "& [data-legend-label]": { display: "none" },
          },
        }}
      >
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            minWidth: 0,
            flex: "1 1 auto",
          }}
        >
          {label}
        </Box>
        <KeyScope focused={live}>
          <Legend items={legend} />
          {actions ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flexShrink: 0 }}>
              {actions}
            </Box>
          ) : null}
        </KeyScope>
      </Box>
      <Box
        ref={bodyRef}
        sx={{ flex: 1, minHeight: 0, overflow: "auto", position: "relative", ...bodySx }}
      >
        {children}
      </Box>
      {footer}
    </Box>
  );
}

/**
 * Inline note field. While it has focus it owns `Esc` (L74: outer `Esc` caps
 * dim) and `⌘↵`; no bare letter reaches the viewer.
 */
export function NoteComposer({
  anchor,
  quote,
  onSave,
  onCancel,
}: {
  anchor: string;
  quote: string;
  onSave: (comment: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    requestAnimationFrame(() => ref.current?.focus());
  }, []);
  const save = () => {
    if (draft.trim()) onSave(draft.trim());
  };
  return (
    // While typing, the composer owns both Esc and ⌘↵ (one live cap each, C-05).
    <KeyClaim keys={["Esc", "⌘↵"]} active={focused}>
      <Box
        sx={{
          m: uiSize(8),
          p: uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.elevated,
          border: `1px solid ${tokens.accent.softBorder}`,
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(6), minWidth: 0 }}>
          <Text
            role="micro"
            tone="accent"
            weight={650}
            sx={{ fontFamily: UI_FONT_FAMILY.mono, flexShrink: 0 }}
          >
            {anchor}
          </Text>
          <Text role="micro" tone="muted" truncate sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
            {quote}
          </Text>
        </Box>
        <InputBase
          inputRef={ref}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            // IME composition owns Esc / ↵ (K-07, L-16).
            if (imeOwnsKey(e.nativeEvent)) return;
            if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.repeat) {
              e.preventDefault();
              e.stopPropagation();
              save();
            }
          }}
          placeholder="What should change?"
          multiline
          minRows={2}
          fullWidth
          sx={{ mt: uiSize(4), fontSize: UI_TYPE.md, color: tokens.text.primary }}
        />
        <Box
          sx={{
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: uiSize(4),
            mt: uiSize(6),
          }}
        >
          {/* Real controls (K-11): × cancels (Esc), Add note saves (⌘↵). */}
          <CloseAction subject="note" onClick={onCancel} />
          <KeyScope focused={focused}>
            <Action variant="primary" shortcut="⌘↵" disabled={!draft.trim()} onClick={save}>
              Add note
            </Action>
          </KeyScope>
        </Box>
      </Box>
    </KeyClaim>
  );
}

interface Composing {
  readonly section: string;
  readonly quote: string;
}

function useComposer(
  rootRef: React.RefObject<HTMLElement | null>,
  onAddNote: ArtifactViewerProps["onAddNote"],
): {
  composing: Composing | null;
  open: (c: Composing) => void;
  node: React.ReactNode;
} {
  const [composing, setComposing] = useState<Composing | null>(null);
  const close = () => {
    setComposing(null);
    requestAnimationFrame(() =>
      rootRef.current?.querySelector<HTMLElement>("[data-artifact-viewer]")?.focus(),
    );
  };
  const node = composing ? (
    <NoteComposer
      key={composing.section}
      anchor={composing.section}
      quote={composing.quote}
      onCancel={close}
      onSave={(comment) => {
        onAddNote(composing.section, composing.quote, comment);
        close();
      }}
    />
  ) : null;
  return { composing, open: setComposing, node };
}

function NoteMark({ notes }: { notes: readonly ArtifactNote[] }): React.JSX.Element | null {
  if (!notes.length) return null;
  return (
    <MicroBadge
      id="notes"
      label={`${String(notes.length)} note${notes.length === 1 ? "" : "s"}`}
      hint={notes.map((n) => n.comment).join(" · ")}
      tone="accent"
      count={notes.length}
      icon={<EditNoteOutlined />}
    />
  );
}

/** Mono gutter + text row used by the log, code and diff viewers. */
function LineRow({
  index,
  gutter,
  cursor,
  noted,
  bg,
  gutterChars = 3,
  children,
  onClick,
}: {
  index: number;
  /** Digits the gutter reserves, so every row's text starts in one column. */
  gutterChars?: number | undefined;
  gutter: React.ReactNode;
  cursor: boolean;
  noted: boolean;
  bg?: string | undefined;
  children: React.ReactNode;
  onClick: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-row={index}
      onClick={onClick}
      sx={{
        display: "flex",
        alignItems: "stretch",
        minWidth: "max-content",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.sm,
        lineHeight: 1.7,
        cursor: "default",
        bgcolor: cursor ? tokens.surface.selected : noted ? tokens.accent.focusFill : bg,
        "&:hover": { bgcolor: cursor ? tokens.surface.selected : tokens.surface.hover },
      }}
    >
      <Box
        sx={{
          position: "sticky",
          left: 0,
          flexShrink: 0,
          display: "flex",
          justifyContent: "flex-end",
          gap: uiSize(6),
          px: uiSize(8),
          minWidth: `calc(${String(gutterChars)}ch + ${uiSize(16)})`,
          color: cursor ? tokens.editor.lineNumberActive : tokens.editor.lineNumber,
          bgcolor: tokens.editor.gutter,
          userSelect: "none",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {gutter}
      </Box>
      <Box sx={{ pl: uiSize(10), pr: uiSize(16), whiteSpace: "pre", color: tokens.text.primary }}>
        {children}
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// item.ts — metadata card, `r` raw.

export function MetadataViewer({
  file,
  meta,
  focused,
  onNotify,
}: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [raw, setRaw] = useState(false);
  const created = new Date(meta.created);
  const rows: readonly (readonly [string, React.ReactNode])[] = [
    [
      "id",
      <Text key="id" role="mono">
        {meta.id}
      </Text>,
    ],
    ["recipe", <Tag key="recipe" label={meta.recipe} tone="accent" />],
    [
      "projects",
      <Box key="projects" sx={{ display: "flex", gap: uiSize(4), flexWrap: "wrap" }}>
        {meta.projects.map((p) => (
          <Tag key={p} label={p} />
        ))}
      </Box>,
    ],
    [
      "created",
      <Text key="created" role="mono" tone="secondary">
        {`${created.toISOString().slice(0, 16).replace("T", " ")} UTC`}
      </Text>,
    ],
    [
      "schema",
      <Text key="schema" role="mono" tone="muted">
        {`work item v${String(meta.version)} · defineWorkspaceWorkItem`}
      </Text>,
    ],
  ];
  const source = file.text ?? "";
  return (
    <ViewerFrame
      viewerId="metadata"
      label={
        <Text role="caption" tone="secondary" truncate>
          {raw ? "item.ts · TypeScript" : "Work-item metadata"}
        </Text>
      }
      // `r` is the chip's own key; `y` (copy, raw only) is the one hidden key, so the legend names it.
      legend={raw ? [["y", "copy"]] : []}
      actions={
        <ChromeAction
          label={raw ? "Show the metadata card" : "Show the raw TypeScript"}
          icon={<CodeOutlined fontSize="inherit" />}
          shortcut="r"
          active={raw}
          inScope={focused}
          onClick={() => setRaw((v) => !v)}
        />
      }
      onKeyDown={(e) => {
        if (!plainKey(e)) return;
        if (e.key === "r") {
          e.preventDefault();
          setRaw((v) => !v);
        } else if (e.key === "y" && raw) {
          e.preventDefault();
          copy(source);
          onNotify("Copied item.ts");
        }
      }}
    >
      {raw ? (
        <Box sx={{ py: uiSize(8) }}>
          {source
            .replace(/\n$/, "")
            .split("\n")
            .map((line, i) => (
              <LineRow
                key={i}
                index={i}
                gutter={i + 1}
                cursor={false}
                noted={false}
                onClick={() => undefined}
              >
                <SyntaxTs text={line} />
              </LineRow>
            ))}
        </Box>
      ) : (
        <Box sx={{ p: uiSize(16), maxWidth: uiSize(640) }}>
          <Box
            sx={{
              p: uiSize(16),
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Text role="overline" tone="muted">
              Lasso work item
            </Text>
            <Text role="title" as="h2" sx={{ display: "block", mt: uiSize(4) }}>
              {meta.title}
            </Text>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: `max-content minmax(0, 1fr)`,
                columnGap: uiSize(16),
                rowGap: uiSize(10),
                alignItems: "center",
                mt: uiSize(14),
              }}
            >
              {rows.map(([k, v]) => (
                <React.Fragment key={k}>
                  <Text role="caption" tone="muted">
                    {k}
                  </Text>
                  <Box sx={{ minWidth: 0 }}>{v}</Box>
                </React.Fragment>
              ))}
            </Box>
          </Box>
          <Text role="micro" tone="muted" sx={{ display: "block", mt: uiSize(8) }}>
            Typed coordination metadata. Execution state (plan, progress, reviews) lives in the
            runtime, never here.
          </Text>
        </Box>
      )}
    </ViewerFrame>
  );
}

/** Minimal TS colouring for `item.ts` (keywords, strings, numbers). */
function SyntaxTs({ text }: { text: string }): React.JSX.Element {
  const tokens = useUiTokens();
  const parts = text.split(
    /("(?:[^"\\]|\\.)*"|\b(?:import|from|export|const)\b|\b\d+\b|[A-Za-z_]\w*(?=:))/g,
  );
  return (
    <>
      {parts.map((p, i) => {
        if (!p) return null;
        const color = p.startsWith('"')
          ? tokens.syntax.string
          : /^(import|from|export|const)$/.test(p)
            ? tokens.syntax.keyword
            : /^\d+$/.test(p)
              ? tokens.syntax.number
              : i % 2 === 1
                ? tokens.syntax.property
                : undefined;
        return (
          <Box key={i} component="span" sx={{ color }}>
            {p}
          </Box>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Images — fit / 100 % (`z`), filmstrip (`[` `]`), notes on a point.

export function ImageViewer({
  file,
  siblings,
  notes,
  focused,
  command,
  onAddNote,
  onOpenFile,
}: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [actual, setActual] = useState(false);
  const composer = useComposer(rootRef, onAddNote);
  const index = Math.max(
    0,
    siblings.findIndex((s) => s.path === file.path),
  );
  const step = (d: number) => {
    const next = siblings[(index + d + siblings.length) % siblings.length];
    if (next && next.path !== file.path) onOpenFile(next.path);
  };
  useCommand(command, (c) => {
    if (c.key === null) step(c.dir);
  });
  const image = file.image;
  const points = notes
    .map((n) => {
      const m = /^point (\d+)%,(\d+)%$/.exec(n.section);
      return m ? { note: n, x: Number(m[1]), y: Number(m[2]) } : null;
    })
    .filter((p): p is { note: ArtifactNote; x: number; y: number } => p !== null);
  const draftPoint = composer.composing
    ? /^point (\d+)%,(\d+)%$/.exec(composer.composing.section)
    : null;
  return (
    <Box ref={rootRef} sx={{ height: "100%" }}>
      <ViewerFrame
        viewerId="image"
        label={
          <>
            <Text role="caption" tone="secondary" truncate>
              {image ? `${String(image.width)}×${String(image.height)}` : "Image"}
            </Text>
            <Text role="micro" tone="muted" tabular sx={{ flexShrink: 0 }}>
              {`${String(index + 1)} / ${String(siblings.length)}`}
            </Text>
          </>
        }
        // `[` `]` are the toolbar chips' own keys; the legend never repeats a cap (C-07).
        legend={[["c", "note"]]}
        actions={
          <ChromeGroup label="Image actions">
            <ChromeAction
              label="Previous image"
              icon={<ChevronLeftOutlined fontSize="inherit" />}
              shortcut="["
              inScope={focused}
              onClick={() => step(-1)}
            />
            <ChromeAction
              label="Next image"
              icon={<ChevronRightOutlined fontSize="inherit" />}
              shortcut="]"
              inScope={focused}
              onClick={() => step(1)}
            />
            <ChromeAction
              label={actual ? "Fit to the viewer" : "Actual size (100 %)"}
              icon={
                actual ? (
                  <FitScreenOutlined fontSize="inherit" />
                ) : (
                  <ZoomInOutlined fontSize="inherit" />
                )
              }
              shortcut="z"
              active={actual}
              inScope={focused}
              onClick={() => setActual((v) => !v)}
            />
          </ChromeGroup>
        }
        footer={
          <>
            {composer.node}
            {siblings.length > 1 ? (
              <Box
                role="listbox"
                aria-label="Images in this folder"
                sx={{
                  display: "flex",
                  gap: uiSize(6),
                  px: uiSize(12),
                  py: uiSize(6),
                  overflowX: "auto",
                  bgcolor: tokens.surface.subtle,
                  borderTop: `1px solid ${tokens.border.subtle}`,
                  flexShrink: 0,
                }}
              >
                {siblings.map((s) => {
                  const current = s.path === file.path;
                  return (
                    <ButtonBase
                      key={s.path}
                      role="option"
                      aria-selected={current}
                      aria-label={s.path}
                      title={s.path.split("/").pop()}
                      onClick={() => onOpenFile(s.path)}
                      sx={{
                        p: uiSize(3),
                        borderRadius: `${String(UI_RADIUS.control)}px`,
                        bgcolor: current ? tokens.surface.selected : "transparent",
                        "&:hover": {
                          bgcolor: current ? tokens.surface.selected : tokens.surface.hover,
                        },
                      }}
                    >
                      <Box
                        component="img"
                        src={s.image?.src}
                        alt=""
                        sx={{
                          height: uiSize(44),
                          display: "block",
                          borderRadius: `${String(UI_RADIUS.inset)}px`,
                          opacity: current ? 1 : 0.7,
                        }}
                      />
                    </ButtonBase>
                  );
                })}
              </Box>
            ) : null}
          </>
        }
        onKeyDown={(e) => {
          if (!plainKey(e)) return;
          let handled = true;
          if (e.key === "z") setActual((v) => !v);
          else if (e.key === "c")
            composer.open({ section: "point 50%,50%", quote: file.path.split("/").pop() ?? "" });
          else handled = false;
          if (handled) e.preventDefault();
        }}
        bodySx={{
          display: "grid",
          gridTemplateRows: actual ? undefined : "minmax(0, 1fr)",
          gridTemplateColumns: actual ? undefined : "minmax(0, 1fr)",
          placeItems: actual ? "start" : "center",
          p: uiSize(16),
          bgcolor: tokens.surface.inset,
          // Fit mode sizes the image box from the body's content box (cq units).
          ...(actual ? {} : { containerType: "size" }),
        }}
      >
        {image ? (
          <Box
            sx={
              actual
                ? { position: "relative", display: "inline-block", lineHeight: 0 }
                : {
                    // The wrapper is exactly the rendered image box (no
                    // letterbox), so click and pin percentages stay on the
                    // image for portrait and landscape alike.
                    position: "relative",
                    lineHeight: 0,
                    width: `min(100cqw, calc(100cqh * ${String(image.width)} / ${String(image.height)}))`,
                    aspectRatio: `${String(image.width)} / ${String(image.height)}`,
                  }
            }
          >
            <Box
              component="img"
              src={image.src}
              alt={image.alt}
              title="Click to note a point"
              onClick={(e: React.MouseEvent<HTMLImageElement>) => {
                const r = e.currentTarget.getBoundingClientRect();
                const x = Math.round(((e.clientX - r.left) / r.width) * 100);
                const y = Math.round(((e.clientY - r.top) / r.height) * 100);
                composer.open({
                  section: `point ${String(x)}%,${String(y)}%`,
                  quote: file.path.split("/").pop() ?? "",
                });
              }}
              sx={
                actual
                  ? {
                      display: "block",
                      width: `${String(image.width)}px`,
                      height: `${String(image.height)}px`,
                      cursor: "crosshair",
                    }
                  : {
                      display: "block",
                      width: "100%",
                      height: "100%",
                      cursor: "crosshair",
                    }
              }
            />
            {[
              ...points,
              ...(draftPoint
                ? [{ note: null, x: Number(draftPoint[1]), y: Number(draftPoint[2]) }]
                : []),
            ].map((p, i) => (
              <Box
                key={p.note?.id ?? `draft-${String(i)}`}
                title={p.note?.comment ?? "New note"}
                sx={{
                  position: "absolute",
                  left: `${String(p.x)}%`,
                  top: `${String(p.y)}%`,
                  transform: "translate(-50%, -50%)",
                  width: uiSize(18),
                  height: uiSize(18),
                  borderRadius: "50%",
                  display: "grid",
                  placeItems: "center",
                  bgcolor: tokens.accent.main,
                  color: tokens.accent.contrastText,
                  border: `2px solid ${tokens.surface.panel}`,
                  fontFamily: UI_FONT_FAMILY.ui,
                  fontSize: UI_TYPE.xs,
                  fontWeight: 700,
                  lineHeight: 1,
                  pointerEvents: "auto",
                }}
              >
                {p.note ? String(i + 1) : "+"}
              </Box>
            ))}
          </Box>
        ) : null}
      </ViewerFrame>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// JSON — tree with fold (`za`), path breadcrumb, `y` copies the JSON path.

interface JsonRow {
  readonly path: string;
  readonly crumbs: readonly string[];
  readonly label: string | null;
  readonly depth: number;
  readonly value: unknown;
  readonly container: "object" | "array" | null;
  readonly size: number;
}

function childPath(path: string, key: string | number): string {
  return typeof key === "number"
    ? `${path}[${String(key)}]`
    : /^[A-Za-z_$][\w$]*$/.test(key)
      ? `${path}.${key}`
      : `${path}[${JSON.stringify(key)}]`;
}

function flattenJson(value: unknown, collapsed: ReadonlySet<string>): JsonRow[] {
  const rows: JsonRow[] = [];
  const walk = (
    v: unknown,
    path: string,
    crumbs: readonly string[],
    label: string | null,
    depth: number,
  ) => {
    const container = Array.isArray(v)
      ? "array"
      : v !== null && typeof v === "object"
        ? "object"
        : null;
    const entries: [string | number, unknown][] =
      container === "array"
        ? (v as unknown[]).map((x, i) => [i, x])
        : container === "object"
          ? Object.entries(v as Record<string, unknown>)
          : [];
    rows.push({ path, crumbs, label, depth, value: v, container, size: entries.length });
    if (container && !collapsed.has(path))
      for (const [k, child] of entries)
        walk(
          child,
          childPath(path, k),
          [...crumbs, typeof k === "number" ? `[${String(k)}]` : k],
          typeof k === "number" ? `[${String(k)}]` : k,
          depth + 1,
        );
  };
  walk(value, "$", ["$"], null, 0);
  return rows;
}

export function JsonViewer({
  file,
  notes,
  focused,
  onAddNote,
  onNotify,
}: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const data = useMemo(() => {
    const text = file.text ?? "null";
    // `.jsonl`: one JSON value per line, shown as an array of records.
    const parseLines = (): unknown =>
      text
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => {
          try {
            return JSON.parse(line) as unknown;
          } catch {
            return line;
          }
        });
    if (file.path.endsWith(".jsonl")) return parseLines();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return parseLines();
    }
  }, [file.text, file.path]);
  // Start with the top level open and every deeper container folded (no
  // fixture-specific keys).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        flattenJson(data, new Set())
          // Deeper containers fold, except the ones leading to a note.
          .filter(
            (r) =>
              r.container &&
              r.depth >= 2 &&
              !notes.some((n) => n.section === r.path || n.section.startsWith(`${r.path}.`) || n.section.startsWith(`${r.path}[`)),
          )
          .map((r) => r.path),
      ),
  );
  const rows = useMemo(() => flattenJson(data, collapsed), [data, collapsed]);
  const [cursor, setCursor] = useState(0);
  // Folding (`za`, `zM`, `h`) can shorten the list under the cursor: clamp it.
  useEffect(() => {
    if (cursor > rows.length - 1) setCursor(Math.max(0, rows.length - 1));
  }, [cursor, rows.length]);
  const pending = usePendingKey<"g" | "z">();
  const composer = useComposer(rootRef, onAddNote);
  const row = rows[Math.min(cursor, rows.length - 1)];
  useScrollCursor(bodyRef, cursor);

  const toggle = (path: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      const isOpen = !prev.has(path);
      if (open ?? !isOpen) next.delete(path);
      else next.add(path);
      return next;
    });

  const preview = (r: JsonRow): string =>
    r.container === "array"
      ? `[${String(r.size)}]`
      : r.container === "object"
        ? `{${String(r.size)}}`
        : JSON.stringify(r.value);

  const valueColor = (v: unknown): string =>
    typeof v === "string"
      ? tokens.syntax.string
      : typeof v === "number"
        ? tokens.syntax.number
        : v === null || typeof v === "boolean"
          ? tokens.syntax.constant
          : tokens.text.muted;

  return (
    <Box ref={rootRef} sx={{ height: "100%" }}>
      <ViewerFrame
        viewerId="json"
        bodyRef={bodyRef}
        label={
          <Box
            aria-label="JSON path"
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(2),
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            {(row?.crumbs ?? ["$"]).map((c, i, all) => (
              <React.Fragment key={`${c}-${String(i)}`}>
                {i > 0 ? (
                  <ChevronRightRounded
                    sx={{ fontSize: uiSize(12), color: tokens.text.muted, flexShrink: 0 }}
                  />
                ) : null}
                <Text
                  role="mono"
                  tone={i === all.length - 1 ? "primary" : "muted"}
                  sx={{
                    fontSize: UI_TYPE.sm,
                    whiteSpace: "nowrap",
                    flexShrink: i === all.length - 1 ? 0 : 1,
                    minWidth: 0,
                  }}
                  truncate
                >
                  {c}
                </Text>
              </React.Fragment>
            ))}
          </Box>
        }
        // `y` is the toolbar chip's own key; the legend never repeats a cap (C-07).
        legend={[
          ["za", "fold"],
          ["c", "note"],
        ]}
        actions={
          <ChromeAction
            label="Copy the JSON path"
            icon={<ContentCopyOutlined fontSize="inherit" />}
            shortcut="y"
            inScope={focused}
            onClick={() => {
              if (row) copy(row.path);
              onNotify(`Copied ${row?.path ?? "$"}`);
            }}
          />
        }
        footer={composer.node}
        onKeyDown={(e) => {
          if (!plainKey(e) || !row) return;
          const k = e.key;
          // `gg` / `za` `zR` `zM` within timeoutlen; any other continuation
          // is consumed, never replayed (K-09).
          const p = pending.take();
          let handled = true;
          if (p === "z") {
            if (k === "a") toggle(row.path);
            else if (k === "R") setCollapsed(new Set());
            else if (k === "M")
              // Every container below the root, hidden ones included (L-16):
              // re-opening a parent must not reveal open grandchildren.
              setCollapsed(
                new Set(
                  flattenJson(data, new Set())
                    .filter((r) => r.container && r.depth > 0)
                    .map((r) => r.path),
                ),
              );
          } else if (p === "g") {
            if (k === "g") setCursor(0);
          } else if (k === "g" || k === "z") pending.arm(k);
          else if (k === "j" || k === "ArrowDown")
            setCursor((c) => Math.min(rows.length - 1, c + 1));
          else if (k === "k" || k === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
          else if (k === "G") setCursor(rows.length - 1);
          else if (k === "l" || k === "ArrowRight") {
            if (row.container) toggle(row.path, true);
          } else if (k === "h" || k === "ArrowLeft") {
            if (row.container && !collapsed.has(row.path) && row.depth > 0) toggle(row.path, false);
            else {
              const parent = rows
                .slice(0, cursor)
                .reverse()
                .find((r) => r.depth === row.depth - 1);
              if (parent) setCursor(rows.indexOf(parent));
            }
          } else if (k === "y") {
            copy(row.path);
            onNotify(`Copied ${row.path}`);
          } else if (k === "c") composer.open({ section: row.path, quote: preview(row) });
          else handled = false;
          if (handled) e.preventDefault();
        }}
        bodySx={{ py: uiSize(6) }}
      >
        {rows.map((r, i) => {
          const isCursor = i === cursor;
          const rowNotes = notes.filter((n) => n.section === r.path);
          return (
            <Box
              key={r.path}
              data-row={i}
              onClick={() => {
                setCursor(i);
                if (r.container) toggle(r.path);
              }}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(4),
                minWidth: "max-content",
                pl: `calc(${uiSize(10)} + ${String(r.depth)} * ${uiSize(14)})`,
                pr: uiSize(12),
                minHeight: uiSize(22),
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.sm,
                cursor: "default",
                bgcolor: isCursor
                  ? tokens.surface.selected
                  : rowNotes.length
                    ? tokens.accent.focusFill
                    : "transparent",
                "&:hover": { bgcolor: isCursor ? tokens.surface.selected : tokens.surface.hover },
              }}
            >
              <Box
                sx={{
                  width: uiSize(14),
                  display: "inline-flex",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {r.container ? (
                  <ChevronRightRounded
                    sx={{
                      fontSize: uiSize(14),
                      color: tokens.text.muted,
                      transform: collapsed.has(r.path) ? "none" : "rotate(90deg)",
                      transition: "transform 120ms",
                    }}
                  />
                ) : null}
              </Box>
              {r.label !== null ? (
                <Box component="span" sx={{ color: tokens.syntax.property }}>
                  {r.label}
                  <Box component="span" sx={{ color: tokens.syntax.punctuation }}>
                    :
                  </Box>
                </Box>
              ) : (
                <Box component="span" sx={{ color: tokens.text.muted }}>
                  $
                </Box>
              )}
              <Box component="span" sx={{ color: valueColor(r.value), whiteSpace: "pre" }}>
                {r.container ? preview(r) : JSON.stringify(r.value)}
              </Box>
              <NoteMark notes={rowNotes} />
            </Box>
          );
        })}
      </ViewerFrame>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Log / text — line numbers, `/` search, Follow / Pause (`F`).

export function LogViewer({
  file,
  notes,
  focused,
  onAddNote,
  onNotify,
  liveLines = [],
}: ArtifactViewerProps & { liveLines?: readonly string[] | undefined }): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const lines = useMemo(
    () => [...(file.text ?? "").replace(/\n$/, "").split("\n"), ...liveLines],
    [file.text, liveLines],
  );
  const [cursor, setCursor] = useState(lines.length - 1);
  const [following, setFollowing] = useState(true);
  const [seen, setSeen] = useState(lines.length);
  const [searching, setSearching] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [query, setQuery] = useState("");
  const pendingG = usePendingG();
  const composer = useComposer(rootRef, onAddNote);
  useScrollCursor(bodyRef, cursor);

  useEffect(() => {
    if (following) {
      setCursor(lines.length - 1);
      setSeen(lines.length);
    }
  }, [following, lines.length]);

  // Scrolling up with the wheel or trackpad pauses Follow, like the reader:
  // a live write never yanks the view back while you read older lines.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) setFollowing(false);
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const matches = useMemo(() => {
    if (!query) return [];
    const q = query.toLowerCase();
    return lines.flatMap((l, i) => (l.toLowerCase().includes(q) ? [i] : []));
  }, [lines, query]);

  const jump = (dir: 1 | -1, from = cursor) => {
    if (!matches.length) return;
    const next =
      dir === 1
        ? (matches.find((m) => m > from) ?? matches[0])
        : ([...matches].reverse().find((m) => m < from) ?? matches[matches.length - 1]);
    if (next !== undefined) {
      setFollowing(false);
      setCursor(next);
    }
  };

  const move = (to: number) => {
    const clamped = Math.max(0, Math.min(lines.length - 1, to));
    setCursor(clamped);
    if (clamped < lines.length - 1) setFollowing(false);
  };

  const level = (line: string): "error" | "warning" | null =>
    /\bERROR\b/.test(line) ? "error" : /\bWARN\b/.test(line) ? "warning" : null;

  const highlight = (line: string): React.ReactNode => {
    const lv = level(line);
    const parts: React.ReactNode[] = [];
    const re = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : null;
    const pushText = (text: string, key: string) => {
      if (!lv) {
        parts.push(text);
        return;
      }
      const word = lv === "error" ? "ERROR" : "WARN";
      const idx = text.indexOf(word);
      if (idx < 0) parts.push(text);
      else
        parts.push(
          <React.Fragment key={key}>
            {text.slice(0, idx)}
            <Box component="span" sx={{ color: tokens.tones[lv].fg, fontWeight: 650 }}>
              {word}
            </Box>
            {text.slice(idx + word.length)}
          </React.Fragment>,
        );
    };
    if (!re) {
      pushText(line, "t");
      return parts;
    }
    let last = 0;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(line)) !== null) {
      pushText(line.slice(last, m.index), `t${String(n)}`);
      parts.push(
        <Box
          key={`m${String(n)}`}
          component="mark"
          sx={{ bgcolor: tokens.highlight.match, color: "inherit", borderRadius: "2px" }}
        >
          {m[0]}
        </Box>,
      );
      last = m.index + m[0].length;
      n += 1;
      if (m[0].length === 0) break;
    }
    pushText(line.slice(last), "tail");
    return parts;
  };

  const newCount = Math.max(0, lines.length - seen);

  return (
    <Box ref={rootRef} sx={{ height: "100%" }}>
      <ViewerFrame
        viewerId="log"
        bodyRef={bodyRef}
        label={
          searching ? (
            <KeyClaim keys={["Esc", "↵"]} active={searchFocused}>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(4),
                  px: uiSize(6),
                  height: uiSize(24),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  border: `1px solid ${searchFocused ? tokens.border.focus : tokens.border.subtle}`,
                  bgcolor: tokens.surface.panel,
                  minWidth: 0,
                  flex: 1,
                  maxWidth: uiSize(320),
                }}
              >
                <SearchOutlined sx={{ fontSize: uiSize(13), color: tokens.text.muted }} />
                <InputBase
                  inputRef={searchRef}
                  value={query}
                  placeholder="Search the log"
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  onKeyDown={(e) => {
                    // IME composition owns Esc / ↵ (K-07, L-16).
                    if (imeOwnsKey(e.nativeEvent)) return;
                    if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      setSearching(false);
                      setQuery("");
                      rootRef.current
                        ?.querySelector<HTMLElement>("[data-artifact-viewer]")
                        ?.focus();
                    } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      jump(e.shiftKey ? -1 : 1);
                      rootRef.current
                        ?.querySelector<HTMLElement>("[data-artifact-viewer]")
                        ?.focus();
                    }
                  }}
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    fontFamily: UI_FONT_FAMILY.mono,
                    fontSize: UI_TYPE.sm,
                    color: tokens.text.primary,
                  }}
                />
                <Text role="micro" tone="muted" tabular sx={{ flexShrink: 0 }}>
                  {query ? `${String(matches.length)}` : ""}
                </Text>
                <Keycap keys="Esc" size="xs" />
              </Box>
            </KeyClaim>
          ) : (
            <Text role="caption" tone="secondary" truncate>
              {`${String(lines.length)} lines${query ? ` · “${query}” ${String(matches.length)}` : ""}`}
            </Text>
          )
        }
        legend={[
          ["/", "search"],
          ["n/N", "match"],
          ["c", "note"],
        ]}
        actions={
          following ? (
            <ChromeAction
              label="Stay here — stop following the tail"
              icon={<PushPinOutlined fontSize="inherit" />}
              shortcut="F"
              inScope={focused}
              onClick={() => setFollowing(false)}
            />
          ) : (
            <ChromeAction
              label="Jump to the latest line and follow"
              icon={<ArrowDownwardOutlined fontSize="inherit" />}
              shortcut="F"
              active
              inScope={focused}
              onClick={() => setFollowing(true)}
            />
          )
        }
        footer={composer.node}
        onKeyDown={(e) => {
          if (!plainKey(e)) return;
          const k = e.key;
          // `gg` within timeoutlen; any other continuation is consumed (K-09).
          const wasG = pendingG.take();
          if (wasG && k !== "g") {
            e.preventDefault();
            return;
          }
          let handled = true;
          if (k === "j" || k === "ArrowDown") move(cursor + 1);
          else if (k === "k" || k === "ArrowUp") move(cursor - 1);
          else if (k === "g") {
            if (wasG) move(0);
            else pendingG.arm();
          } else if (k === "G") {
            setFollowing(true);
          } else if (k === "F") setFollowing((v) => !v);
          else if (k === "/") {
            setSearching(true);
            requestAnimationFrame(() => searchRef.current?.focus());
          } else if (k === "n") jump(1);
          else if (k === "N") jump(-1);
          else if (k === "y") {
            copy(lines[cursor] ?? "");
            onNotify(`Copied line ${String(cursor + 1)}`);
          } else if (k === "c")
            composer.open({
              section: `L${String(cursor + 1)}`,
              // Quote the message, not the timestamp: strip a leading ISO-8601
              // stamp of any length instead of a fixed column (L-16).
              quote: (lines[cursor] ?? "")
                .replace(/^\s*\[?\d{4}-\d{2}-\d{2}[T ][\d:.,]+(?:Z|[+-]\d{2}:?\d{2})?\]?\s*/, "")
                .trim()
                .slice(0, 96),
            });
          else handled = false;
          if (handled) e.preventDefault();
        }}
        bodySx={{ py: uiSize(6), display: "flex", flexDirection: "column" }}
      >
        {lines.map((line, i) => {
          const lineNotes = notes.filter((n) => n.section === `L${String(i + 1)}`);
          const lv = level(line);
          return (
            <LineRow
              key={i}
              index={i}
              gutter={
                <>
                  <span>{i + 1}</span>
                </>
              }
              cursor={i === cursor}
              gutterChars={String(lines.length).length}
              noted={lineNotes.length > 0}
              bg={lv ? tokens.tones[lv].bg : undefined}
              onClick={() => move(i)}
            >
              {highlight(line)}
              {lineNotes.length ? (
                <Box
                  component="span"
                  sx={{ ml: uiSize(8), display: "inline-flex", verticalAlign: "middle" }}
                >
                  <NoteMark notes={lineNotes} />
                </Box>
              ) : null}
            </LineRow>
          );
        })}
        <Box
          data-ui-follow-state={following ? "following" : "paused"}
          sx={{
            position: "sticky",
            bottom: uiSize(8),
            alignSelf: "center",
            mt: uiSize(8),
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(5),
            px: uiSize(10),
            height: uiSize(24),
            borderRadius: `${String(UI_RADIUS.panel)}px`,
            bgcolor: tokens.surface.elevated,
            border: `1px solid ${tokens.border.subtle}`,
            boxShadow: tokens.shadow.control,
            color: tokens.text.muted,
            fontSize: UI_TYPE.sm,
            whiteSpace: "nowrap",
          }}
        >
          {following ? (
            <>
              <VerticalAlignBottomRounded sx={{ fontSize: uiSize(12) }} />
              Following
            </>
          ) : (
            <>
              <PushPinOutlined sx={{ fontSize: uiSize(12) }} />
              {newCount ? `Held · ${String(newCount)} new` : "Held"}
            </>
          )}
        </Box>
      </ViewerFrame>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Patch — the Code Review diff model (production decoder + split model).

interface DiffRow {
  readonly kind: SplitRowKind;
  readonly text: string;
  readonly oldLine: string;
  readonly newLine: string;
  readonly left?: { kind: SplitRowKind; text: string; label: string } | undefined;
  readonly hunk: number;
}

export function PatchViewer({
  file,
  notes,
  focused,
  command,
  onAddNote,
}: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const patch = useMemo(() => decodePatch(file.text ?? ""), [file.text]);
  const [split, setSplit] = useState(false);
  const [cursor, setCursor] = useState(0);
  const pendingG = usePendingG();
  const composer = useComposer(rootRef, onAddNote);

  const rows = useMemo<DiffRow[]>(() => {
    if (!split) {
      const out: DiffRow[] = [];
      patch.hunks.forEach((h, hunk) => {
        out.push({ kind: "hunk", text: h.header, oldLine: "", newLine: "", hunk });
        for (const l of h.lines)
          out.push({
            kind: l.kind,
            text: l.text,
            oldLine: l.oldLine ? String(l.oldLine) : "",
            newLine: l.newLine ? String(l.newLine) : "",
            hunk,
          });
      });
      return out;
    }
    const s = splitDiff(patch);
    const left = s.left.text.split("\n");
    const right = s.right.text.split("\n");
    let hunk = -1;
    return s.right.kinds.map((kind, i) => {
      if (kind === "hunk") hunk += 1;
      return {
        kind,
        text: right[i] ?? "",
        oldLine: s.left.labels[i] ?? "",
        newLine: s.right.labels[i] ?? "",
        left: {
          kind: s.left.kinds[i] ?? "filler",
          text: left[i] ?? "",
          label: s.left.labels[i] ?? "",
        },
        hunk: Math.max(0, hunk),
      };
    });
  }, [patch, split]);
  const safeCursor = Math.max(0, Math.min(cursor, rows.length - 1));
  useScrollCursor(bodyRef, safeCursor);
  // Split columns are as wide as their longest line (in ch), so long lines
  // scroll sideways with the body instead of being cut off.
  const splitCh = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          left: Math.max(acc.left, (r.left?.text.length ?? 0) + 2),
          right: Math.max(acc.right, r.text.length + 2),
        }),
        { left: 0, right: 0 },
      ),
    [rows],
  );
  const hunkStarts = rows.flatMap((r, i) => (r.kind === "hunk" ? [i] : []));
  const stepHunk = (dir: -1 | 1) => {
    const next =
      dir === 1
        ? hunkStarts.find((h) => h > safeCursor)
        : [...hunkStarts].reverse().find((h) => h < safeCursor);
    if (next !== undefined) setCursor(next);
  };
  useCommand(command, (c) => {
    if (c.key === "c") stepHunk(c.dir);
  });
  let adds = 0;
  let dels = 0;
  for (const h of patch.hunks)
    for (const l of h.lines) {
      if (l.kind === "add") adds += 1;
      else if (l.kind === "delete") dels += 1;
    }
  const target =
    patch.headers.find((h) => h.startsWith("+++ "))?.replace(/^\+\+\+ b\//, "") ?? file.path;

  const cellBg = (kind: SplitRowKind): string | undefined =>
    kind === "add"
      ? tokens.diff.added.bg
      : kind === "delete"
        ? tokens.diff.removed.bg
        : kind === "hunk"
          ? tokens.diff.modified.bg
          : undefined;
  const sign = (kind: SplitRowKind) => (kind === "add" ? "+" : kind === "delete" ? "−" : " ");
  const signColor = (kind: SplitRowKind) =>
    kind === "add"
      ? tokens.diff.added.gutter
      : kind === "delete"
        ? tokens.diff.removed.gutter
        : tokens.text.muted;

  const cell = (kind: SplitRowKind, text: string) => (
    <Box
      component="span"
      sx={{
        display: "inline-block",
        color:
          kind === "hunk"
            ? tokens.text.muted
            : kind === "filler"
              ? "transparent"
              : tokens.text.primary,
      }}
    >
      {kind === "hunk" ? (
        text
      ) : (
        <>
          <Box component="span" sx={{ color: signColor(kind), pr: uiSize(6) }}>
            {sign(kind)}
          </Box>
          {text}
        </>
      )}
    </Box>
  );

  return (
    <Box ref={rootRef} sx={{ height: "100%" }}>
      <ViewerFrame
        viewerId="patch"
        bodyRef={bodyRef}
        label={
          <>
            <Text role="mono" tone="secondary" truncate sx={{ fontSize: UI_TYPE.sm }}>
              {target}
            </Text>
            <Text
              role="micro"
              tone="success"
              tabular
              sx={{ flexShrink: 0 }}
            >{`+${String(adds)}`}</Text>
            <Text
              role="micro"
              tone="error"
              tabular
              sx={{ flexShrink: 0 }}
            >{`−${String(dels)}`}</Text>
          </>
        }
        legend={[
          ["[c ]c", "hunk"],
          ["c", "note"],
        ]}
        actions={
          <ChromeAction
            label={split ? "Unified diff" : "Split diff"}
            icon={
              split ? (
                <ViewAgendaOutlined fontSize="inherit" />
              ) : (
                <VerticalSplitOutlined fontSize="inherit" />
              )
            }
            shortcut="s"
            active={split}
            inScope={focused}
            onClick={() => setSplit((v) => !v)}
          />
        }
        footer={composer.node}
        onKeyDown={(e) => {
          if (!plainKey(e)) return;
          const k = e.key;
          // `gg` within timeoutlen; any other continuation is consumed (K-09).
          const wasG = pendingG.take();
          if (wasG && k !== "g") {
            e.preventDefault();
            return;
          }
          let handled = true;
          if (k === "j" || k === "ArrowDown") setCursor(Math.min(rows.length - 1, safeCursor + 1));
          else if (k === "k" || k === "ArrowUp") setCursor(Math.max(0, safeCursor - 1));
          else if (k === "g") {
            if (wasG) setCursor(0);
            else pendingG.arm();
          } else if (k === "G") setCursor(rows.length - 1);
          else if (k === "s") setSplit((v) => !v);
          else if (k === "c") {
            const h = patch.hunks[rows[safeCursor]?.hunk ?? 0];
            composer.open({
              section: `hunk ${String((rows[safeCursor]?.hunk ?? 0) + 1)}`,
              quote: h?.header ?? "",
            });
          } else handled = false;
          if (handled) e.preventDefault();
        }}
        bodySx={{ py: uiSize(6) }}
      >
        {rows.map((r, i) => {
          const hunkNotes =
            r.kind === "hunk"
              ? notes.filter((n) => n.section === `hunk ${String(r.hunk + 1)}`)
              : [];
          const noted = notes.some((n) => n.section === `hunk ${String(r.hunk + 1)}`);
          if (split && r.left) {
            return (
              <Box
                key={i}
                data-row={i}
                onClick={() => setCursor(i)}
                sx={{
                  display: "grid",
                  width: "max-content",
                  minWidth: "100%",
                  gridTemplateColumns: `minmax(calc(${String(splitCh.left)}ch + ${uiSize(56)}), 1fr) minmax(calc(${String(splitCh.right)}ch + ${uiSize(56)}), 1fr)`,
                  fontFamily: UI_FONT_FAMILY.mono,
                  fontSize: UI_TYPE.sm,
                  lineHeight: 1.7,
                  outline: "none",
                  bgcolor: i === safeCursor ? tokens.surface.selected : undefined,
                }}
              >
                {[
                  { kind: r.left.kind, text: r.left.text, label: r.left.label },
                  { kind: r.kind, text: r.text, label: r.newLine },
                ].map((side, s) => (
                  <Box
                    key={s}
                    sx={{
                      display: "flex",
                      minWidth: 0,
                      bgcolor: i === safeCursor ? undefined : cellBg(side.kind),
                      borderLeft: s === 1 ? `1px solid ${tokens.border.subtle}` : undefined,
                    }}
                  >
                    <Box
                      sx={{
                        width: uiSize(34),
                        flexShrink: 0,
                        textAlign: "right",
                        pr: uiSize(6),
                        color: tokens.editor.lineNumber,
                        bgcolor: tokens.editor.gutter,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {side.label}
                    </Box>
                    <Box sx={{ pl: uiSize(6), pr: uiSize(10), whiteSpace: "pre" }}>
                      {cell(side.kind, side.text)}
                      {/* Hunk notes show in Split too (on the new side's hunk row). */}
                      {s === 1 && hunkNotes.length ? (
                        <Box
                          component="span"
                          sx={{ ml: uiSize(8), display: "inline-flex", verticalAlign: "middle" }}
                        >
                          <NoteMark notes={hunkNotes} />
                        </Box>
                      ) : null}
                    </Box>
                  </Box>
                ))}
              </Box>
            );
          }
          return (
            <LineRow
              key={i}
              index={i}
              gutter={
                <>
                  <Box component="span" sx={{ minWidth: uiSize(24), textAlign: "right" }}>
                    {r.oldLine}
                  </Box>
                  <Box component="span" sx={{ minWidth: uiSize(24), textAlign: "right" }}>
                    {r.newLine}
                  </Box>
                </>
              }
              cursor={i === safeCursor}
              noted={r.kind === "hunk" && noted}
              bg={cellBg(r.kind)}
              onClick={() => setCursor(i)}
            >
              {cell(r.kind, r.text)}
              {hunkNotes.length ? (
                <Box
                  component="span"
                  sx={{ ml: uiSize(8), display: "inline-flex", verticalAlign: "middle" }}
                >
                  <NoteMark notes={hunkNotes} />
                </Box>
              ) : null}
            </LineRow>
          );
        })}
      </ViewerFrame>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Other text — mono with line numbers.

export function CodeViewer({ file, notes, focused, onAddNote }: ArtifactViewerProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const lines = useMemo(() => (file.text ?? "").replace(/\n$/, "").split("\n"), [file.text]);
  const [cursor, setCursor] = useState(0);
  const pendingG = usePendingG();
  const composer = useComposer(rootRef, onAddNote);
  useScrollCursor(bodyRef, cursor);
  const ts = /\.(m?[jt]sx?|json)$/.test(file.path);
  const move = (to: number) => setCursor(Math.max(0, Math.min(lines.length - 1, to)));
  const page = () =>
    Math.max(4, Math.floor((bodyRef.current?.clientHeight ?? 400) / 2 / (bodyRef.current?.querySelector<HTMLElement>("[data-row]")?.offsetHeight || 18)));
  return (
    <Box ref={rootRef} sx={{ height: "100%" }}>
      <ViewerFrame
        viewerId="code"
        bodyRef={bodyRef}
        label={
          <Text role="caption" tone="secondary">
            {`${String(lines.length)} lines · L${String(cursor + 1)}`}
          </Text>
        }
        legend={[
          ["j/k", "line"],
          ["c", "note"],
        ]}
        footer={composer.node}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || isTextTarget(e.target)) return;
          if (e.ctrlKey && (e.key === "d" || e.key === "u")) {
            e.preventDefault();
            move(cursor + (e.key === "d" ? page() : -page()));
            return;
          }
          if (!plainKey(e)) return;
          const k = e.key;
          // `gg` within timeoutlen; any other continuation is consumed (K-09).
          const wasG = pendingG.take();
          if (wasG && k !== "g") {
            e.preventDefault();
            return;
          }
          let handled = true;
          if (k === "j" || k === "ArrowDown") move(cursor + 1);
          else if (k === "k" || k === "ArrowUp") move(cursor - 1);
          else if (k === "g") {
            if (wasG) move(0);
            else pendingG.arm();
          } else if (k === "G") move(lines.length - 1);
          else if (k === "c")
            composer.open({ section: `L${String(cursor + 1)}`, quote: (lines[cursor] ?? "").trim().slice(0, 96) });
          else handled = false;
          if (handled) e.preventDefault();
        }}
        bodySx={{ py: uiSize(6) }}
      >
        {lines.map((l, i) => {
          const lineNotes = notes.filter((n) => n.section === `L${String(i + 1)}`);
          return (
            <LineRow
              key={i}
              index={i}
              gutter={i + 1}
              gutterChars={String(lines.length).length}
              cursor={focused && i === cursor}
              noted={lineNotes.length > 0}
              onClick={() => setCursor(i)}
            >
              {ts ? <SyntaxTs text={l} /> : l}
              {lineNotes.length ? (
                <Box component="span" sx={{ ml: uiSize(8), display: "inline-flex", verticalAlign: "middle" }}>
                  <NoteMark notes={lineNotes} />
                </Box>
              ) : null}
            </LineRow>
          );
        })}
      </ViewerFrame>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Binary and missing files — a card, no preview.

function fmtBytes(bytes: number): string {
  return bytes < 1024 ? `${String(bytes)} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function BinaryViewer({ file, focused, onNotify }: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const name = file.path.split("/").pop() ?? file.path;
  const openWith = () => onNotify(`Open ${name} with… (Wireshark on MacBook Air, or download)`);
  return (
    <ViewerFrame
      viewerId="binary"
      label={
        <Text role="caption" tone="secondary">
          No preview
        </Text>
      }
      legend={[]}
      onKeyDown={(e) => {
        if (!plainKey(e)) return;
        if (e.key === "o") {
          e.preventDefault();
          openWith();
        }
      }}
      bodySx={{ display: "grid", placeItems: "center", p: uiSize(16) }}
    >
      <Box
        sx={{
          width: "100%",
          maxWidth: uiSize(360),
          p: uiSize(16),
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${tokens.border.subtle}`,
          display: "flex",
          flexDirection: "column",
          gap: uiSize(10),
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), minWidth: 0 }}>
          <InsertDriveFileOutlined sx={{ fontSize: uiSize(20), color: tokens.text.muted }} />
          <Text role="mono" truncate weight={600}>
            {name}
          </Text>
        </Box>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "max-content minmax(0, 1fr)",
            columnGap: uiSize(12),
            rowGap: uiSize(4),
          }}
        >
          <Text role="caption" tone="muted">
            size
          </Text>
          <Text role="mono" tone="secondary">
            {fmtBytes(file.bytes)}
          </Text>
          <Text role="caption" tone="muted">
            type
          </Text>
          <Text role="mono" tone="secondary" truncate>
            {file.mime}
          </Text>
        </Box>
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <ChromeAction
            label="Open with another application"
            // It opens a chooser: the shared `opens` chevron, not a literal "›" (D-06).
            opens
            icon={<OpenInNewOutlined fontSize="inherit" />}
            shortcut="o"
            inScope={focused}
            onClick={openWith}
          />
        </Box>
      </Box>
    </ViewerFrame>
  );
}

export function MissingViewer({
  file,
  notes,
  focused,
  onResolveNote,
  onRemoveNote,
}: ArtifactViewerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const count = notes.length;
  // Orphaned notes are keyboard-reachable too (K-11): j/k pick, r resolves, x removes.
  const [cursor, setCursor] = useState(0);
  const safe = Math.min(cursor, Math.max(0, count - 1));
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useScrollCursor(bodyRef, safe);
  const current = notes[safe];
  return (
    <ViewerFrame
      viewerId="missing"
      label={
        <Text role="caption" tone="warning">
          Removed from the directory
        </Text>
      }
      legend={count > 1 ? [["j/k", "note"]] : []}
      bodyRef={bodyRef}
      onKeyDown={(e) => {
        if (!plainKey(e) || !current) return;
        const k = e.key;
        let handled = true;
        if (k === "j" || k === "ArrowDown") setCursor(Math.min(count - 1, safe + 1));
        else if (k === "k" || k === "ArrowUp") setCursor(Math.max(0, safe - 1));
        else if (k === "r" && current.status === "draft" && onResolveNote) onResolveNote(current.id);
        else if (k === "x" && onRemoveNote) onRemoveNote(current.id);
        else handled = false;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      bodySx={{ p: uiSize(16) }}
    >
      <Text role="body" tone="secondary">
        {count === 0
          ? `${file.path} no longer exists. It had no notes.`
          : `${file.path} no longer exists. Its ${count === 1 ? "note stays" : `${String(count)} notes stay`} readable, ${count === 1 ? "is" : "are"} marked orphaned and ${count === 1 ? "is" : "are"} never sent with the review.`}
      </Text>
      {notes.map((n, i) => (
        <Box
          key={n.id}
          data-row={i}
          sx={{
            mt: uiSize(8),
            p: uiSize(8),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: i === safe && focused ? tokens.surface.selected : tokens.surface.panel,
            display: "flex",
            alignItems: "flex-start",
            gap: uiSize(8),
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Text role="micro" tone="muted">{`${n.section} · orphaned${n.status === "resolved" ? " · resolved" : ""}`}</Text>
            <Text role="caption" sx={{ display: "block" }}>
              {n.comment}
            </Text>
          </Box>
          {/* The cursor note shows its keys (live while the viewer owns focus). */}
          <KeyScope focused={focused && i === safe}>
            {n.status === "draft" && onResolveNote ? (
              <Action
                variant="ghost"
                shortcut={i === safe ? "r" : undefined}
                onClick={() => onResolveNote(n.id)}
              >
                Resolve
              </Action>
            ) : null}
            {onRemoveNote ? (
              <Action
                variant="ghost"
                shortcut={i === safe ? "x" : undefined}
                onClick={() => onRemoveNote(n.id)}
              >
                Remove
              </Action>
            ) : null}
          </KeyScope>
        </Box>
      ))}
    </ViewerFrame>
  );
}
