// Artifact browser (docs/design/artifact-browser.md, requirement L75): an
// artifact is a directory, so the Plan tab opens the directory — a Files
// region and a Viewer region chosen by file type — with review notes
// collected across every file into one notes bar.
//
// Keys (§4, region-scoped per L70/L74):
//   pane    Tab/⇧Tab regions · ␣F file switcher (fuzzy, frecency) · [f ]f
//           previous/next file · - reveal in Files · Y copy notes · ⌘↵ send
//   files   j k · gg G · l ↵ open (folder: expand) · h collapse/parent ·
//           / filter (the field owns Esc) · y copy path · o open in editor
//   viewer  its own keymap (DesktopArtifactViewers.tsx, DesktopDocReview)

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase, InputBase } from "@mui/material";
import {
  ArticleOutlined,
  ContentCopyOutlined,
  DataObjectOutlined,
  DifferenceOutlined,
  EditNoteOutlined,
  FiberManualRecord,
  FilterListOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  ImageOutlined,
  InsertDriveFileOutlined,
  MoreHorizOutlined,
  OpenInNewOutlined,
  SendRounded,
  SubjectOutlined,
  TerminalOutlined,
  TuneOutlined,
} from "@mui/icons-material";
import {
  CheckCircleOutlineRounded,
} from "@mui/icons-material";
import {
  ChromeAction,
  ChromeGroup,
  CloseAction,
  CommandMenu,
  DropdownCaret,
  FocusFrame,
  KeyClaim,
  KeyScope,
  Keycap,
  MicroBadge,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type CommandMenuItem,
  type DocAnnotation,
} from "@cowboy/web/ui";
import {
  createPickerSearch,
  loadFrecency,
  rememberUse,
} from "@cowboy/web/ui/workbench/fuzzyPickerSearch";
import { DesktopDocReview } from "./DesktopDocReview";
import { DisclosureChevron } from "./RedesignedTranscriptParts";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import { desktopClaims, imeOwnsKey, isEditableTarget, isKeyOwnedElsewhere, physicalKey, dispatchLeaderDisarm } from "./desktopKeyOwnership";
import {
  BinaryViewer,
  CodeViewer,
  ImageViewer,
  isLeaderKey,
  isTextTarget,
  LEADER_GROUP_KEYS,
  JsonViewer,
  LogViewer,
  markLeaderKey,
  MetadataViewer,
  MissingViewer,
  PatchViewer,
  type ArtifactViewerProps,
  type ViewerCommand,
} from "./DesktopArtifactViewers";
import {
  CARDEA_ARTIFACT,
  DECISION_DOC,
  INITIAL_EVIDENCE_NOTES,
  type ArtifactDirectory,
  type ArtifactFile,
  type ArtifactFileKind,
  type ArtifactNote,
} from "./artifactBrowserFixtures";

const DESIGN_ROOT_PX = 10.4;
/** Below this pane width (design px) the Files column folds into the header switcher. */
const FOLD_BELOW_PX = 720;
/** Files column: 24 % of the pane, never under 220 nor over 360 design px (space first). */
const FILES_COLUMN_MIN_PX = 220;
const FILES_COLUMN_MAX_PX = 360;
const LARGE_DIRECTORY = 200;
/** Vim `timeoutlen` for a lone `[` / `]` (the image filmstrip). */
const BRACKET_TIMEOUT_MS = 450;

// ---------------------------------------------------------------------------
// Review text.

/** Notes from every file become one sendable review, grouped by file. */
export function compileArtifactReview(
  root: string,
  revision: string,
  notes: readonly ArtifactNote[],
): string {
  const files = [...new Set(notes.map((n) => n.file))];
  let i = 0;
  const sections = files.map((file) => {
    const items = notes
      .filter((n) => n.file === file)
      .map((n) => {
        i += 1;
        return `### ${String(i)}. \`${file}#${n.section}\`\n> ${n.quote.replace(/\n/g, "\n> ")}\n\n${n.comment}`;
      });
    return items.join("\n\n");
  });
  return [
    `## Review of \`${root}\` @ ${revision}`,
    `${String(notes.length)} note${notes.length === 1 ? "" : "s"} across ${String(files.length)} file${files.length === 1 ? "" : "s"} — address each, then reply with what changed.`,
    ...sections,
  ].join("\n\n");
}

// ---------------------------------------------------------------------------
// Tree model.

type TreeRow =
  | {
      readonly kind: "dir";
      readonly path: string;
      readonly name: string;
      readonly depth: number;
      readonly count: number;
    }
  | {
      readonly kind: "file";
      readonly path: string;
      readonly name: string;
      readonly depth: number;
      readonly file: ArtifactFile;
    };

const KIND_RANK: Record<ArtifactFileKind, number> = {
  markdown: 0,
  metadata: 1,
  image: 2,
  json: 2,
  log: 2,
  patch: 2,
  code: 2,
  binary: 2,
};

function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function fmtSize(bytes: number): string {
  return bytes < 1024 ? `${String(bytes)} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** Markdown first, then `item.ts` as metadata, then other root files, then folders. */
function buildTree(files: readonly ArtifactFile[], expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (dir: string, depth: number) => {
    const prefix = dir ? `${dir}/` : "";
    const here = files.filter(
      (f) => f.path.startsWith(prefix) && !f.path.slice(prefix.length).includes("/"),
    );
    const subdirs = [
      ...new Set(
        files
          .filter((f) => f.path.startsWith(prefix) && f.path.slice(prefix.length).includes("/"))
          .map((f) => prefix + (f.path.slice(prefix.length).split("/")[0] ?? "")),
      ),
    ].sort();
    for (const f of [...here].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]))
      rows.push({ kind: "file", path: f.path, name: baseName(f.path), depth, file: f });
    for (const sub of subdirs) {
      const count = files.filter((f) => f.path.startsWith(`${sub}/`)).length;
      rows.push({ kind: "dir", path: sub, name: baseName(sub), depth, count });
      if (expanded.has(sub)) walk(sub, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

function allDirs(files: readonly ArtifactFile[]): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.path.split("/");
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
  }
  return [...dirs];
}

function KindGlyph({
  kind,
  muted,
}: {
  kind: ArtifactFileKind | "dir" | "dir-open";
  muted?: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const sx = {
    fontSize: uiSize(14),
    color: muted ? tokens.text.muted : tokens.text.secondary,
    flexShrink: 0,
  };
  switch (kind) {
    case "markdown":
      return <ArticleOutlined sx={sx} />;
    case "metadata":
      return <TuneOutlined sx={sx} />;
    case "image":
      return <ImageOutlined sx={sx} />;
    case "json":
      return <DataObjectOutlined sx={sx} />;
    case "log":
      return <TerminalOutlined sx={sx} />;
    case "patch":
      return <DifferenceOutlined sx={sx} />;
    case "code":
      return <SubjectOutlined sx={sx} />;
    case "dir":
      return <FolderOutlined sx={sx} />;
    case "dir-open":
      return <FolderOpenOutlined sx={sx} />;
    default:
      return <InsertDriveFileOutlined sx={sx} />;
  }
}

/** Disclosure for folders: a chevron that turns, never a dropdown caret (L68). */
/** Highlights fuzzy match indices in a name. */
function Highlighted({
  text,
  indices,
}: {
  text: string;
  indices: readonly number[];
}): React.JSX.Element {
  const tokens = useUiTokens();
  if (!indices.length) return <>{text}</>;
  const set = new Set(indices);
  return (
    <>
      {[...text].map((ch, i) => (
        <Box
          key={i}
          component="span"
          sx={set.has(i) ? { color: tokens.accent.fg, fontWeight: 700 } : undefined}
        >
          {ch}
        </Box>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// File row (Files column and the folded switcher share it).

function FileRow({
  row,
  open,
  cursor,
  regionFocused,
  expanded,
  notes,
  changed,
  indices,
  showDir,
  reading,
  hideReading = false,
  role = "treeitem",
  hideEnterCap = false,
  onClick,
}: {
  row: TreeRow;
  /** Drop the muted reading (narrow filtered rows) rather than cut it to a stub. */
  hideReading?: boolean | undefined;
  /** Live reading override (a file being written). */
  reading?: string | undefined;
  open: boolean;
  cursor: boolean;
  regionFocused: boolean;
  expanded: boolean;
  notes: number;
  changed: boolean;
  indices?: readonly number[] | undefined;
  showDir?: boolean | undefined;
  /** `option` inside the file switcher's listbox (ARIA, V-07); `treeitem` in Files. */
  role?: "treeitem" | "option" | undefined;
  /** The switcher footer already shows the one live `↵` (C-05). */
  hideEnterCap?: boolean | undefined;
  onClick: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const lit = cursor && regionFocused;
  // L13: open = accent tint, Vim cursor = neutral raised fill, both = deeper tint.
  const bg =
    open && lit
      ? tokens.element.selectedHover
      : open
        ? tokens.surface.selected
        : lit
          ? tokens.element.active
          : "transparent";
  const missing = row.kind === "file" && row.file.missing === true;
  return (
    <Box
      role={role}
      aria-selected={role === "option" ? cursor : open}
      aria-expanded={row.kind === "dir" ? expanded : undefined}
      data-row-path={row.path}
      title={row.kind === "file" ? `${row.path} · ${fmtSize(row.file.bytes)}` : row.path}
      onClick={onClick}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(5),
        minHeight: uiSize(32),
        pl: `calc(${uiSize(6)} + ${String(row.depth)} * ${uiSize(14)})`,
        pr: uiSize(8),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: bg,
        cursor: "pointer",
        minWidth: 0,
        "&:hover": { bgcolor: open ? tokens.element.selectedHover : tokens.surface.hover },
      }}
    >
      <Box sx={{ width: uiSize(14), display: "inline-flex", flexShrink: 0 }}>
        {row.kind === "dir" ? <DisclosureChevron open={expanded} /> : null}
      </Box>
      <KindGlyph
        kind={row.kind === "dir" ? (expanded ? "dir-open" : "dir") : row.file.kind}
        muted={missing}
      />
      <Box
        component="span"
        sx={{
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.md,
          color: missing ? tokens.text.muted : tokens.text.primary,
          textDecoration: missing ? "line-through" : undefined,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          minWidth: uiSize(40),
          flexShrink: 1,
        }}
      >
        {showDir && row.kind === "file" && dirOf(row.path) ? (
          <Box component="span" sx={{ color: tokens.text.muted }}>{`${dirOf(row.path)}/`}</Box>
        ) : null}
        <Highlighted text={row.name} indices={indices ?? []} />
        {row.kind === "dir" ? "/" : ""}
      </Box>
      {hideReading ? (
        <Box sx={{ flex: "1 1 0" }} />
      ) : (
        // The reading shows whole or not at all (S-03, L50: never a `1…` stub):
        // a zero-width first item holds line 1, so a reading that does not fit
        // beside it wraps onto the clipped second line.
        <Box
          component="span"
          sx={{
            flex: "1 1 0",
            minWidth: 0,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            height: `calc(${UI_TYPE.sm} * 1.5)`,
            overflow: "hidden",
          }}
        >
          <Box component="span" aria-hidden sx={{ width: 0, height: "100%" }} />
          <Box
            component="span"
            data-file-reading=""
            sx={{
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.sm,
              lineHeight: 1.5,
              color: tokens.text.muted,
              whiteSpace: "nowrap",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {row.kind === "dir"
              ? String(row.count)
              : missing
                ? "removed"
                : (reading ?? row.file.reading)}
          </Box>
        </Box>
      )}
      {notes > 0 ? (
        <MicroBadge
          id="notes"
          label={`${String(notes)} pending note${notes === 1 ? "" : "s"}`}
          count={notes}
          tone="accent"
          icon={<EditNoteOutlined />}
        />
      ) : null}
      {changed ? (
        <MicroBadge
          id="changed"
          label="Changed since your last view"
          tone="accent"
          icon={<FiberManualRecord />}
        />
      ) : null}
      {lit && row.kind === "file" && !hideEnterCap ? <Keycap keys="↵" size="xs" state="active" /> : null}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Popups close on an outside press (L72).

function useOutsidePress(
  open: boolean,
  refs: readonly React.RefObject<HTMLElement | null>[],
  onClose: () => void,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (refs.some((r) => r.current?.contains(t))) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
    // refs are stable objects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

// ---------------------------------------------------------------------------
// The browser.

export interface DesktopArtifactBrowserProps {
  artifact: ArtifactDirectory;
  notes: readonly ArtifactNote[];
  onAddNote: (note: ArtifactNote) => void;
  onResolveNote: (id: string) => void;
  onRemoveNote: (id: string) => void;
  /** Whose Prompt the notes go to (`Main`, `Fork #1`). */
  targetLabel: string;
  /** Stage the compiled review into the target Prompt (never blind-send). */
  onStageText: (text: string) => void;
  onCopyText: (text: string) => void;
  onNotify: (msg: string) => void;
  onApprove?: (() => void) | undefined;
  newId: () => string;
  initialPath?: string | undefined;
  /** Focus the Files region on mount (stories). */
  autoFocus?: boolean | undefined;
  /**
   * Mounted in the cockpit, whose hub owns the leader (R2-02): the pane reads
   * `<html data-desktop-leader>` and never arms a leader of its own. Off in
   * standalone stories, where the pane's `␣F` / `␣Y` arm locally.
   */
  hostLeader?: boolean | undefined;
  /** Simulated agent writes while open (LiveWrite story). */
  liveWrite?:
    | {
        readonly path: string;
        readonly lines: readonly string[];
        readonly intervalMs?: number | undefined;
      }
    | undefined;
}

type Region = "files" | "viewer";

export function DesktopArtifactBrowser({
  artifact,
  notes,
  onAddNote,
  onResolveNote,
  onRemoveNote,
  targetLabel,
  onStageText,
  onCopyText,
  onNotify,
  onApprove,
  newId,
  initialPath,
  autoFocus = false,
  hostLeader = false,
  liveWrite,
}: DesktopArtifactBrowserProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const filesRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const switcherTriggerRef = useRef<HTMLDivElement | null>(null);
  const switcherInputRef = useRef<HTMLInputElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLDivElement | null>(null);

  const files = artifact.files;
  const firstPath =
    initialPath ??
    files.find((f) => f.kind === "markdown")?.path ??
    files.find((f) => f.kind === "metadata")?.path ??
    files[0]?.path ??
    "";
  const [current, setCurrent] = useState(firstPath);
  const currentRef = useRef(firstPath);
  currentRef.current = current;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(files.length > LARGE_DIRECTORY ? [] : allDirs(files)),
  );
  const [region, setRegion] = useState<Region | null>(null);
  const [cursor, setCursor] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterFocused, setFilterFocused] = useState(false);
  const [query, setQuery] = useState("");
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState("");
  const [switcherCursor, setSwitcherCursor] = useState(0);
  const [switcherFocused, setSwitcherFocused] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [command, setCommand] = useState<ViewerCommand | null>(null);
  const [changed, setChanged] = useState<ReadonlySet<string>>(
    () => new Set(files.filter((f) => f.changed && f.path !== firstPath).map((f) => f.path)),
  );
  const [liveLines, setLiveLines] = useState<readonly string[]>([]);
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [designWidth, setDesignWidth] = useState(1200);
  const [measured, setMeasured] = useState(0);
  /**
   * The hub owns the leader (R2-02) and publishes it as
   * `<html data-desktop-leader="armed">`; we only claim `␣F` / `␣Y`. `group`
   * = the previous leader key opened a hub group (`␣T R`, `␣W L`…), so this
   * key is the hub's second key, not ours.
   */
  const leaderRef = useRef<"root" | "group">("root");
  /** Standalone only (no hub): our own `Space` armed `␣F` / `␣Y`. */
  const localLeaderRef = useRef(false);
  const pendingG = usePendingG();
  const bracketRef = useRef<{ dir: -1 | 1; timer: number } | null>(null);
  /** A text field inside the pane holds focus (filter, switcher, note composer). */
  const [textFocused, setTextFocused] = useState(false);
  // A pending `]`/`[` timer never fires after unmount (L-23).
  useEffect(
    () => () => {
      if (bracketRef.current) window.clearTimeout(bracketRef.current.timer);
    },
    [],
  );
  const seqRef = useRef(0);
  const [now] = useState(() => Date.now());

  const folded = designWidth < FOLD_BELOW_PX;
  const paneFocused = region !== null;
  // Notes on a missing file stay readable (orphaned) but are never compiled or sent.
  const missingPaths = useMemo(
    () => new Set(files.filter((f) => f.missing).map((f) => f.path)),
    [files],
  );
  const pending = notes.filter((n) => n.status === "draft" && !missingPaths.has(n.file));
  const reviewText = compileArtifactReview(artifact.root, artifact.revision, pending);
  const currentFile = files.find((f) => f.path === current);
  const fileOrder = useMemo(
    () =>
      buildTree(files, new Set(allDirs(files))).flatMap((r) => (r.kind === "file" ? [r.file] : [])),
    [files],
  );

  // Pane width in design px (the same rule as Code Review): fold only when short.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const rootPx =
        parseFloat(getComputedStyle(document.documentElement).fontSize) || DESIGN_ROOT_PX;
      setDesignWidth(el.clientWidth / (rootPx / DESIGN_ROOT_PX));
      setMeasured((n) => n + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // The global font scale lives on <html>: re-measure when it changes.
    const mo = new MutationObserver(measure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  // Live writes: the agent appends to a file while the artifact is open.
  useEffect(() => {
    if (!liveWrite) return;
    let i = 0;
    const id = window.setInterval(() => {
      const line = liveWrite.lines[i];
      if (line === undefined) {
        window.clearInterval(id);
        return;
      }
      i += 1;
      setLiveLines((prev) => [...prev, line]);
      setLiveAt(Date.now());
      // The open file updates in place: `●` marks only files you are not viewing.
      if (currentRef.current !== liveWrite.path) setChanged((prev) => new Set(prev).add(liveWrite.path));
    }, liveWrite.intervalMs ?? 2400);
    return () => window.clearInterval(id);
  }, [liveWrite]);

  // Tree rows, or fuzzy-ranked results while the filter has text.
  const tree = useMemo(() => buildTree(files, expanded), [files, expanded]);
  const searchSources = useMemo(
    () =>
      files.map((f, i) => ({
        id: `artifact:${artifact.root}${f.path}`,
        scope: "file",
        title: baseName(f.path),
        subtitle: dirOf(f.path),
        keywords: [f.kind, f.path],
        lastUsedAt: now - (i + 1) * 60_000,
        file: f,
      })),
    [files, artifact.root, now],
  );
  const search = useMemo(
    () => createPickerSearch(searchSources, { now, frecency: loadFrecency() }),
    [searchSources, now],
  );
  const rank = useCallback(
    (q: string): { row: TreeRow; indices: readonly number[] }[] =>
      search(q, "all").results.map((r) => ({
        row: {
          kind: "file",
          path: r.item.payload.file.path,
          name: baseName(r.item.payload.file.path),
          depth: 0,
          file: r.item.payload.file,
        },
        indices: r.matches.find((m) => m.field === "title")?.indices ?? [],
      })),
    [search],
  );
  const filtering = filterOpen && query.trim().length > 0;
  const rows: { row: TreeRow; indices: readonly number[] }[] = filtering
    ? rank(query)
    : tree.map((row) => ({ row, indices: [] }));
  const safeCursor = Math.min(cursor, Math.max(0, rows.length - 1));
  const switcherRows: { row: TreeRow; indices: readonly number[] }[] = switcherQuery.trim()
    ? rank(switcherQuery)
    : buildTree(files, new Set(allDirs(files))).flatMap((row) =>
        row.kind === "file" ? [{ row, indices: [] }] : [],
      );
  const safeSwitcherCursor = Math.min(switcherCursor, Math.max(0, switcherRows.length - 1));

  useEffect(() => {
    filesRef.current
      ?.querySelector<HTMLElement>(`[data-row-index="${String(safeCursor)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [safeCursor]);

  const focusRegion = useCallback((r: Region) => {
    // Two frames: a file switch remounts the viewer, and the new one must be
    // committed before it takes focus (else focus lands on the old one → BODY).
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (r === "files") filesRef.current?.focus();
        else
          (
            viewerRef.current?.querySelector<HTMLElement>(
              "[data-ui-doc-review], [data-artifact-viewer]",
            ) ?? viewerRef.current
          )?.focus();
      }),
    );
  }, []);

  // Folding unmounts Files: if it had focus, the viewer takes it (never BODY).
  useEffect(() => {
    if (folded && region === "files") focusRegion("viewer");
  }, [folded, region, focusRegion]);

  // Focus once the first width measurement decided whether Files is folded.
  const autoFocused = useRef(false);
  useEffect(() => {
    if (!autoFocus || autoFocused.current || measured === 0) return;
    const t = window.setTimeout(() => {
      autoFocused.current = true;
      focusRegion(folded ? "viewer" : "files");
    }, 60);
    return () => window.clearTimeout(t);
  }, [autoFocus, measured, folded, focusRegion]);

  const fullPath = (path: string) => `${artifact.root}${path}`;

  const openFile = useCallback(
    (path: string, focusViewer?: boolean) => {
      // The viewer remounts per file: keep keyboard focus in it when it had it.
      const refocus = focusViewer ?? viewerRef.current?.contains(document.activeElement) ?? false;
      setCurrent(path);
      setChanged((prev) => {
        if (!prev.has(path)) return prev;
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      rememberUse(`artifact:${artifact.root}${path}`, Date.now());
      if (refocus) focusRegion("viewer");
    },
    [artifact.root, focusRegion],
  );

  const stepFile = (dir: -1 | 1) => {
    if (fileOrder.length === 0) return;
    const i = fileOrder.findIndex((f) => f.path === current);
    const next = fileOrder[(i + dir + fileOrder.length) % fileOrder.length];
    if (next) openFile(next.path);
  };

  const reveal = () => {
    if (folded) {
      openSwitcher();
      return;
    }
    const parents = allDirs([{ path: current } as ArtifactFile]);
    const nextExpanded = new Set([...expanded, ...parents]);
    setExpanded(nextExpanded);
    setFilterOpen(false);
    setQuery("");
    const idx = buildTree(files, nextExpanded).findIndex((r) => r.path === current);
    if (idx >= 0) setCursor(idx);
    focusRegion("files");
  };

  const copyPath = (path: string) => {
    onCopyText(fullPath(path));
    onNotify(`Copied ${fullPath(path)}`);
  };
  const openInEditor = (path: string) =>
    onNotify(`Opening ${fullPath(path)} in a new editor tab`);
  const copyNotes = () => {
    if (!pending.length) return;
    onCopyText(reviewText);
    onNotify(`Copied ${String(pending.length)} notes as Markdown`);
  };
  const stageNotes = () => {
    if (!pending.length) return;
    onStageText(reviewText);
  };

  function openSwitcher() {
    setSwitcherQuery("");
    const idx = buildTree(files, new Set(allDirs(files)))
      .filter((r) => r.kind === "file")
      .findIndex((r) => r.path === current);
    setSwitcherCursor(Math.max(0, idx));
    setSwitcherOpen(true);
    setMoreOpen(false);
    requestAnimationFrame(() => switcherInputRef.current?.focus());
  }
  function openMore() {
    setSwitcherOpen(false);
    setMoreOpen(true);
    requestAnimationFrame(() =>
      moreRef.current?.querySelector<HTMLElement>("input, [tabindex]")?.focus(),
    );
  }
  const closeSwitcher = (refocus = true) => {
    setSwitcherOpen(false);
    if (refocus) focusRegion(region === "files" && !folded ? "files" : "viewer");
  };
  useOutsidePress(switcherOpen, [switcherRef, switcherTriggerRef], () => setSwitcherOpen(false));
  useOutsidePress(moreOpen, [moreRef, moreTriggerRef], () => setMoreOpen(false));

  /** The cockpit's leader armed with our Space; we consumed the second key, so disarm it. */
  const disarmHostLeader = () => {
    dispatchLeaderDisarm();
  };

  const sendCommand = (dir: -1 | 1, key: string | null) => {
    seqRef.current += 1;
    setCommand({ seq: seqRef.current, kind: "bracket", dir, key });
  };

  // Pane-level keys run in the capture phase so they win over the viewer's own.
  const onPaneKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const native = e.nativeEvent;
    // Our own switcher / More is an exclusive layer *inside* the pane, so the
    // pane root cannot be its owner (`layer.contains(root)` is false, R3-04):
    // while one is open it owns every key; the pane only closes it on a bare
    // Esc that reaches here (its field, when focused, handles its own Esc).
    const popup = switcherOpen ? switcherRef.current : moreOpen ? moreRef.current : null;
    if (switcherOpen || moreOpen) {
      if (e.key !== "Escape" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      // The innermost layer of ours (More's CommandMenu is a layer inside the
      // More box) is the owner, so only a layer outside ours holds the key.
      const inner = popup?.querySelectorAll("[data-ui-exclusive-layer]");
      const owner = inner?.length ? inner[inner.length - 1] : popup;
      if (isKeyOwnedElsewhere(native, { owner, ignoreOwnRegions: true })) return;
      e.preventDefault();
      e.stopPropagation();
      if (switcherOpen) closeSwitcher();
      else {
        setMoreOpen(false);
        focusRegion(region ?? "viewer");
      }
      return;
    }
    // One ownership rule (desktopKeyOwnership): IME, any exclusive layer that
    // is not ours, a text field.
    if (isKeyOwnedElsewhere(native, { owner: rootRef.current, ownsDescendantLayers: true, ignoreOwnRegions: true, yieldChordsInText: true }))
      return;
    if (isBareModifierKey(e.key)) return;
    const mod = e.metaKey || e.ctrlKey;
    const armed = hostLeader
      ? document.documentElement.dataset.desktopLeader === "armed"
      : localLeaderRef.current;
    if (!hostLeader && e.key !== " ") localLeaderRef.current = false;
    if (!armed) leaderRef.current = "root";
    else if (e.key !== " ") {
      // The hub owns the leader: never preventDefault/stopPropagation here,
      // only mark the key so no viewer also acts on it.
      const state = leaderRef.current;
      leaderRef.current = "root";
      markLeaderKey(native);
      if (mod || e.altKey || e.repeat) return;
      const k = physicalKey(native).toLowerCase();
      if (state === "root" && (k === "f" || k === "y")) {
        // The pane binds ␣F (file switcher) and ␣Y (copy all notes, L43); no ␣E (L81).
        e.preventDefault();
        e.stopPropagation();
        if (hostLeader) disarmHostLeader();
        if (k === "f") openSwitcher();
        else copyNotes();
        return;
      }
      if (state === "root" && LEADER_GROUP_KEYS.has(k)) leaderRef.current = "group";
      return;
    }
    if (mod && !e.altKey && e.key === "Enter") {
      if (e.repeat) return;
      if (e.shiftKey) {
        // ⌘⇧↵ Approve works from Files too, not only inside the reader (L-18).
        if (!onApprove || currentFile?.kind !== "markdown") return;
        e.preventDefault();
        e.stopPropagation();
        onApprove();
        return;
      }
      // The note composer (a text field) keeps its own ⌘↵ Save.
      if (isTextTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      stageNotes();
      return;
    }
    if (isTextTarget(e.target)) return;
    if (mod || e.altKey) return;
    if (e.key === " ") {
      // In the cockpit the hub arms its leader (or runs `␣␣`) on this very
      // event, so it must stay un-prevented; viewers only skip it.
      markLeaderKey(native);
      if (!hostLeader) {
        e.preventDefault();
        if (!e.repeat) localLeaderRef.current = !localLeaderRef.current;
      }
      return;
    }
    if (bracketRef.current) {
      const { dir, timer } = bracketRef.current;
      window.clearTimeout(timer);
      bracketRef.current = null;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "[" || e.key === "]") {
        // Rapid `]` `]`: the first press runs now, the second waits for its own chord.
        sendCommand(dir, null);
        const next = e.key === "[" ? -1 : 1;
        const t = window.setTimeout(() => {
          bracketRef.current = null;
          sendCommand(next, null);
        }, BRACKET_TIMEOUT_MS);
        bracketRef.current = { dir: next, timer: t };
      } else if (e.key === "f") stepFile(dir);
      else sendCommand(dir, e.key);
      return;
    }
    if (e.key === "[" || e.key === "]") {
      const dir = e.key === "[" ? -1 : 1;
      e.preventDefault();
      e.stopPropagation();
      const timer = window.setTimeout(() => {
        bracketRef.current = null;
        sendCommand(dir, null);
      }, BRACKET_TIMEOUT_MS);
      bracketRef.current = { dir, timer };
      return;
    }
    let handled = true;
    if (e.key === "Tab") {
      // Tab / ⇧Tab switch Files and Viewer inside the pane (L81).
      if (!folded) focusRegion(region === "files" ? "viewer" : "files");
    } else if (e.key === "-") reveal();
    else if (e.key === "m" && folded) openMore();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onFilesKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isLeaderKey(e) || isTextTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey)
      return;
    if (isBareModifierKey(e.key)) return;
    const k = e.key;
    // `gg` within timeoutlen; any other continuation is consumed (K-09).
    const wasG = pendingG.take();
    if (wasG && k !== "g") {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const entry = rows[safeCursor];
    const row = entry?.row;
    let handled = true;
    if (k === "j" || k === "ArrowDown") setCursor(Math.min(rows.length - 1, safeCursor + 1));
    else if (k === "k" || k === "ArrowUp") setCursor(Math.max(0, safeCursor - 1));
    else if (k === "g") {
      if (wasG) setCursor(0);
      else pendingG.arm();
    } else if (k === "G") setCursor(rows.length - 1);
    else if (k === "l" || k === "Enter" || k === "ArrowRight") {
      if (row?.kind === "dir") {
        if (!expanded.has(row.path)) setExpanded((prev) => new Set(prev).add(row.path));
        else setCursor(Math.min(rows.length - 1, safeCursor + 1));
      } else if (row) {
        openFile(row.path, true);
        if (filtering) {
          setFilterOpen(false);
          setQuery("");
        }
      }
    } else if (k === "h" || k === "ArrowLeft") {
      if (row?.kind === "dir" && expanded.has(row.path)) {
        setExpanded((prev) => {
          const next = new Set(prev);
          next.delete(row.path);
          return next;
        });
      } else if (row) {
        const parent = dirOf(row.path);
        const idx = rows.findIndex((r) => r.row.kind === "dir" && r.row.path === parent);
        if (idx >= 0) setCursor(idx);
      }
    } else if (k === "/") {
      setFilterOpen(true);
      requestAnimationFrame(() => filterRef.current?.focus());
    } else if (k === "y" && row) copyPath(row.path);
    else if (k === "o" && row) openInEditor(row.path);
    else if (k === "m") openMore();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onSwitcherKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // IME composition owns Enter / Esc / arrows (K-07).
    if (imeOwnsKey(e.nativeEvent)) return;
    const down = e.key === "ArrowDown" || (e.ctrlKey && (e.key === "n" || e.key === "j"));
    const up = e.key === "ArrowUp" || (e.ctrlKey && (e.key === "p" || e.key === "k"));
    if (down || up) {
      e.preventDefault();
      setSwitcherCursor((c) => Math.max(0, Math.min(switcherRows.length - 1, c + (down ? 1 : -1))));
    } else if (e.key === "Enter" && !e.repeat) {
      e.preventDefault();
      const r = switcherRows[safeSwitcherCursor]?.row;
      if (r) {
        setSwitcherOpen(false);
        openFile(r.path, true);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeSwitcher();
    }
  };

  // Notes per file, for row badges and the bar.
  const notesByFile = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of pending) m.set(n.file, (m.get(n.file) ?? 0) + 1);
    return m;
  }, [pending]);

  const moreItems: CommandMenuItem[] = [
    // Folded, Files (and its `y` / `o`) is gone: the actions stay reachable here.
    ...(folded
      ? [
          {
            id: "copy-path",
            group: "File",
            title: `Copy path · ${baseName(current)}`,
            icon: <ContentCopyOutlined />,
          },
          {
            id: "open-editor",
            group: "File",
            title: "Open in editor (new tab)",
            icon: <OpenInNewOutlined />,
          },
        ]
      : []),
    {
      id: "copy-notes",
      group: "Artifact",
      title: "Copy all notes as Markdown",
      shortcut: "␣Y",
      icon: <ContentCopyOutlined />,
    },
    {
      id: "reveal",
      group: "Artifact",
      title: "Reveal the open file in Files",
      shortcut: "-",
      icon: <FolderOpenOutlined />,
    },
    {
      id: "copy-link",
      group: "Artifact",
      title: "Copy path as a Markdown link",
      icon: <ArticleOutlined />,
    },
    {
      id: "listing",
      group: "Artifact",
      title: "Copy the directory listing",
      icon: <SubjectOutlined />,
    },
  ];
  const runMore = (item: CommandMenuItem) => {
    setMoreOpen(false);
    if (item.id === "copy-notes") copyNotes();
    else if (item.id === "copy-path") copyPath(current);
    else if (item.id === "open-editor") openInEditor(current);
    else if (item.id === "reveal") reveal();
    else if (item.id === "copy-link") {
      onCopyText(`[${baseName(current)}](${fullPath(current)})`);
      onNotify("Copied a Markdown link to the open file");
    } else if (item.id === "listing") {
      onCopyText(files.map((f) => fullPath(f.path)).join("\n"));
      onNotify(`Copied ${String(files.length)} paths`);
    }
  };

  // -------------------------------------------------------------------------
  // Viewer.

  const fileNotes = notes.filter((n) => n.file === current);
  // Live writes reach every text viewer, not only the log (L-16): the open
  // file's text grows in place (the log keeps its own follow/pause stream).
  const liveFile = ((): ArtifactFile | undefined => {
    if (!currentFile || liveWrite?.path !== current || !liveLines.length || currentFile.kind === "log")
      return currentFile;
    const { text, paragraphs } = currentFile;
    return {
      ...currentFile,
      text: text === undefined ? undefined : `${text.replace(/\n$/, "")}\n${liveLines.join("\n")}\n`,
      paragraphs: paragraphs && [
        ...paragraphs,
        ...liveLines.map((line, i) => ({
          id: `live-${String(i)}`,
          section: "Live",
          diff: "added" as const,
          text: line,
        })),
      ],
    };
  })();
  const viewerProps: ArtifactViewerProps | null = liveFile
    ? {
        file: liveFile,
        siblings: files.filter(
          (f) => f.kind === "image" && dirOf(f.path) === dirOf(liveFile.path),
        ),
        notes: fileNotes,
        focused: region === "viewer",
        command,
        meta: artifact.meta,
        onAddNote: (section, quote, comment) =>
          onAddNote({ id: newId(), file: current, section, quote, comment, status: "draft" }),
        onOpenFile: (path) => openFile(path),
        onNotify,
        onResolveNote,
        onRemoveNote,
      }
    : null;

  const renderViewer = (): React.ReactNode => {
    if (!currentFile || !viewerProps) return null;
    if (currentFile.missing) return <MissingViewer {...viewerProps} />;
    switch (currentFile.kind) {
      case "markdown":
        return (
          <Box
            sx={{
              height: "100%",
              // Space first: when the viewer is short the notes rail moves under
              // the text instead of squeezing it (wants a DocReview prop).
              containerType: "inline-size",
              [`@container (max-width: ${uiSize(680)})`]: {
                "& [data-ui-doc-review] > [data-ui-reader-viewport] > :nth-child(3)": {
                  flexDirection: "column",
                },
                "& [data-ui-doc-review] > [data-ui-reader-viewport] > :nth-child(3) > :nth-child(2)":
                  {
                    width: "auto",
                  },
              },
            }}
          >
            <DesktopDocReview
              path={fullPath(currentFile.path)}
              revision={artifact.revision}
              title={DECISION_DOC.title}
              subtitle={DECISION_DOC.subtitle}
              paragraphs={liveFile?.paragraphs ?? []}
              annotations={fileNotes}
              targetLabel={targetLabel}
              onAddAnnotation={(a: DocAnnotation) => onAddNote({ ...a, file: current })}
              onResolveAnnotation={onResolveNote}
              onRemoveAnnotation={onRemoveNote}
              newId={newId}
              onStageText={stageNotes}
              onCopyText={copyNotes}
              onApprove={() => onApprove?.()}
              embedded
            />
          </Box>
        );
      case "metadata":
        return <MetadataViewer {...viewerProps} />;
      case "image":
        return <ImageViewer {...viewerProps} />;
      case "json":
        return <JsonViewer {...viewerProps} />;
      case "log":
        return (
          <LogViewer {...viewerProps} liveLines={liveWrite?.path === current ? liveLines : []} />
        );
      case "patch":
        return <PatchViewer {...viewerProps} />;
      case "code":
        return <CodeViewer {...viewerProps} />;
      default:
        return <BinaryViewer {...viewerProps} />;
    }
  };

  const liveHere = liveWrite?.path === current && liveAt !== null;
  function liveReading(row: TreeRow): string | undefined {
    if (row.kind !== "file" || row.path !== liveWrite?.path || !liveLines.length || !row.file.text)
      return undefined;
    const base = row.file.text.replace(/\n$/, "").split("\n").length;
    return `${String(base + liveLines.length)} lines`;
  }
  const meta = artifact.meta;

  // -------------------------------------------------------------------------
  // Header.

  const switcherTrigger = (
    <Box ref={switcherTriggerRef} sx={{ minWidth: 0, display: "flex" }}>
      <ButtonBase
        aria-haspopup="listbox"
        aria-expanded={switcherOpen}
        title="Switch file · ␣F"
        onClick={() => (switcherOpen ? setSwitcherOpen(false) : openSwitcher())}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(5),
          minWidth: 0,
          height: uiSize(28),
          px: uiSize(6),
          ml: uiSize(-6),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: switcherOpen ? tokens.surface.selected : "transparent",
          "&:hover": { bgcolor: switcherOpen ? tokens.surface.selected : tokens.surface.hover },
        }}
      >
        {folded ? (
          <>
            <KindGlyph kind={currentFile?.kind ?? "binary"} />
            <Text role="mono" truncate weight={600} sx={{ fontSize: UI_TYPE.base }}>
              {baseName(current)}
            </Text>
          </>
        ) : (
          <>
            <FolderOpenOutlined
              sx={{ fontSize: uiSize(16), color: tokens.text.secondary, flexShrink: 0 }}
            />
            <Text role="section" truncate>
              {meta.title}
            </Text>
          </>
        )}
        <DropdownCaret open={switcherOpen} />
        <Keycap keys="␣F" size="xs" />
      </ButtonBase>
    </Box>
  );

  const headerActions = (
    <Box ref={moreTriggerRef} sx={{ display: "flex", flexShrink: 0 }}>
      <ChromeGroup label="Artifact actions">
        <ChromeAction
          label={`Copy path · ${fullPath(current)}`}
          icon={<ContentCopyOutlined fontSize="inherit" />}
          shortcut="y"
          inScope={region === "files"}
          onClick={() => copyPath(current)}
        />
        <ChromeAction
          label="Open in editor (new tab)"
          icon={<OpenInNewOutlined fontSize="inherit" />}
          shortcut="o"
          inScope={region === "files"}
          opens
          onClick={() => openInEditor(current)}
        />
        {/* L81: the pane's More is the header ⋯, region key `m` in Files (no ␣E);
            folded (no Files region) `m` works from the viewer and More also
            carries Copy path / Open in editor (K-11). */}
        <ChromeAction
          label="More artifact actions"
          icon={<MoreHorizOutlined fontSize="inherit" />}
          shortcut="m"
          inScope={region === "files" || (folded && paneFocused)}
          active={moreOpen}
          dropdown={moreOpen ? "open" : true}
          onClick={() => (moreOpen ? setMoreOpen(false) : openMore())}
        />
      </ChromeGroup>
    </Box>
  );

  const metaLine = `${meta.recipe} · ${meta.projects.join(", ")} · ${artifact.lastWriteAge} · ${artifact.lastWriter}`;

  return (
    <Box
      ref={rootRef}
      data-artifact-browser=""
      data-artifact-folded={folded ? "true" : "false"}
      data-desktop-keys="own"
      // `[f` `]f` and the viewers' `[` `]` chords: the pane owns the brackets.
      data-desktop-claims={desktopClaims("[", "]")}
      onKeyDownCapture={onPaneKeyDownCapture}
      onFocusCapture={(e) => setTextFocused(isEditableTarget(e.target))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setRegion(null);
          setTextFocused(false);
        }
      }}
      sx={{
        position: "relative",
        height: "100%",
        minHeight: 0,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        bgcolor: tokens.surface.canvas,
      }}
    >
      {/* Header: title from item.ts, meta, mono path, one ChromeGroup of actions. */}
      <Box
        sx={{
          px: uiSize(12),
          pt: uiSize(6),
          pb: uiSize(6),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
          display: "flex",
          flexDirection: "column",
          gap: uiSize(2),
          flexShrink: 0,
          containerType: "inline-size",
          [`@container (max-width: ${uiSize(480)})`]: {
            "& [data-header-meta]": { display: "none" },
            // A path cut to a stub is unreadable (L50): `y` still copies it.
            "& [data-header-path]": { visibility: "hidden" },
          },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10), minWidth: 0 }}>
          {folded ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                minWidth: 0,
                flex: "0 1 auto",
              }}
            >
              <FolderOpenOutlined
                sx={{ fontSize: uiSize(16), color: tokens.text.secondary, flexShrink: 0 }}
              />
              <Text role="section" truncate>
                {meta.title}
              </Text>
            </Box>
          ) : (
            switcherTrigger
          )}
          <Box data-header-meta="" sx={{ minWidth: 0, flex: "1 1 0", display: "flex" }}>
            <Text role="caption" tone="muted" truncate>
              {metaLine}
            </Text>
          </Box>
        </Box>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(8),
            minWidth: 0,
            minHeight: uiSize(28),
          }}
        >
          {folded ? switcherTrigger : null}
          <Box data-header-path="" sx={{ minWidth: 0, flex: "1 1 0", display: "flex" }}>
            <Text role="mono" tone="muted" truncate sx={{ fontSize: UI_TYPE.sm }}>
              {artifact.root}
              {folded ? null : (
                <Box component="span" sx={{ color: tokens.text.secondary }}>
                  {current}
                </Box>
              )}
            </Text>
          </Box>
          {headerActions}
        </Box>
      </Box>

      {/* Body: Files region + Viewer region. */}
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", minWidth: 0 }}>
        {folded ? null : (
          <FocusFrame
            focused={region === "files"}
            regionId="artifact-files"
            onFocusCapture={() => setRegion("files")}
            sx={{
              width: `clamp(${uiSize(FILES_COLUMN_MIN_PX)}, 24%, ${uiSize(FILES_COLUMN_MAX_PX)})`,
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              borderRight: `1px solid ${tokens.border.subtle}`,
              bgcolor: tokens.surface.panel,
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                px: uiSize(10),
                minHeight: uiSize(34),
                borderBottom: `1px solid ${tokens.border.subtle}`,
              }}
            >
              {filterOpen ? (
                <KeyClaim keys={["Esc"]} active={filterFocused}>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: uiSize(4),
                      flex: 1,
                      minWidth: 0,
                      height: uiSize(24),
                      px: uiSize(6),
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      border: `1px solid ${filterFocused ? tokens.border.focus : tokens.border.subtle}`,
                      bgcolor: tokens.surface.canvas,
                    }}
                  >
                    <FilterListOutlined sx={{ fontSize: uiSize(13), color: tokens.text.muted }} />
                    <InputBase
                      inputRef={filterRef}
                      value={query}
                      placeholder="Filter files"
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setCursor(0);
                      }}
                      onFocus={() => setFilterFocused(true)}
                      onBlur={() => setFilterFocused(false)}
                      onKeyDown={(e) => {
                        // IME composition owns Esc / ↵ / arrows (K-07).
                        if (imeOwnsKey(e.nativeEvent)) return;
                        if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          setFilterOpen(false);
                          setQuery("");
                          focusRegion("files");
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          const r = rows[safeCursor]?.row;
                          if (r?.kind === "file") {
                            openFile(r.path, true);
                            setFilterOpen(false);
                            setQuery("");
                          }
                        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          setCursor(
                            Math.max(
                              0,
                              Math.min(
                                rows.length - 1,
                                safeCursor + (e.key === "ArrowDown" ? 1 : -1),
                              ),
                            ),
                          );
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
                    <Keycap keys="Esc" size="xs" />
                  </Box>
                </KeyClaim>
              ) : (
                <>
                  <Text role="overline" tone="muted" sx={{ flex: 1 }}>
                    {`Files · ${String(files.length)}`}
                  </Text>
                  <ChromeAction
                    label="Filter files (fuzzy)"
                    icon={<FilterListOutlined fontSize="inherit" />}
                    shortcut="/"
                    onClick={() => {
                      setFilterOpen(true);
                      requestAnimationFrame(() => filterRef.current?.focus());
                    }}
                  />
                </>
              )}
            </Box>
            <Box
              ref={filesRef}
              tabIndex={0}
              role="tree"
              aria-label={`Files in ${artifact.root}`}
              data-desktop-keys="own"
              onKeyDown={onFilesKeyDown}
              sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: uiSize(4), outline: "none" }}
            >
              {rows.map(({ row, indices }, i) => (
                <Box key={`${row.kind}:${row.path}`} data-row-index={i}>
                  <FileRow
                    row={row}
                    open={row.kind === "file" && row.path === current}
                    cursor={i === safeCursor}
                    regionFocused={region === "files"}
                    expanded={row.kind === "dir" && expanded.has(row.path)}
                    notes={row.kind === "file" ? (notesByFile.get(row.path) ?? 0) : 0}
                    changed={row.kind === "file" && changed.has(row.path)}
                    indices={indices}
                    showDir={filtering}
                    hideReading={filtering}
                    reading={liveReading(row)}
                    onClick={() => {
                      setCursor(i);
                      if (row.kind === "dir")
                        setExpanded((prev) => {
                          const next = new Set(prev);
                          if (next.has(row.path)) next.delete(row.path);
                          else next.add(row.path);
                          return next;
                        });
                      else openFile(row.path);
                    }}
                  />
                </Box>
              ))}
              {filtering && rows.length === 0 ? (
                <Text role="caption" tone="muted" sx={{ display: "block", p: uiSize(8) }}>
                  No file matches
                </Text>
              ) : null}
            </Box>
          </FocusFrame>
        )}
        <FocusFrame
          focused={region === "viewer"}
          regionId="artifact-viewer"
          onFocusCapture={() => setRegion("viewer")}
          sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
        >
          {liveHere ? (
            <Box
              role="status"
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                px: uiSize(12),
                minHeight: uiSize(24),
                bgcolor: tokens.accent.focusFill,
                borderBottom: `1px solid ${tokens.border.subtle}`,
                flexShrink: 0,
              }}
            >
              <FiberManualRecord sx={{ fontSize: uiSize(8), color: tokens.accent.fg }} />
              <Text role="micro" tone="secondary">
                {`Updated by ${artifact.lastWriter} · just now · +${String(liveLines.length)} line${liveLines.length === 1 ? "" : "s"}`}
              </Text>
            </Box>
          ) : null}
          {/* Empty artifact (artifact-browser.md §5): metadata only, plus "No document yet". */}
          {files.some((f) => f.kind === "markdown") ? null : (
            <Box
              role="status"
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                px: uiSize(12),
                minHeight: uiSize(28),
                bgcolor: tokens.surface.subtle,
                borderBottom: `1px solid ${tokens.border.subtle}`,
                flexShrink: 0,
              }}
            >
              <ArticleOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
              <Text role="caption" tone="muted">
                No document yet
              </Text>
            </Box>
          )}
          <Box ref={viewerRef} tabIndex={-1} sx={{ flex: 1, minHeight: 0, outline: "none" }}>
            <React.Fragment key={current}>{renderViewer()}</React.Fragment>
          </Box>
        </FocusFrame>
      </Box>

      {/* Notes bar: every file's notes, one prompt. */}
      <KeyScope focused={paneFocused}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(8),
            px: uiSize(12),
            minHeight: uiSize(36),
            bgcolor: tokens.surface.subtle,
            borderTop: `1px solid ${tokens.border.subtle}`,
            flexShrink: 0,
            minWidth: 0,
            containerType: "inline-size",
            // Space first: per-file chips and the long sentence go before anything clips.
            [`@container (max-width: ${uiSize(760)})`]: {
              "& [data-notes-files]": { display: "none" },
            },
            [`@container (max-width: ${uiSize(520)})`]: {
              "& [data-notes-long]": { display: "none" },
              "& [data-notes-short]": { display: "inline" },
            },
          }}
        >
          <Text role="micro" tone="muted" truncate sx={{ flex: "1 1 auto", minWidth: 0 }}>
            {pending.length ? (
              <>
                <span data-notes-long="">
                  {`${String(pending.length)} pending note${pending.length === 1 ? "" : "s"} in ${String(notesByFile.size)} file${notesByFile.size === 1 ? "" : "s"} → ${targetLabel}'s Prompt (you review before it sends)`}
                </span>
                <Box component="span" data-notes-short="" sx={{ display: "none" }}>
                  {`${String(pending.length)} notes → ${targetLabel}'s Prompt`}
                </Box>
              </>
            ) : (
              "No pending notes"
            )}
          </Text>
          <Box
            data-notes-files=""
            sx={{ display: "flex", gap: uiSize(4), flexShrink: 1, minWidth: 0, overflow: "hidden" }}
          >
            {[...notesByFile.entries()].map(([file, count]) => (
              <ButtonBase
                key={file}
                title={`Open ${file}`}
                onClick={() => openFile(file, true)}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(4),
                  height: uiSize(22),
                  px: uiSize(6),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  border: `1px solid ${tokens.border.subtle}`,
                  bgcolor: file === current ? tokens.surface.selected : tokens.surface.panel,
                  flexShrink: 0,
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <Text role="mono" tone="secondary" sx={{ fontSize: UI_TYPE.xs }}>
                  {baseName(file)}
                </Text>
                <Text role="micro" tone="accent" tabular weight={650}>
                  {String(count)}
                </Text>
              </ButtonBase>
            ))}
          </Box>
          <ChromeAction
            label="Copy all notes as Markdown"
            icon={<ContentCopyOutlined fontSize="inherit" />}
            shortcut="␣Y"
            disabled={pending.length === 0}
            onClick={copyNotes}
          />
          {onApprove && currentFile?.kind === "markdown" ? (
            // The document reader's Approve (⌘⇧↵) lives here: the browser's bar
            // replaces the reader's own footer (L-18).
            <ChromeAction
              label="Approve this revision"
              icon={<CheckCircleOutlineRounded fontSize="inherit" />}
              shortcut="⌘⇧↵"
              // A focused text field keeps its chords: ⌘⇧↵ waits until it is left (L-18).
              inScope={!textFocused}
              onClick={onApprove}
            />
          ) : null}
          <ChromeAction
            label={`Stage ${String(pending.length)} notes into ${targetLabel}'s Prompt`}
            icon={<SendRounded fontSize="inherit" />}
            text={pending.length ? String(pending.length) : undefined}
            shortcut="⌘↵"
            tone="primary"
            disabled={pending.length === 0}
            onClick={stageNotes}
          />
        </Box>
      </KeyScope>

      {/* File switcher (␣F): fuzzy + frecency over this artifact only. */}
      {switcherOpen ? (
        <KeyClaim keys={["Esc", "↵"]} active={switcherFocused}>
          <Box
            ref={switcherRef}
            role="dialog"
            aria-label="Switch file"
            // A click on its list or footer keeps focus in the switcher (not
            // <body>), so the pane still hears its Esc (R3-04).
            tabIndex={-1}
            // An exclusive layer (desktopKeyOwnership): nothing behind it acts on keys (R2-04).
            data-ui-exclusive-layer=""
            sx={{
              outline: "none",
              position: "absolute",
              top: uiSize(folded ? 70 : 40),
              left: uiSize(10),
              zIndex: 30,
              width: `min(${uiSize(440)}, calc(100% - ${uiSize(20)}))`,
              maxHeight: `calc(100% - ${uiSize(90)})`,
              display: "flex",
              flexDirection: "column",
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              boxShadow: tokens.shadow.overlay,
              overflow: "hidden",
            }}
          >
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(6),
                px: uiSize(10),
                minHeight: uiSize(34),
                borderBottom: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <FilterListOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
              <InputBase
                inputRef={switcherInputRef}
                value={switcherQuery}
                placeholder={`Open a file in ${artifact.root}`}
                onChange={(e) => {
                  setSwitcherQuery(e.target.value);
                  setSwitcherCursor(0);
                }}
                onFocus={() => setSwitcherFocused(true)}
                onBlur={() => setSwitcherFocused(false)}
                onKeyDown={onSwitcherKeyDown}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  fontFamily: UI_FONT_FAMILY.mono,
                  fontSize: UI_TYPE.md,
                  color: tokens.text.primary,
                }}
              />
            </Box>
            <Box role="listbox" sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: uiSize(4) }}>
              {switcherRows.map(({ row, indices }, i) => (
                <FileRow
                  key={row.path}
                  row={{ ...row, depth: 0 }}
                  open={row.path === current}
                  cursor={i === safeSwitcherCursor}
                  regionFocused
                  expanded={false}
                  notes={notesByFile.get(row.path) ?? 0}
                  changed={changed.has(row.path)}
                  indices={indices}
                  showDir
                  role="option"
                  hideEnterCap
                  onClick={() => {
                    setSwitcherOpen(false);
                    openFile(row.path, true);
                  }}
                />
              ))}
              {switcherRows.length === 0 ? (
                <Text role="caption" tone="muted" sx={{ display: "block", p: uiSize(8) }}>
                  No file matches
                </Text>
              ) : null}
            </Box>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: uiSize(8),
                px: uiSize(10),
                minHeight: uiSize(28),
                bgcolor: tokens.surface.subtle,
                borderTop: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <Keycap keys="↑↓" size="xs" />
              <Text role="micro" tone="muted">
                move
              </Text>
              <Keycap keys="↵" size="xs" />
              <Text role="micro" tone="muted">
                open
              </Text>
              <Box sx={{ flex: 1 }} />
              <CloseAction subject="file switcher" onClick={() => closeSwitcher()} />
            </Box>
          </Box>
        </KeyClaim>
      ) : null}

      {/* More (⋯ m): a dropdown in place; closes on an outside press. */}
      {moreOpen ? (
        <Box
          ref={moreRef}
          data-ui-exclusive-layer=""
          tabIndex={-1}
          sx={{
            outline: "none",
            position: "absolute",
            top: uiSize(folded ? 70 : 64),
            right: uiSize(10),
            zIndex: 30,
            width: `min(${uiSize(340)}, calc(100% - ${uiSize(20)}))`,
          }}
        >
          <CommandMenu
            items={moreItems}
            placeholder="Artifact actions"
            onRun={runMore}
            onClose={() => {
              setMoreOpen(false);
              focusRegion(region ?? "viewer");
            }}
          />
        </Box>
      ) : null}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Cockpit wiring: the Plan · Lasso tab. Markdown notes stay the cockpit's
// plan annotations (so the Plan panel counts them); evidence notes live here.

export interface PlanArtifactSurfaceProps {
  annotations: readonly DocAnnotation[];
  onAddAnnotation: (a: DocAnnotation) => void;
  onResolveAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  targetLabel: string;
  newId: () => string;
  onStageText: (text: string) => void;
  onNotify: (msg: string) => void;
  onApprove: () => void;
}

export function PlanArtifactSurface({
  annotations,
  onAddAnnotation,
  onResolveAnnotation,
  onRemoveAnnotation,
  targetLabel,
  newId,
  onStageText,
  onNotify,
  onApprove,
}: PlanArtifactSurfaceProps): React.JSX.Element {
  const doc = CARDEA_ARTIFACT.files.find((f) => f.kind === "markdown")?.path ?? "decision.md";
  const [evidence, setEvidence] = useState<readonly ArtifactNote[]>(INITIAL_EVIDENCE_NOTES);
  const notes = useMemo<ArtifactNote[]>(
    () => [...annotations.map((a) => ({ ...a, file: doc })), ...evidence],
    [annotations, evidence, doc],
  );
  return (
    <DesktopArtifactBrowser
      artifact={CARDEA_ARTIFACT}
      notes={notes}
      targetLabel={targetLabel}
      newId={newId}
      onAddNote={(n) => {
        if (n.file === doc) {
          const { file: _file, ...annotation } = n;
          onAddAnnotation(annotation);
        } else setEvidence((prev) => [...prev, n]);
      }}
      onResolveNote={(id) => {
        if (annotations.some((a) => a.id === id)) onResolveAnnotation(id);
        else
          setEvidence((prev) => prev.map((n) => (n.id === id ? { ...n, status: "resolved" } : n)));
      }}
      onRemoveNote={(id) => {
        if (annotations.some((a) => a.id === id)) onRemoveAnnotation(id);
        else setEvidence((prev) => prev.filter((n) => n.id !== id));
      }}
      onStageText={(text) => {
        onStageText(text);
        // Orphaned notes (files no longer in the directory) are never staged (L-16).
        const missing = new Set(CARDEA_ARTIFACT.files.filter((f) => f.missing).map((f) => f.path));
        const staged = notes.filter((n) => n.status === "draft" && !missing.has(n.file)).length;
        onNotify(`Staged ${String(staged)} note${staged === 1 ? "" : "s"} into ${targetLabel}'s Prompt`);
      }}
      onCopyText={(text) => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
      }}
      onNotify={onNotify}
      onApprove={onApprove}
      hostLeader
    />
  );
}
