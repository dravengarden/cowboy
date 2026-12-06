// Desktop Code Review surface (docs/desktop-code-review.md, FOCUS.md "Review
// view"): Navigator (Changes / Files) · Document (file tabs, unified or split
// diff, read-only Vim grammar) · Inspector (Outline / Hunks / Problems /
// Details / References). Keys: the Document's Vim additions are bare keys in
// this owned region; the `␣V` group arrives from the cockpit's leader as a
// `cowboy:review-leader` window event.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase, InputBase } from "@mui/material";
import {
  AccountTreeOutlined,
  CallSplitOutlined,
  CheckCircleOutlined,
  ChevronRightOutlined,
  CloseOutlined,
  CompareArrowsOutlined,
  DifferenceOutlined,
  ErrorOutlineOutlined,
  ExpandMoreOutlined,
  FilterListOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  GavelOutlined,
  HelpOutlineOutlined,
  InfoOutlined,
  LowPriorityOutlined,
  MoreHorizOutlined,
  PushPinOutlined,
  RadioButtonUncheckedOutlined,
  RateReviewOutlined,
  SendOutlined,
  VerticalSplitOutlined,
  ViewAgendaOutlined,
  ViewSidebarOutlined,
  WarningAmberOutlined,
} from "@mui/icons-material";
import {
  Action,
  ChoiceMenu,
  ChromeAction,
  CloseAction,
  FirstLineGlyph,
  Keycap,
  KeyClaim,
  KeyScope,
  LoadingMark,
  MicroBadge,
  StatusGlyph,
  TabStrip,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type CowboyUiTokens,
  type TabStripItem,
  type UiTone,
} from "@cowboy/web/ui";
import { splitDiff } from "@cowboy/web/desktop/review/splitDiffModel";
import type { ReviewDiffLayout } from "@cowboy/web/desktop/review/reviewDiffLayout";
import {
  REVIEW_CHANGES,
  REVIEW_CHECK,
  REVIEW_CONTEXT,
  REVIEW_FILE_PATHS,
  REVIEW_FORK_FINDING,
  REVIEW_INITIAL_PROBLEMS,
  REVIEW_SOURCES,
  REVIEW_SYMBOLS,
  type ReviewChangeFile,
  type ReviewFileStatus,
  type ReviewLanguage,
  type ReviewProblem,
  type ReviewReference,
  type ReviewSymbol,
  type ReviewSymbolIndexEntry,
} from "./codeReviewFixtures";
import { isBareModifierKey, TIMEOUTLEN_MS } from "./desktopFormRows";
import { desktopClaims } from "./desktopKeyOwnership";

/** The cockpit's leader forwards `␣V<key>` here while Review is mounted. */
export const REVIEW_LEADER_EVENT = "cowboy:review-leader";

export interface DesktopCodeReviewProps {
  recipientLabel: string;
  onStageCitation: (text: string) => void;
  onNotify: (msg: string) => void;
}

type Region = "nav" | "doc" | "insp";
type NavTab = "changes" | "files";
type InspTab = "outline" | "hunks" | "problems" | "details" | "references";
type RowKind = "hunk" | "add" | "delete" | "context" | "filler" | "meta";

interface DocRow {
  readonly kind: RowKind;
  readonly text: string;
  readonly oldLine?: number | undefined;
  readonly newLine?: number | undefined;
  /** Split layout: the old side of the row. */
  readonly left?: { readonly kind: RowKind; readonly text: string; readonly label: string } | undefined;
  readonly hunkIndex: number;
}

interface FileTab {
  readonly path: string;
  readonly preview: boolean;
}

interface NavRow {
  readonly id: string;
  readonly depth: number;
  readonly kind: "dir" | "file";
  readonly label: string;
  readonly path: string;
  readonly change?: ReviewChangeFile | undefined;
}

interface Delegation {
  readonly id: string;
  readonly kind: "explain" | "review";
  readonly scope: string;
  readonly state: "running" | "done";
}

const DESIGN_ROOT_PX = 10.4;
// FOCUS.md "Review": the Inspector sits on the right from 1320 px of Review
// width; below 900 px the Navigator folds to a rail.
const WIDE_PX = 1320;
const NAV_COLUMN_PX = 900;
const COMPACT_HEADER_PX = 640;

function isLeaderArmed(): boolean {
  return document.documentElement.dataset.desktopLeader === "armed";
}

function languageOf(path: string): ReviewLanguage {
  if (path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".sql")) return "sql";
  if (path.endsWith(".md")) return "markdown";
  return "rust";
}

function changeOf(path: string): ReviewChangeFile | undefined {
  return REVIEW_CHANGES.find((f) => f.path === path);
}

function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf("/");
  return at < 0 ? { dir: "", name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}

// ---------------------------------------------------------------------------
// Syntax colouring: a small, deterministic tokenizer for the fixture languages.

const KEYWORDS: Record<ReviewLanguage, ReadonlySet<string>> = {
  rust: new Set(
    "as async await break const continue crate else enum fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while true false".split(
      " ",
    ),
  ),
  typescript: new Set(
    "as async await break case catch class const continue default else enum export extends false for from function if import in instanceof interface let new null of return switch throw true try type typeof undefined var void while".split(
      " ",
    ),
  ),
  sql: new Set(
    "ADD ALTER AND AS COLUMN CREATE EXISTS FROM IF INDEX INSERT INTO IS NOT NULL ON OR SELECT SET TABLE TEXT UPDATE WHERE".split(
      " ",
    ),
  ),
  markdown: new Set<string>(),
};

type TokenKind = "kw" | "str" | "com" | "num" | "type" | "fn" | "plain" | "md-head" | "md-code";

function tokenize(text: string, lang: ReviewLanguage): { kind: TokenKind; text: string }[] {
  if (lang === "markdown") {
    if (/^#{1,6}\s/.test(text)) return [{ kind: "md-head", text }];
    return text.split(/(`[^`]*`)/).map((part) => ({
      kind: part.startsWith("`") && part.endsWith("`") && part.length > 1 ? "md-code" : "plain",
      text: part,
    }));
  }
  const out: { kind: TokenKind; text: string }[] = [];
  const comment = lang === "sql" ? "--" : "//";
  const re =
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$|--.*$|\b0x[0-9a-fA-F]+\b|\b\d[\d_]*\b|[A-Za-z_][A-Za-z0-9_]*!?|\s+|.)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const tok = match[0];
    let kind: TokenKind = "plain";
    if (tok.startsWith(comment)) kind = "com";
    else if (tok.startsWith("//") || tok.startsWith("--")) kind = "plain";
    else if (/^["'`]/.test(tok) && !(lang === "rust" && tok.startsWith("'"))) kind = "str";
    else if (/^(0x|\d)/.test(tok)) kind = "num";
    else if (KEYWORDS[lang].has(lang === "sql" ? tok.toUpperCase() : tok) && (lang !== "sql" || tok === tok.toUpperCase()))
      kind = "kw";
    else if (tok.endsWith("!")) kind = "fn";
    else if (/^[A-Z][A-Za-z0-9]*$/.test(tok) && tok.length > 1) kind = "type";
    else if (/^[a-z_][a-z0-9_]*$/i.test(tok) && text.slice(re.lastIndex).startsWith("(")) kind = "fn";
    const last = out[out.length - 1];
    if (last && last.kind === kind && kind === "plain") out[out.length - 1] = { kind, text: last.text + tok };
    else out.push({ kind, text: tok });
  }
  return out;
}

function tokenColor(kind: TokenKind, tokens: CowboyUiTokens): string | undefined {
  switch (kind) {
    // Theme syntax roles (L58): never status tones for code colour.
    case "kw":
      return tokens.syntax.keyword;
    case "str":
      return tokens.syntax.string;
    case "com":
      return tokens.syntax.comment;
    case "num":
      return tokens.syntax.number;
    case "type":
      return tokens.syntax.type;
    case "fn":
      return tokens.syntax.function;
    case "md-head":
      return tokens.syntax.heading;
    case "md-code":
      return tokens.syntax.string;
    default:
      return undefined;
  }
}

function Code({ text, lang }: { text: string; lang: ReviewLanguage }): React.JSX.Element {
  const tokens = useUiTokens();
  const parts = useMemo(() => tokenize(text, lang), [text, lang]);
  return (
    <>
      {parts.map((part, i) => (
        <Box
          key={i}
          component="span"
          sx={{
            color: tokenColor(part.kind, tokens),
            fontStyle: part.kind === "com" ? "italic" : undefined,
            fontWeight: part.kind === "md-head" || part.kind === "fn" ? 650 : undefined,
          }}
        >
          {part.text}
        </Box>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Document model.

function unifiedRows(change: ReviewChangeFile): DocRow[] {
  const rows: DocRow[] = [];
  change.patch.hunks.forEach((hunk, hunkIndex) => {
    rows.push({ kind: "hunk", text: hunk.header, hunkIndex });
    for (const line of hunk.lines)
      rows.push({
        kind: line.kind === "delete" ? "delete" : line.kind,
        text: line.text,
        oldLine: line.oldLine,
        newLine: line.newLine,
        hunkIndex,
      });
  });
  return rows;
}

function splitRows(change: ReviewChangeFile): DocRow[] {
  const split = splitDiff(change.patch);
  const left = split.left.text.split("\n");
  const right = split.right.text.split("\n");
  const rows: DocRow[] = [];
  let hunkIndex = -1;
  split.right.kinds.forEach((kind, i) => {
    const leftKind = split.left.kinds[i] ?? "filler";
    if (kind === "hunk") hunkIndex += 1;
    const rightLabel = split.right.labels[i] ?? "";
    rows.push({
      kind: kind === "hunk" ? "hunk" : kind === "meta" ? "meta" : kind,
      text: right[i] ?? "",
      newLine: rightLabel ? Number(rightLabel) : undefined,
      oldLine: split.left.labels[i] ? Number(split.left.labels[i]) : undefined,
      left: {
        kind: leftKind === "hunk" ? "hunk" : leftKind === "meta" ? "meta" : leftKind,
        text: left[i] ?? "",
        label: split.left.labels[i] ?? "",
      },
      hunkIndex: Math.max(0, hunkIndex),
    });
  });
  return rows;
}

function sourceRows(path: string): DocRow[] {
  const source = REVIEW_SOURCES.find((s) => s.path === path);
  if (source)
    return source.lines.map((text, i) => ({
      kind: "context" as const,
      text,
      newLine: source.firstLine + i,
      oldLine: source.firstLine + i,
      hunkIndex: 0,
    }));
  const change = changeOf(path);
  if (!change) return [];
  // A changed file opened from Files: its new side, unchanged regions folded.
  const rows: DocRow[] = [];
  change.patch.hunks.forEach((hunk, hunkIndex) => {
    rows.push({
      kind: "meta",
      text: hunkIndex === 0 ? `lines 1–${String(hunk.newStart - 1)} unchanged · zo` : "unchanged lines folded · zo",
      hunkIndex,
    });
    for (const line of hunk.lines)
      if (line.kind !== "delete")
        rows.push({ kind: "context", text: line.text, newLine: line.newLine, oldLine: line.oldLine, hunkIndex });
  });
  return rows;
}

function outlineOf(path: string): readonly ReviewSymbol[] {
  return changeOf(path)?.outline ?? REVIEW_SOURCES.find((s) => s.path === path)?.outline ?? [];
}

const KIND_GLYPH: Record<string, string> = {
  fn: "ƒ",
  struct: "S",
  enum: "E",
  const: "C",
  impl: "I",
  test: "T",
  type: "τ",
  heading: "#",
  table: "▦",
};

const SEVERITY_TONE: Record<ReviewProblem["severity"], UiTone> = {
  critical: "error",
  high: "error",
  error: "error",
  medium: "warning",
  warning: "warning",
  low: "info",
  info: "info",
};

function SeverityGlyph({ severity }: { severity: ReviewProblem["severity"] }): React.JSX.Element {
  const tokens = useUiTokens();
  const tone = SEVERITY_TONE[severity];
  const sx = { fontSize: uiSize(13), color: tokens.tones[tone].fg };
  return tone === "error" ? (
    <ErrorOutlineOutlined sx={sx} />
  ) : tone === "warning" ? (
    <WarningAmberOutlined sx={sx} />
  ) : (
    <InfoOutlined sx={sx} />
  );
}

const STATUS_LETTER: Record<ReviewFileStatus, { letter: string; tone: UiTone; word: string }> = {
  modified: { letter: "M", tone: "warning", word: "Modified" },
  added: { letter: "A", tone: "success", word: "Added" },
  deleted: { letter: "D", tone: "error", word: "Deleted" },
  renamed: { letter: "R", tone: "info", word: "Renamed" },
};

function StatusLetter({ status }: { status: ReviewFileStatus }): React.JSX.Element {
  const tokens = useUiTokens();
  const spec = STATUS_LETTER[status];
  return (
    <Box
      component="span"
      title={spec.word}
      aria-label={spec.word}
      sx={{
        width: uiSize(14),
        flexShrink: 0,
        textAlign: "center",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        fontWeight: 750,
        color: tokens.tones[spec.tone].fg,
      }}
    >
      {spec.letter}
    </Box>
  );
}

function PathText({ path, strong }: { path: string; strong?: boolean | undefined }): React.JSX.Element {
  const tokens = useUiTokens();
  const { dir, name } = splitPath(path);
  // The directory shortens from the left so the file name always stays readable.
  return (
    <Box
      component="span"
      title={path}
      sx={{ display: "flex", minWidth: 0, alignItems: "baseline", fontFamily: UI_FONT_FAMILY.mono }}
    >
      <Box
        component="span"
        sx={{
          minWidth: 0,
          flexShrink: 1,
          overflow: "hidden",
          whiteSpace: "nowrap",
          textOverflow: "ellipsis",
          direction: "rtl",
          textAlign: "left",
          color: tokens.text.muted,
        }}
      >
        <bdi>{dir}</bdi>
      </Box>
      <Box
        component="span"
        sx={{
          flexShrink: 0,
          maxWidth: "100%",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          color: tokens.text.primary,
          fontWeight: strong ? 650 : 500,
        }}
      >
        {name}
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------

export function DesktopCodeReview({
  recipientLabel,
  onStageCitation,
  onNotify,
}: DesktopCodeReviewProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const docScrollRef = useRef<HTMLDivElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  // While a field has focus it owns Esc (and the note ⌘↵): one live cap each (C-05).
  const [filterFocused, setFilterFocused] = useState(false);
  const [noteFocused, setNoteFocused] = useState(false);
  const pendingRef = useRef<string>("");
  /** When the pending prefix (`g` `[` `]` `` ` ``) was armed: Vim `timeoutlen`. */
  const pendingAtRef = useRef(0);

  const [designWidth, setDesignWidth] = useState(900);
  const [designHeight, setDesignHeight] = useState(700);
  const [region, setRegion] = useState<Region>("doc");
  const [owns, setOwns] = useState(false);
  const [navTab, setNavTab] = useState<NavTab>("changes");
  const [navCursor, setNavCursor] = useState(0);
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(
    () => new Set(["crates/cardea-proto/src/error.rs", "crates/cardea-proto/src/compat/allow_legacy.rs"]),
  );
  const [tabs, setTabs] = useState<readonly FileTab[]>([
    { path: REVIEW_CHANGES[0]!.path, preview: false },
    { path: REVIEW_CHANGES[3]!.path, preview: true },
  ]);
  const [activePath, setActivePath] = useState(REVIEW_CHANGES[0]!.path);
  const [closedTabs, setClosedTabs] = useState<readonly string[]>([]);
  const [layout, setLayout] = useState<ReviewDiffLayout>("unified");
  const [wholeFile, setWholeFile] = useState(false);
  const [cursor, setCursor] = useState(1);
  const [visualAnchor, setVisualAnchor] = useState<number | null>(null);
  const [hover, setHover] = useState<ReviewSymbolIndexEntry | null>(null);
  const [hoverPos, setHoverPos] = useState<{ y: number; above: boolean } | null>(null);
  const docBodyRef = useRef<HTMLDivElement | null>(null);
  const [jumps, setJumps] = useState<readonly { path: string; line: number }[]>([]);
  const [composing, setComposing] = useState<{ from: number; to: number } | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [notes, setNotes] = useState<readonly { id: string; path: string; from: number; to: number; text: string }[]>([
    {
      id: "note-1",
      path: REVIEW_CHANGES[0]!.path,
      from: 25,
      to: 25,
      text: "Name the 64 KiB limit once — the edge copies the literal.",
    },
  ]);
  const [problems, setProblems] = useState<readonly ReviewProblem[]>(REVIEW_INITIAL_PROBLEMS);
  const [inspTab, setInspTab] = useState<InspTab>("problems");
  const [inspCursor, setInspCursor] = useState(0);
  const [references, setReferences] = useState<{ symbol: string; refs: readonly ReviewReference[] } | null>(null);
  const [navFolded, setNavFolded] = useState(false);
  const [inspFolded, setInspFolded] = useState(false);
  const [inspForced, setInspForced] = useState(false);
  const [navInset, setNavInset] = useState(false);
  const [check, setCheck] = useState<{ state: "idle" | "running"; result: "passed" | "failed"; summary: string; ago: string }>({
    state: "idle",
    result: REVIEW_CHECK.lastResult,
    summary: REVIEW_CHECK.summary,
    ago: REVIEW_CHECK.lastRunAgo,
  });
  const [delegations, setDelegations] = useState<readonly Delegation[]>([]);
  const [contextMenu, setContextMenu] = useState(false);
  const [compareMenu, setCompareMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [context, setContext] = useState("own");
  const [compare, setCompare] = useState("merge");

  // ---- Width tiers (container measured, converted to design px) ----------
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || DESIGN_ROOT_PX;
      setDesignWidth(el.clientWidth / (rootPx / DESIGN_ROOT_PX));
      setDesignHeight(el.clientHeight / (rootPx / DESIGN_ROOT_PX));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // A font-scale change alone (root `font-size`) may not resize the pane;
    // the design width still changes, so re-measure then too (S-02, L-17).
    const mo = new MutationObserver(measure);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-font-scale"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  const wide = designWidth >= WIDE_PX;
  const navColumn = designWidth >= NAV_COLUMN_PX && !navFolded;
  const compactHeader = designWidth < COMPACT_HEADER_PX;
  const narrowTabs = designWidth < 480;
  // Too short for the Inspector below the code: it folds until asked for (␣VI).
  const shortPane = !wide && designHeight < 480;
  const inspHidden = inspFolded || (shortPane && !inspForced);

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // ---- Derived document --------------------------------------------------
  const activeChange = changeOf(activePath);
  const isSourceTab = !activeChange || wholeFile;
  const rows: DocRow[] = useMemo(() => {
    if (!activeChange || wholeFile) return sourceRows(activePath);
    return layout === "split" ? splitRows(activeChange) : unifiedRows(activeChange);
  }, [activeChange, activePath, layout, wholeFile]);
  const lang = languageOf(activePath);
  const fileProblems = useMemo(
    () => problems.filter((p) => p.path === activePath).sort((a, b) => a.line - b.line),
    [problems, activePath],
  );
  const hunkRows = rows.map((r, i) => (r.kind === "hunk" ? i : -1)).filter((i) => i >= 0);
  const clampCursor = (i: number) => Math.max(0, Math.min(rows.length - 1, i));
  const cursorRow = rows[clampCursor(cursor)];
  const selFrom = visualAnchor === null ? cursor : Math.min(visualAnchor, cursor);
  const selTo = visualAnchor === null ? cursor : Math.max(visualAnchor, cursor);
  const lineOfRow = (r: DocRow | undefined) => r?.newLine ?? r?.oldLine ?? 0;
  const currentHunk = Math.max(0, hunkRows.filter((h) => h <= cursor).length - 1);

  const rowForLine = useCallback(
    (line: number) => {
      const exact = rows.findIndex((r) => r.newLine === line);
      if (exact >= 0) return exact;
      let best = 0;
      rows.forEach((r, i) => {
        if (r.newLine !== undefined && r.newLine <= line) best = i;
      });
      return best;
    },
    [rows],
  );

  // The hover card sits in the document pane (never clipped by the scroller):
  // below the cursor line, or above it when the line is near the bottom.
  useLayoutEffect(() => {
    if (!hover) {
      setHoverPos(null);
      return;
    }
    const body = docBodyRef.current;
    const row = docScrollRef.current?.querySelector<HTMLElement>(`[data-review-row="${String(cursor)}"]`);
    if (!body || !row) return;
    const b = body.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const below = b.bottom - r.bottom;
    setHoverPos(below >= Math.min(200, b.height * 0.45) || r.top - b.top < below ? { y: r.bottom - b.top + 2, above: false } : { y: b.bottom - r.top + 2, above: true });
  }, [hover, cursor]);

  // Keep the cursor row in view.
  useEffect(() => {
    const el = docScrollRef.current?.querySelector<HTMLElement>(`[data-review-row="${String(cursor)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [cursor, activePath, layout]);

  // ---- Navigator rows ----------------------------------------------------
  const navRows: NavRow[] = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const match = (p: string) => !q || p.toLowerCase().includes(q);
    if (navTab === "changes") {
      const files = REVIEW_CHANGES.filter((f) => match(f.path) && (!unreadOnly || !reviewed.has(f.path)));
      const out: NavRow[] = [];
      const dirs = new Map<string, ReviewChangeFile[]>();
      for (const f of files) {
        const { dir } = splitPath(f.path);
        dirs.set(dir, [...(dirs.get(dir) ?? []), f]);
      }
      for (const [dir, list] of dirs) {
        out.push({ id: `d:${dir}`, depth: 0, kind: "dir", label: dir.replace(/\/$/, ""), path: dir });
        if (!collapsedDirs.has(dir))
          for (const f of list)
            out.push({ id: `f:${f.path}`, depth: 1, kind: "file", label: splitPath(f.path).name, path: f.path, change: f });
      }
      return out;
    }
    // Files: a real tree, folders first.
    const paths = REVIEW_FILE_PATHS.filter(match);
    const out: NavRow[] = [];
    const seen = new Set<string>();
    for (const path of paths) {
      const parts = path.split("/");
      let hidden = false;
      for (let depth = 0; depth < parts.length - 1; depth++) {
        const dir = `${parts.slice(0, depth + 1).join("/")}/`;
        if (!seen.has(dir)) {
          seen.add(dir);
          if (!hidden) out.push({ id: `d:${dir}`, depth, kind: "dir", label: parts[depth]!, path: dir });
        }
        if (collapsedDirs.has(dir)) hidden = true;
      }
      if (!hidden)
        out.push({
          id: `f:${path}`,
          depth: parts.length - 1,
          kind: "file",
          label: parts[parts.length - 1]!,
          path,
          change: changeOf(path),
        });
    }
    return out;
  }, [navTab, filter, unreadOnly, reviewed, collapsedDirs]);
  const navRow = navRows[Math.min(navCursor, navRows.length - 1)];

  // ---- Actions -----------------------------------------------------------
  const openFile = useCallback(
    (path: string, opts: { keep?: boolean; line?: number; fromJump?: boolean } = {}) => {
      setTabs((prev) => {
        if (prev.some((t) => t.path === path))
          return prev.map((t) => (t.path === path && opts.keep ? { ...t, preview: false } : t));
        const kept = prev.filter((t) => !t.preview);
        return [...kept, { path, preview: !opts.keep }];
      });
      setActivePath(path);
      setVisualAnchor(null);
      setHover(null);
      setComposing(null);
      setWholeFile(false);
      if (opts.line !== undefined) {
        const target = opts.line;
        requestAnimationFrame(() => setCursor(-target));
      } else setCursor(1);
    },
    [],
  );
  // A negative cursor is a pending "go to line" resolved once rows exist.
  useEffect(() => {
    if (cursor < 0) setCursor(rowForLine(-cursor));
  }, [cursor, rowForLine]);

  const pushJump = () => setJumps((j) => [...j.slice(-30), { path: activePath, line: lineOfRow(cursorRow) }]);

  const changeIndex = REVIEW_CHANGES.findIndex((f) => f.path === activePath);
  const stepFile = (offset: 1 | -1, unreviewedOnly: boolean) => {
    for (let i = changeIndex + offset; i >= 0 && i < REVIEW_CHANGES.length; i += offset) {
      const f = REVIEW_CHANGES[i]!;
      if (unreviewedOnly && reviewed.has(f.path)) continue;
      openFile(f.path);
      return;
    }
    onNotify(unreviewedOnly ? "No more unreviewed files" : offset > 0 ? "Last change" : "First change");
  };

  const markReviewed = (path?: string) => {
    const target = path ?? (region === "nav" && navRow?.kind === "file" ? navRow.path : activePath);
    setReviewed((prev) => {
      const next = new Set(prev);
      if (next.has(target)) next.delete(target);
      else next.add(target);
      onNotify(`${next.has(target) ? "Reviewed" : "Unreviewed"} · ${splitPath(target).name}`);
      return next;
    });
  };

  const selectionCitation = (): string => {
    const from = rows[selFrom];
    const to = rows[selTo];
    const a = lineOfRow(from);
    const b = lineOfRow(to);
    const text = rows
      .slice(selFrom, selTo + 1)
      .filter((r) => r.kind !== "hunk")
      .map((r) => (r.kind === "add" ? `+${r.text}` : r.kind === "delete" ? `-${r.text}` : ` ${r.text}`))
      .join("\n");
    return `${activePath}:${a === b ? `L${String(a)}` : `L${String(a)}-L${String(b)}`} (${REVIEW_CONTEXT.branch})\n\`\`\`${isSourceTab ? lang : "diff"}\n${text}\n\`\`\``;
  };

  const sendToPrompt = (stay: boolean) => {
    // The Inspector lists this file's problems, then the other files' ones:
    // send exactly the row under the cursor.
    const insp = region === "insp" && inspTab === "problems" ? inspList()[inspCursor]?.problem : undefined;
    if (insp) {
      onStageCitation(`${insp.path}:L${String(insp.line)} · ${insp.title} (${insp.origin})\n${insp.body}`);
      onNotify(`Sent problem “${insp.title}” to ${recipientLabel}'s Prompt`);
      return;
    }
    if (region === "nav" && navRow?.kind === "file") {
      onStageCitation(`@${navRow.path}`);
      onNotify(`Sent ${navRow.path} to ${recipientLabel}'s Prompt`);
      return;
    }
    const pending = notes.filter((n) => n.path === activePath);
    if (stay && pending.length) {
      onStageCitation(
        pending.map((n) => `${n.path}:L${String(n.from)}${n.to !== n.from ? `-L${String(n.to)}` : ""}\n> ${n.text}`).join("\n\n"),
      );
      setNotes((all) => all.filter((n) => n.path !== activePath));
      onNotify(`Sent ${String(pending.length)} review note${pending.length > 1 ? "s" : ""} to ${recipientLabel}'s Prompt`);
      return;
    }
    onStageCitation(selectionCitation());
    onNotify(`${stay ? "Collected" : "Sent"} ${activePath.split("/").pop()}:${String(lineOfRow(rows[selFrom]))} → ${recipientLabel}'s Prompt`);
    setVisualAnchor(null);
  };

  const symbolAtCursor = (): ReviewSymbolIndexEntry | undefined => {
    const text = cursorRow?.text ?? "";
    return [...REVIEW_SYMBOLS].sort((a, b) => b.name.length - a.name.length).find((s) => text.includes(s.name));
  };

  const navigate = (to: "definition" | "declaration" | "typeDefinition" | "implementation" | "references") => {
    const sym = symbolAtCursor();
    if (!sym) {
      onNotify(`No symbol under the cursor at L${String(lineOfRow(cursorRow))}`);
      return;
    }
    if (to === "references") {
      setReferences({ symbol: sym.name, refs: sym.references });
      setInspTab("references");
      setInspCursor(0);
      setInspFolded(false);
      setInspForced(true);
      onNotify(`${String(sym.references.length)} references to ${sym.name}`);
      return;
    }
    const target =
      to === "typeDefinition" ? sym.typeDefinition : to === "implementation" ? sym.implementation : sym.definition;
    if (!target) {
      onNotify(`No ${to === "typeDefinition" ? "type definition" : "implementation"} for ${sym.name}`);
      return;
    }
    pushJump();
    // A jump keeps the file it left as a tab.
    setTabs((prev) => prev.map((t) => (t.path === activePath ? { ...t, preview: false } : t)));
    openFile(target.path, { line: target.line });
    onNotify(`${to === "definition" ? "Definition" : to === "declaration" ? "Declaration" : to === "typeDefinition" ? "Type definition" : "Implementation"} · ${splitPath(target.path).name}:${String(target.line)}`);
  };

  const closeTab = (path = activePath) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.path === path);
      const next = prev.filter((t) => t.path !== path);
      if (path === activePath) {
        const fallback = next[Math.max(0, idx - 1)];
        if (fallback) setActivePath(fallback.path);
      }
      return next.length ? next : prev;
    });
    setClosedTabs((c) => [...c, path]);
  };
  const keepTab = () => {
    setTabs((prev) => prev.map((t) => (t.path === activePath ? { ...t, preview: false } : t)));
    onNotify(`Kept ${splitPath(activePath).name} as a tab`);
  };
  const stepTab = (offset: number) => {
    const idx = tabs.findIndex((t) => t.path === activePath);
    const next = tabs[(idx + offset + tabs.length) % tabs.length];
    if (next) switchTab(next.path);
  };
  /** Switching file tabs drops every per-file transient (selection, hover, note). */
  const switchTab = (path: string) => {
    setActivePath(path);
    setCursor(1);
    setVisualAnchor(null);
    setHover(null);
    setComposing(null);
    setNoteDraft("");
  };
  /** Closing the note composer clears its draft and gives the keys back. */
  const closeComposer = () => {
    setComposing(null);
    setNoteDraft("");
    rootRef.current?.focus({ preventScroll: true });
  };

  const runCheck = () => {
    if (check.state === "running") return;
    setCheck((c) => ({ ...c, state: "running" }));
    onNotify(`Running ${REVIEW_CHECK.command}`);
    window.setTimeout(() => {
      setCheck({ state: "idle", result: "passed", summary: "12 passed · 0 failed", ago: "just now" });
      setProblems((p) => p.filter((x) => x.source !== "check"));
      onNotify("worker-tests passed · 12 passed in 1.42s");
    }, 1800);
  };

  const delegate = (kind: "explain" | "review") => {
    const scope =
      visualAnchor !== null || kind === "explain"
        ? `${splitPath(activePath).name}:${String(lineOfRow(rows[selFrom]))}–${String(lineOfRow(rows[selTo]))}`
        : splitPath(region === "nav" && navRow?.kind === "file" ? navRow.path : activePath).name;
    const id = `${kind}-${String(Date.now())}`;
    setDelegations((d) => [...d, { id, kind, scope, state: "running" }]);
    onNotify(
      kind === "explain"
        ? `Explain in a fork · Fork #2 answers about ${scope}`
        : `Review in a fork · managed review of ${scope} (task cardea-v3-review, base ${REVIEW_CONTEXT.revision.slice(0, 8)})`,
    );
    window.setTimeout(
      () => {
        setDelegations((d) => d.map((x) => (x.id === id ? { ...x, state: "done" } : x)));
        if (kind === "review") {
          setProblems((p) => (p.some((x) => x.key === REVIEW_FORK_FINDING.key) ? p : [...p, REVIEW_FORK_FINDING]));
          onNotify("Review call completed · request changes · 1 medium finding added to Problems");
        } else onNotify("Explain answered in Fork #2 · ␣⇥ returns here");
      },
      kind === "review" ? 2600 : 1600,
    );
  };

  const stepProblem = (offset: 1 | -1) => {
    const line = lineOfRow(cursorRow);
    const target = offset > 0 ? fileProblems.find((p) => p.line > line) : [...fileProblems].reverse().find((p) => p.line < line);
    if (!target) {
      onNotify(fileProblems.length ? (offset > 0 ? "Last problem in this file" : "First problem in this file") : "No problems in this file");
      return;
    }
    setCursor(rowForLine(target.line));
    setInspTab("problems");
    setInspCursor(fileProblems.indexOf(target));
  };

  const saveNote = (text: string) => {
    if (!composing || !text.trim()) return;
    const from = lineOfRow(rows[composing.from]);
    const to = lineOfRow(rows[composing.to]);
    setNotes((n) => [...n, { id: `note-${String(Date.now())}`, path: activePath, from, to, text: text.trim() }]);
    setComposing(null);
    setNoteDraft("");
    setVisualAnchor(null);
    rootRef.current?.focus({ preventScroll: true });
  };

  const toggleInspector = () => {
    if (inspHidden) {
      setInspFolded(false);
      setInspForced(true);
    } else {
      setInspFolded(true);
      setInspForced(false);
    }
  };

  const focusRegion = (next: Region) => {
    if (next === "nav" && !navColumn) setNavInset(true);
    if (next === "insp") {
      setInspFolded(false);
      setInspForced(true);
    }
    setRegion(next);
    rootRef.current?.focus({ preventScroll: true });
  };

  // ---- ␣V group from the cockpit leader ------------------------------------
  const leaderRef = useRef<(key: string) => void>(() => undefined);
  leaderRef.current = (key: string) => {
    const k = key.toLowerCase();
    if (k === "v") focusRegion("doc");
    else if (k === "c" || k === "f") {
      setNavTab(k === "c" ? "changes" : "files");
      setNavFolded(false);
      focusRegion("nav");
    } else if (k === "d") {
      setLayout((l) => (l === "unified" ? "split" : "unified"));
      onNotify(`Diff layout · ${layout === "unified" ? "split" : "unified"}`);
    } else if (k === "z") setWholeFile((w) => !w);
    else if (k === "m") markReviewed();
    else if (k === "u") setUnreadOnly((u) => !u);
    else if (k === "s") sendToPrompt(true);
    else if (k === "e") delegate("explain");
    else if (k === "r") delegate("review");
    else if (k === "k") runCheck();
    else if (k === "o") {
      setInspTab("outline");
      focusRegion("insp");
    // FOCUS.md Review group: `]` folds the Inspector (`I` opens it inset when
    // narrow), `[` folds the Navigator (C-07).
    } else if (k === "]" || k === "i") toggleInspector();
    else if (k === "[") setNavFolded((f) => !f);
    else if (k === "q") closeTab();
    else if (k === "p") keepTab();
    else if (k === "x") setContextMenu(true);
    else if (k === "a") setCompareMenu(true);
    else if (k === ",") onNotify("Review settings · code size, wrap, whitespace, context lines");
  };
  useEffect(() => {
    const handler = (e: Event) => leaderRef.current((e as CustomEvent<{ key: string }>).detail.key);
    window.addEventListener(REVIEW_LEADER_EVENT, handler);
    return () => window.removeEventListener(REVIEW_LEADER_EVENT, handler);
  }, []);

  // The work stage holds a bare `[`/`]` for its Agents `[g`/`]g` chord and
  // replays it on `window` when the next key is not `g`. While Review owns
  // focus, route the replayed bracket back to the focused element so `]c`,
  // `[f`, `]d`, `]u` and the list tab keys keep working (FOCUS.md: an owned
  // Vim context keeps its keys).
  useEffect(() => {
    const onReplay = (e: KeyboardEvent) => {
      if (e.target !== window || (e.key !== "[" && e.key !== "]")) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || !rootRef.current?.contains(active)) return;
      if (active.tagName === "INPUT" || active.tagName === "TEXTAREA") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      active.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, bubbles: true, cancelable: true }));
    };
    window.addEventListener("keydown", onReplay, true);
    return () => window.removeEventListener("keydown", onReplay, true);
  }, []);

  // ---- Keys ------------------------------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || isLeaderArmed()) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") {
      if (target === filterRef.current && (e.key === "Escape" || e.key === "Enter" || e.key === "ArrowDown")) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape" && !filter) setFilterOpen(false);
        if (e.key === "Escape" && filter) setFilter("");
        // No match leaves the cursor on the first row, never on -1.
        setNavCursor(Math.max(0, navRows.findIndex((r) => r.kind === "file")));
        rootRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (e.key === " " || e.metaKey || e.altKey) return;
    // Region motion inside Review; the outer edges fall through to the cockpit.
    // Ctrl-H/L move across columns; with the Inspector stacked below the
    // Document (narrow), Ctrl-J/K move down to it and back up.
    const stackedInsp = !wide && !inspHidden;
    if (e.ctrlKey && (e.key === "h" || e.key === "l" || (stackedInsp && (e.key === "j" || e.key === "k")))) {
      let next: Region | undefined;
      if (e.key === "j" || e.key === "k") next = e.key === "j" ? (region === "doc" ? "insp" : undefined) : region === "insp" ? "doc" : undefined;
      else {
        const order: Region[] = [
          ...(navColumn || navInset ? (["nav"] as const) : []),
          "doc",
          ...(inspHidden || stackedInsp ? [] : (["insp"] as const)),
        ];
        const at = order.indexOf(region === "insp" && stackedInsp ? "doc" : region);
        next = order[at + (e.key === "l" ? 1 : -1)];
      }
      if (next) {
        e.preventDefault();
        e.stopPropagation();
        focusRegion(next);
      }
      return;
    }
    // Every other Ctrl chord belongs to the browser / cockpit (R3-02): only the
    // declared Vim overrides (`INTENTIONAL_CHROME_VIM_OVERRIDES`) Ctrl-D/U page
    // the buffer; wide Ctrl-J/K fall through to the cockpit's window motion.
    if (e.ctrlKey && e.key !== "d" && e.key !== "u") return;
    // A lone modifier (Shift on the way to `gT` / `G`) is never a stroke (K-09).
    if (isBareModifierKey(e.key)) return;
    const prefix = Date.now() - pendingAtRef.current < TIMEOUTLEN_MS ? pendingRef.current : "";
    pendingRef.current = "";
    const arm = (p: string) => {
      pendingRef.current = p;
      pendingAtRef.current = Date.now();
    };
    const k = e.key;
    let handled = true;
    // Half a page in real (scaled) rows: measure a row instead of assuming 22 px.
    const rowPx = docScrollRef.current?.querySelector<HTMLElement>("[data-review-row]")?.offsetHeight || 22;
    const half = Math.max(4, Math.floor((docScrollRef.current?.clientHeight ?? 400) / 2 / rowPx));

    if (k === "Escape") {
      if (e.shiftKey) handled = false; // ⇧Esc is Chrome's Task Manager.
      else if (hover) setHover(null);
      else if (navInset) setNavInset(false);
      else if (visualAnchor !== null) setVisualAnchor(null);
      else if (references && region === "insp") setReferences(null);
      // Nothing of Review's own to close: Esc stays with the cockpit (Peek
      // collapse, pending leader) instead of being swallowed (L-17).
      else handled = false;
    } else if (region === "nav") {
      // An empty list (a filter with no match) keeps the cursor at 0, never -1 (L-17).
      const lastNav = Math.max(0, navRows.length - 1);
      if (prefix === "g") {
        // `gg`; any other continuation is consumed (FOCUS.md "Sequential chords").
        if (k === "g") setNavCursor(0);
      } else if (k === "j" || k === "ArrowDown") setNavCursor((c) => Math.min(lastNav, c + 1));
      else if (k === "k" || k === "ArrowUp") setNavCursor((c) => Math.max(0, c - 1));
      else if (k === "g") arm("g");
      else if (k === "G") setNavCursor(lastNav);
      else if (k === "d" && e.ctrlKey) setNavCursor((c) => Math.min(lastNav, c + 8));
      else if (k === "u" && e.ctrlKey) setNavCursor((c) => Math.max(0, c - 8));
      else if (k === "/") {
        setFilterOpen(true);
        requestAnimationFrame(() => filterRef.current?.focus());
      } else if (k === "[" || k === "]") setNavTab((t) => (t === "changes" ? "files" : "changes"));
      else if ((k === "Enter" || k === "l" || k === "L") && navRow) {
        if (navRow.kind === "dir")
          setCollapsedDirs((s) => {
            const n = new Set(s);
            n.delete(navRow.path);
            return n;
          });
        else {
          openFile(navRow.path);
          if (navInset) setNavInset(false);
          setRegion("doc");
        }
      } else if ((k === "h" || k === "H") && navRow) {
        if (navRow.kind === "dir" && !collapsedDirs.has(navRow.path))
          setCollapsedDirs((s) => new Set(s).add(navRow.path));
        else if (navRow.kind === "file") {
          const parent = navRows.slice(0, navCursor).findLastIndex((r) => r.kind === "dir" && r.depth < navRow.depth);
          if (parent >= 0) setNavCursor(parent);
        } else if (navInset) setNavInset(false);
      } else handled = false;
    } else if (region === "insp") {
      const list = inspList();
      if (k === "j" || k === "ArrowDown") setInspCursor((c) => Math.max(0, Math.min(list.length - 1, c + 1)));
      else if (k === "k" || k === "ArrowUp") setInspCursor((c) => Math.max(0, c - 1));
      else if (k === "[" || k === "]") {
        const order = inspTabs();
        const at = order.indexOf(inspTab);
        setInspTab(order[(at + (k === "]" ? 1 : -1) + order.length) % order.length]!);
        setInspCursor(0);
      } else if (k === "Enter" || k === "l") {
        const item = list[inspCursor];
        if (item) {
          if (item.path !== activePath) openFile(item.path, { line: item.line });
          else setCursor(rowForLine(item.line));
          setRegion("doc");
        }
      } else handled = false;
    } else {
      // Document: read-only Vim buffer additions.
      if (prefix === "]" || prefix === "[") {
        const off = prefix === "]" ? 1 : -1;
        if (k === "c") {
          const next = off > 0 ? hunkRows.find((h) => h > cursor) : [...hunkRows].reverse().find((h) => h < cursor);
          if (next !== undefined) setCursor(next + 1 < rows.length ? next + 1 : next);
          else onNotify(off > 0 ? "Last hunk · ]f next file" : "First hunk");
        } else if (k === "f") stepFile(off, false);
        else if (k === "u") stepFile(off, true);
        else if (k === "d") stepProblem(off);
        // Unknown continuations are consumed, never replayed (K-09).
      } else if (prefix === "g") {
        if (k === "g") setCursor(0);
        else if (k === "t") stepTab(1);
        else if (k === "T") stepTab(-1);
        else if (k === "d") navigate("definition");
        else if (k === "D") navigate("declaration");
        else if (k === "y") navigate("typeDefinition");
        else if (k === "I") navigate("implementation");
        else if (k === "r") navigate("references");
        else if (k === "O") {
          setInspTab("outline");
          focusRegion("insp");
        }
        // Unknown continuations are consumed (K-09).
      } else if (prefix === "`" && k !== "`") {
        // `` ` `` waits for its second backtick; anything else is consumed.
      } else if (k === "]" || k === "[" || k === "g") arm(k);
      else if (k === "j" || k === "ArrowDown") setCursor((c) => clampCursor(c + 1));
      else if (k === "k" || k === "ArrowUp") setCursor((c) => clampCursor(c - 1));
      else if (k === "G") setCursor(Math.max(0, rows.length - 1));
      else if (k === "d" && e.ctrlKey) setCursor((c) => clampCursor(c + half));
      else if (k === "u" && e.ctrlKey) setCursor((c) => clampCursor(c - half));
      else if (k === "`" && prefix !== "`") arm("`");
      // Vim's `` jumps back — not ⌃O, which is Chrome's Open File (L81).
      else if (k === "`" && prefix === "`") {
        const last = jumps[jumps.length - 1];
        if (last) {
          setJumps((j) => j.slice(0, -1));
          openFile(last.path, { line: last.line });
        } else onNotify("Jump list is empty");
      } else if (k === "V" || k === "v") setVisualAnchor((a) => (a === null ? cursor : null));
      else if (k === "K") setHover((h) => (h ? null : symbolAtCursor() ?? null));
      else if (k === "c") {
        setComposing({ from: selFrom, to: selTo });
        requestAnimationFrame(() => noteRef.current?.focus());
      } else if (k === "Enter") sendToPrompt(false);
      else if (k === "i" || k === "a" || k === "o" || k === "A" || k === "I") onNotify("E21: Read-only buffer · Review never edits");
      else handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // ---- Inspector data ------------------------------------------------------
  type InspItem = { key: string; path: string; line: number; label: string; meta: string; problem?: ReviewProblem | undefined };
  function inspTabs(): InspTab[] {
    return ["outline", "hunks", "problems", "details", ...(references ? (["references"] as const) : [])];
  }
  function inspList(): InspItem[] {
    if (inspTab === "outline")
      return outlineOf(activePath).map((s) => ({ key: s.name, path: activePath, line: s.line, label: s.name, meta: s.kind }));
    if (inspTab === "hunks")
      return (activeChange?.patch.hunks ?? []).map((h, i) => {
        const adds = h.lines.filter((l) => l.kind === "add").length;
        const dels = h.lines.filter((l) => l.kind === "delete").length;
        return { key: `h${String(i)}`, path: activePath, line: h.newStart, label: h.header.replace(/^@@[^@]*@@\s?/, "") || h.header, meta: `+${String(adds)} −${String(dels)}` };
      });
    if (inspTab === "problems")
      return [...fileProblems, ...problems.filter((p) => p.path !== activePath)].map((p) => ({
        key: p.key,
        path: p.path,
        line: p.line,
        label: p.title,
        meta: `${splitPath(p.path).name}:${String(p.line)}`,
        problem: p,
      }));
    if (inspTab === "references" && references)
      return references.refs.map((r, i) => ({ key: `r${String(i)}`, path: r.path, line: r.line, label: r.preview, meta: `${splitPath(r.path).name}:${String(r.line)}` }));
    return [];
  }

  // ---- Render helpers ----------------------------------------------------
  const tabItems: TabStripItem[] = tabs.map((t) => {
    const change = changeOf(t.path);
    return {
      id: t.path,
      label: splitPath(t.path).name,
      preview: t.preview,
      badge: problems.filter((p) => p.path === t.path).length ? String(problems.filter((p) => p.path === t.path).length) : undefined,
      badgeTone: "warning",
      statusTone: change ? STATUS_LETTER[change.status].tone : undefined,
    };
  });

  const reviewedCount = REVIEW_CHANGES.filter((f) => reviewed.has(f.path)).length;
  const runningDelegation = delegations.find((d) => d.state === "running");

  const regionSx = (r: Region) => ({
    outline: owns && region === r ? `1px solid ${tokens.border.focus}` : "1px solid transparent",
    outlineOffset: "-1px",
  });

  const header = (
    <Box
      data-ui-review-header=""
      sx={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        rowGap: uiSize(4),
        gap: uiSize(6),
        px: uiSize(8),
        minHeight: uiSize(34),
        py: uiSize(4),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        minWidth: 0,
      }}
    >
      <ChoiceMenu
        label="What to review"
        chord="␣VX"
        value={context}
        open={contextMenu}
        onOpenChange={setContextMenu}
        onChange={(next) => {
          setContext(next);
          onNotify(`Review context · ${next === "own" ? "this session's worktree" : next}`);
        }}
        tone="accent"
        options={[
          { id: "own", title: "This session's worktree", short: REVIEW_CONTEXT.branch, detail: REVIEW_CONTEXT.root, icon: <AccountTreeOutlined fontSize="inherit" />, key: "W" },
          { id: "checkout", title: "Project checkout", short: "cardea · main", detail: "/home/draven/columbus/projects/cardea", icon: <FolderOutlined fontSize="inherit" />, key: "P" },
          { id: "linked", title: "Linked session · apns-retry-jitter", short: "apns-retry-jitter", detail: "worktrees/cardea/feat/apns-retry-jitter", icon: <CallSplitOutlined fontSize="inherit" />, key: "L" },
        ]}
      />
      {!compactHeader ? (
        <ChoiceMenu
          label="Compare against"
          chord="␣VA"
          value={compare}
          open={compareMenu}
          onOpenChange={setCompareMenu}
          onChange={setCompare}
          options={[
            { id: "uncommitted", title: "Uncommitted", short: "Uncommitted", icon: <DifferenceOutlined fontSize="inherit" /> },
            { id: "merge", title: "Ready to merge · vs origin/main", short: "vs main", icon: <CompareArrowsOutlined fontSize="inherit" /> },
            { id: "unpushed", title: "Not pushed", short: "Not pushed", icon: <LowPriorityOutlined fontSize="inherit" /> },
            { id: "session", title: "This session's changes", short: "Session", icon: <RateReviewOutlined fontSize="inherit" /> },
          ]}
        />
      ) : null}
      <Box sx={{ flex: 1, minWidth: uiSize(4) }} />
      <ChromeAction
        label={layout === "unified" ? "Split diff" : "Unified diff"}
        icon={layout === "unified" ? <VerticalSplitOutlined fontSize="inherit" /> : <ViewAgendaOutlined fontSize="inherit" />}
        shortcut="␣VD"
        active={layout === "split"}
        onClick={() => leaderRef.current("d")}
      />
      <ChromeAction
        label={reviewed.has(activePath) ? "Mark unreviewed" : "Mark reviewed"}
        icon={reviewed.has(activePath) ? <CheckCircleOutlined fontSize="inherit" /> : <RadioButtonUncheckedOutlined fontSize="inherit" />}
        shortcut="␣VM"
        active={reviewed.has(activePath)}
        text={`${String(reviewedCount)}/${String(REVIEW_CHANGES.length)}`}
        onClick={() => markReviewed(activePath)}
      />
      {!compactHeader ? (
        <>
          <ChromeAction
            label="Unreviewed only"
            icon={<FilterListOutlined fontSize="inherit" />}
            shortcut="␣VU"
            active={unreadOnly}
            onClick={() => setUnreadOnly((u) => !u)}
          />
          <ChromeAction
            label="Explain in a fork"
            icon={<HelpOutlineOutlined fontSize="inherit" />}
            shortcut="␣VE"
            onClick={() => delegate("explain")}
          />
          <ChromeAction
            label="Review in a fork (managed review call)"
            icon={<GavelOutlined fontSize="inherit" />}
            shortcut="␣VR"
            active={runningDelegation?.kind === "review"}
            onClick={() => delegate("review")}
          />
          {/* While the Inspector shows, its own × folds it and carries ␣V]
              (one cap per key, C-07); the bar offers it back once folded. */}
          {inspHidden ? (
            <ChromeAction
              label="Show Inspector"
              icon={<ViewSidebarOutlined fontSize="inherit" sx={{ transform: wide ? "scaleX(-1)" : "rotate(90deg)" }} />}
              shortcut="␣V]"
              onClick={toggleInspector}
            />
          ) : null}
        </>
      ) : (
        <ChoiceMenu
          label="More Review actions"
          chord="␣V"
          open={moreMenu}
          onOpenChange={setMoreMenu}
          triggerIcon={<MoreHorizOutlined fontSize="inherit" />}
          align="end"
          onChange={(id) => leaderRef.current(id)}
          options={[
            { id: "a", title: "Compare against…", icon: <CompareArrowsOutlined fontSize="inherit" />, key: "A" },
            { id: "u", title: unreadOnly ? "Show all changes" : "Unreviewed only", icon: <FilterListOutlined fontSize="inherit" />, key: "U" },
            { id: "e", title: "Explain in a fork", icon: <HelpOutlineOutlined fontSize="inherit" />, key: "E" },
            { id: "r", title: "Review in a fork", icon: <GavelOutlined fontSize="inherit" />, key: "R" },
            { id: "]", title: inspHidden ? "Show Inspector" : "Fold Inspector", icon: <ViewSidebarOutlined fontSize="inherit" />, key: "]" },
            { id: "[", title: navFolded ? "Show Navigator" : "Fold Navigator", icon: <FolderOpenOutlined fontSize="inherit" />, key: "[" },
          ]}
        />
      )}
    </Box>
  );

  const navigator = (
    <Box
      data-ui-review-navigator=""
      onMouseDown={() => setRegion("nav")}
      sx={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        height: "100%",
        bgcolor: tokens.surface.subtle,
        ...regionSx("nav"),
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4), px: uiSize(6), py: uiSize(5), borderBottom: `1px solid ${tokens.border.subtle}` }}>
        {(["changes", "files"] as const).map((t) => (
          <ButtonBase
            key={t}
            onClick={() => {
              setNavTab(t);
              setNavCursor(0);
            }}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(4),
              height: uiSize(24),
              px: uiSize(6),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              fontSize: UI_TYPE.sm,
              fontWeight: 650,
              whiteSpace: "nowrap",
              flexShrink: 0,
              color: navTab === t ? tokens.text.primary : tokens.text.muted,
              bgcolor: navTab === t ? tokens.surface.selected : "transparent",
            }}
          >
            {t === "changes" ? `Changes ${String(REVIEW_CHANGES.length)}` : "Files"}
            <Keycap keys={t === "changes" ? "␣VC" : "␣VF"} size="xs" />
          </ButtonBase>
        ))}
        <Box sx={{ flex: 1 }} />
        {navInset ? <CloseAction subject="Navigator" onClick={() => setNavInset(false)} /> : null}
        <ChromeAction
          label="Filter files"
          icon={<FilterListOutlined fontSize="inherit" />}
          shortcut="/"
          active={filterOpen || Boolean(filter)}
          onClick={() => {
            setRegion("nav");
            setFilterOpen(true);
            requestAnimationFrame(() => filterRef.current?.focus());
          }}
        />
      </Box>
      {filterOpen || filter ? (
        <KeyClaim keys={["Esc"]} active={filterFocused}>
        <Box sx={{ px: uiSize(6), py: uiSize(4), borderBottom: `1px solid ${tokens.border.subtle}` }}>
          <InputBase
            inputRef={filterRef}
            onFocus={() => setFilterFocused(true)}
            onBlur={() => setFilterFocused(false)}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setNavCursor(0);
            }}
            placeholder="Filter paths…"
            inputProps={{ "aria-label": "Filter changed files", "data-desktop-vim": "off" }}
            endAdornment={<Keycap keys="Esc" size="xs" state={filterFocused ? "available" : "inactive"} />}
            sx={{
              width: "100%",
              height: uiSize(26),
              px: uiSize(6),
              fontSize: UI_TYPE.md,
              fontFamily: UI_FONT_FAMILY.mono,
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.strong}`,
            }}
          />
        </Box>
        </KeyClaim>
      ) : null}
      <Box role="tree" aria-label="Changed files" sx={{ flex: 1, minHeight: 0, overflowY: "auto", py: uiSize(4) }}>
        {navRows.length === 0 ? (
          <Text role="caption" tone="muted" sx={{ px: uiSize(10), py: uiSize(8) }}>
            {unreadOnly ? (
              <>
                Every change is reviewed · <Keycap keys="␣VU" size="xs" /> shows all
              </>
            ) : (
              `No path matches “${filter}”`
            )}
          </Text>
        ) : null}
        {navRows.map((row, i) => {
          const isCursor = i === navCursor && region === "nav";
          const isOpen = row.kind === "file" && row.path === activePath;
          const fileProblemCount = problems.filter((p) => p.path === row.path).length;
          const worst = problems.filter((p) => p.path === row.path).map((p) => SEVERITY_TONE[p.severity]);
          return (
            <ButtonBase
              key={row.id}
              role="treeitem"
              aria-selected={isOpen}
              aria-level={row.depth + 1}
              {...(row.kind === "dir" ? { "aria-expanded": !collapsedDirs.has(row.path) } : {})}
              data-desktop-item={isCursor ? "cursor" : undefined}
              onClick={() => {
                setNavCursor(i);
                setRegion("nav");
                if (row.kind === "dir")
                  setCollapsedDirs((s) => {
                    const n = new Set(s);
                    if (n.has(row.path)) n.delete(row.path);
                    else n.add(row.path);
                    return n;
                  });
                else openFile(row.path);
              }}
              onDoubleClick={() => row.kind === "file" && openFile(row.path, { keep: true })}
              sx={{
                display: "flex",
                width: "100%",
                justifyContent: "flex-start",
                alignItems: "center",
                gap: uiSize(4),
                minHeight: uiSize(26),
                pl: uiSize(6 + row.depth * 12),
                pr: uiSize(6),
                fontSize: UI_TYPE.md,
                textAlign: "left",
                bgcolor: isOpen && isCursor ? tokens.accent.focusFill : isOpen ? tokens.accent.softBg : isCursor ? tokens.surface.selected : "transparent",
                "&:hover": { bgcolor: isOpen ? tokens.accent.softBg : tokens.surface.hover },
              }}
            >
              {row.kind === "dir" ? (
                <>
                  {collapsedDirs.has(row.path) ? (
                    <ChevronRightOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
                  ) : (
                    <ExpandMoreOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
                  )}
                  <Box
                    component="span"
                    title={row.path}
                    sx={{
                      minWidth: 0,
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      direction: navTab === "changes" ? "rtl" : "ltr",
                      textAlign: "left",
                      fontFamily: UI_FONT_FAMILY.mono,
                      fontSize: UI_TYPE.sm,
                      color: tokens.text.secondary,
                    }}
                  >
                    <bdi>{row.label}</bdi>
                  </Box>
                </>
              ) : (
                <>
                  {row.change ? <StatusLetter status={row.change.status} /> : <Box sx={{ width: uiSize(14), flexShrink: 0 }} />}
                  <Box
                    component="span"
                    title={row.path}
                    sx={{
                      minWidth: 0,
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontFamily: UI_FONT_FAMILY.mono,
                      color: row.change?.status === "deleted" ? tokens.text.muted : tokens.text.primary,
                      textDecoration: row.change?.status === "deleted" ? "line-through" : undefined,
                      fontWeight: isOpen ? 650 : 500,
                    }}
                  >
                    {row.label}
                  </Box>
                  {fileProblemCount ? (
                    <MicroBadge
                      id={`p-${row.path}`}
                      label={`${String(fileProblemCount)} problem${fileProblemCount > 1 ? "s" : ""}`}
                      count={fileProblemCount}
                      tone={worst.includes("error") ? "error" : worst.includes("warning") ? "warning" : "info"}
                      icon={
                        worst.includes("error") ? (
                          <ErrorOutlineOutlined fontSize="inherit" />
                        ) : worst.includes("warning") ? (
                          <WarningAmberOutlined fontSize="inherit" />
                        ) : (
                          <InfoOutlined fontSize="inherit" />
                        )
                      }
                    />
                  ) : null}
                  {row.change ? (
                    <Box component="span" sx={{ flexShrink: 0, fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.xs, display: "inline-flex", gap: uiSize(3) }}>
                      <Box component="span" sx={{ color: tokens.diff.added.fg }}>{`+${String(row.change.additions)}`}</Box>
                      <Box component="span" sx={{ color: tokens.diff.removed.fg }}>{`−${String(row.change.deletions)}`}</Box>
                    </Box>
                  ) : null}
                  {row.change ? (
                    reviewed.has(row.path) ? (
                      <Box component="span" title="Reviewed" sx={{ display: "inline-flex", color: tokens.tones.success.fg, flexShrink: 0 }}>
                        <CheckCircleOutlined sx={{ fontSize: uiSize(13) }} />
                      </Box>
                    ) : (
                      <Box component="span" title="Not reviewed" sx={{ display: "inline-flex", color: tokens.text.muted, flexShrink: 0 }}>
                        <RadioButtonUncheckedOutlined sx={{ fontSize: uiSize(13) }} />
                      </Box>
                    )
                  ) : null}
                  {isCursor ? <Keycap keys="↵" size="xs" /> : null}
                </>
              )}
            </ButtonBase>
          );
        })}
      </Box>
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: uiSize(6),
          px: uiSize(8),
          py: uiSize(4),
          borderTop: `1px solid ${tokens.border.subtle}`,
          color: tokens.text.muted,
          fontSize: UI_TYPE.xs,
        }}
      >
        <span>{`${String(reviewedCount)}/${String(REVIEW_CHANGES.length)} reviewed`}</span>
        {unreadOnly ? <span>· unreviewed only</span> : null}
        <Box sx={{ flex: 1 }} />
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}>
          <Keycap keys="[ ]" size="xs" state={region === "nav" ? "available" : "inactive"} /> tab
        </Box>
      </Box>
    </Box>
  );

  const renderGutter = (label: string | number | undefined, kind: RowKind) => (
    <Box
      component="span"
      sx={{
        width: uiSize(34),
        flexShrink: 0,
        textAlign: "right",
        pr: uiSize(6),
        color: kind === "add" ? tokens.diff.added.fg : kind === "delete" ? tokens.diff.removed.fg : tokens.text.muted,
        opacity: label === undefined || label === "" ? 0 : 0.75,
        userSelect: "none",
      }}
    >
      {label ?? ""}
    </Box>
  );
  const rowBg = (kind: RowKind) =>
    kind === "add" ? tokens.diff.added.bg : kind === "delete" ? tokens.diff.removed.bg : kind === "hunk" ? tokens.diff.modified.bg : "transparent";
  const sign = (kind: RowKind) => (kind === "add" ? "+" : kind === "delete" ? "−" : " ");

  const problemCard = (p: ReviewProblem) => {
    const tone = SEVERITY_TONE[p.severity];
    const focused = region === "insp" && inspTab === "problems" && inspList()[inspCursor]?.key === p.key;
    return (
      <Box
        key={p.key}
        data-review-problem={p.key}
        sx={{
          mx: uiSize(8),
          ml: uiSize(layout === "split" ? 8 : 48),
          my: uiSize(4),
          px: uiSize(10),
          py: uiSize(6),
          display: "flex",
          gap: uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.tones[tone].bg,
          border: `1px solid ${focused ? tokens.border.focusItem : tokens.tones[tone].border}`,
          fontFamily: UI_FONT_FAMILY.ui,
          whiteSpace: "normal",
          maxWidth: uiSize(720),
        }}
      >
        <FirstLineGlyph linePx={12.5} lineHeight={1.45}>
          <SeverityGlyph severity={p.severity} />
        </FirstLineGlyph>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(8), flexWrap: "wrap" }}>
            <Text role="body" weight={650} sx={{ fontSize: UI_TYPE.base, lineHeight: 1.45 }}>
              {p.title}
            </Text>
            <Text role="micro" tone="muted">{`${p.severity} · ${p.origin}`}</Text>
          </Box>
          <Text as="div" role="caption" tone="secondary" sx={{ whiteSpace: "pre-wrap", fontFamily: p.source === "check" ? UI_FONT_FAMILY.mono : undefined }}>
            {p.body}
          </Text>
        </Box>
        <Box sx={{ alignSelf: "center", flexShrink: 0 }}>
          {/* ␣VS sends this problem only while it is the Inspector's cursor row. */}
          {(() => {
            const sendProblem = () => {
              onStageCitation(`${p.path}:L${String(p.line)} · ${p.title} (${p.origin})\n${p.body}`);
              onNotify(`Sent problem “${p.title}” to ${recipientLabel}'s Prompt`);
            };
            return focused ? (
              <ChromeAction label="Send this problem to the Prompt" icon={<SendOutlined fontSize="inherit" />} shortcut="␣VS" onClick={sendProblem} />
            ) : (
              <Action variant="ghost" iconOnly ariaLabel="Send this problem to the Prompt" icon={<SendOutlined fontSize="inherit" />} onClick={sendProblem} />
            );
          })()}
        </Box>
      </Box>
    );
  };

  const noteCard = (n: (typeof notes)[number]) => (
    <Box
      key={n.id}
      sx={{
        mx: uiSize(8),
        ml: uiSize(layout === "split" ? 8 : 48),
        my: uiSize(4),
        px: uiSize(10),
        py: uiSize(6),
        display: "flex",
        gap: uiSize(8),
        alignItems: "flex-start",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.accent.softBg,
        border: `1px solid ${tokens.accent.softBorder}`,
        fontFamily: UI_FONT_FAMILY.ui,
        whiteSpace: "normal",
        maxWidth: uiSize(720),
      }}
    >
      <FirstLineGlyph linePx={12.5} lineHeight={1.45}>
        <RateReviewOutlined sx={{ fontSize: uiSize(13), color: tokens.accent.fg }} />
      </FirstLineGlyph>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Text as="div" role="micro" tone="muted">{`Your note · L${String(n.from)}${n.to !== n.from ? `–L${String(n.to)}` : ""} · staged, not sent`}</Text>
        <Text as="div" role="body" sx={{ fontSize: UI_TYPE.base, lineHeight: 1.45 }}>{n.text}</Text>
      </Box>
    </Box>
  );

  const composer = composing ? (
    <KeyClaim keys={["Esc", "⌘↵"]} active={noteFocused}>
    <Box
      data-review-comment-composer=""
      sx={{
        mx: uiSize(8),
        ml: uiSize(layout === "split" ? 8 : 48),
        my: uiSize(4),
        p: uiSize(8),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.focus}`,
        boxShadow: tokens.shadow.panel,
        fontFamily: UI_FONT_FAMILY.ui,
        whiteSpace: "normal",
        maxWidth: uiSize(720),
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), mb: uiSize(4), minWidth: 0 }}>
        <RateReviewOutlined sx={{ fontSize: uiSize(13), color: tokens.accent.fg }} />
        <Text role="micro" tone="secondary" truncate sx={{ flex: 1, fontFamily: UI_FONT_FAMILY.mono }}>
          {`${activePath}:L${String(lineOfRow(rows[composing.from]))}${composing.to !== composing.from ? `–L${String(lineOfRow(rows[composing.to]))}` : ""}`}
        </Text>
        {/* ⌥⌘Z is the note field's key: lit only while it has focus (C-06). */}
        <KeyScope focused={noteFocused}>
          <ChromeAction label="Ask to revert" icon={<LowPriorityOutlined fontSize="inherit" />} shortcut="⌥⌘Z" onClick={() => saveNote("Please revert this change.")} />
        </KeyScope>
      </Box>
      <InputBase
        inputRef={noteRef}
        multiline
        minRows={2}
        maxRows={6}
        fullWidth
        value={noteDraft}
        onChange={(e) => setNoteDraft(e.target.value)}
        onFocus={() => setNoteFocused(true)}
        onBlur={() => setNoteFocused(false)}
        placeholder="Review note — stays in Review until you send the batch"
        inputProps={{ "aria-label": "Review note", "data-desktop-vim": "off" }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            closeComposer();
          } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            saveNote(noteDraft);
          } else if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === "KeyZ") {
            // ⌥⌘Z, physical key (⌥ changes the character on macOS); never ⌘R, which reloads.
            e.preventDefault();
            saveNote("Please revert this change.");
          }
        }}
        sx={{ fontSize: UI_TYPE.base, lineHeight: 1.5, color: tokens.text.primary }}
      />
      <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), mt: uiSize(4) }}>
        <KeyScope focused={noteFocused}>
          <CloseAction subject="review note" onClick={closeComposer} />
          <ChromeAction label="Save note" icon={<SendOutlined fontSize="inherit" />} shortcut="⌘↵" tone="primary" onClick={() => saveNote(noteDraft)} />
        </KeyScope>
      </Box>
    </Box>
    </KeyClaim>
  ) : null;

  const hoverCard = hover && hoverPos ? (
    <Box
      // Passive symbol details (Vim `K`), not a modal: `tooltip` keeps it out
      // of the exclusive-layer roles so the cockpit leader still arms (R3-03).
      role="tooltip"
      aria-label={`Hover · ${hover.name}`}
      sx={{
        position: "absolute",
        ...(hoverPos.above ? { bottom: `${String(hoverPos.y)}px` } : { top: `${String(hoverPos.y)}px` }),
        left: uiSize(48),
        zIndex: 5,
        maxHeight: "70%",
        overflowY: "auto",
        width: `min(${uiSize(460)}, calc(100% - ${uiSize(60)}))`,
        p: uiSize(10),
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.strong}`,
        boxShadow: tokens.shadow.overlay,
        fontFamily: UI_FONT_FAMILY.ui,
        whiteSpace: "normal",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(8) }}>
        <Box component="pre" sx={{ m: 0, flex: 1, minWidth: 0, fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.md, whiteSpace: "pre-wrap", wordBreak: "break-word", color: tokens.text.primary }}>
          <Code text={hover.hover} lang={lang === "markdown" ? "rust" : lang} />
        </Box>
        <CloseAction subject="hover" onClick={() => setHover(null)} />
      </Box>
      <Box sx={{ height: "1px", bgcolor: tokens.border.subtle, my: uiSize(8) }} />
      <Text role="caption" tone="secondary">{hover.doc}</Text>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(10), mt: uiSize(8), color: tokens.text.muted, fontSize: UI_TYPE.xs }}>
        {[
          ["gd", "definition"],
          ["gy", "type"],
          ["gI", "impl"],
          ["gr", `${String(hover.references.length)} refs`],
          // A jump keeps where it left: `` (Vim) returns there (K-10).
          ["``", "back"],
        ].map(([key, what]) => (
          <Box key={key} component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}>
            <Keycap keys={key!} size="xs" />
            {what}
          </Box>
        ))}
      </Box>
    </Box>
  ) : null;

  const renderRow = (row: DocRow, i: number) => {
    const isCursor = i === cursor;
    const selected = visualAnchor !== null && i >= selFrom && i <= selTo;
    const line = lineOfRow(row);
    const lineProblems = row.kind !== "hunk" && row.kind !== "delete" && row.newLine !== undefined ? fileProblems.filter((p) => p.line === row.newLine) : [];
    const lineNotes = row.newLine !== undefined && row.kind !== "delete" ? notes.filter((n) => n.path === activePath && n.to === row.newLine) : [];
    const rowSx = {
      position: "relative" as const,
      display: "flex",
      minWidth: "100%",
      width: layout === "split" ? "100%" : "max-content",
      bgcolor: selected ? tokens.accent.focusFill : rowBg(row.kind),
      outline: isCursor ? `1px solid ${owns && region === "doc" ? tokens.border.focusItem : tokens.border.strong}` : "none",
      outlineOffset: "-1px",
      cursor: "text",
    };
    const body =
      row.kind === "hunk" ? (
        <Box data-review-row={i} onMouseDown={() => { setCursor(i); setRegion("doc"); }} sx={{ ...rowSx, color: tokens.text.muted, fontStyle: "italic" }}>
          <Box component="span" sx={{ pl: uiSize(10), pr: uiSize(10), py: uiSize(1), whiteSpace: "pre", ...(layout === "split" ? { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" } : {}) }}>
            {row.text}
          </Box>
        </Box>
      ) : row.kind === "meta" ? (
        <Box data-review-row={i} onMouseDown={() => setCursor(i)} sx={{ ...rowSx, color: tokens.text.muted, bgcolor: selected ? tokens.accent.focusFill : tokens.surface.subtle }}>
          <Box component="span" sx={{ pl: uiSize(48), whiteSpace: "pre" }}>{`⋯ ${row.text}`}</Box>
        </Box>
      ) : layout === "split" && row.left && !isSourceTab ? (
        <Box data-review-row={i} onMouseDown={() => { setCursor(i); setRegion("doc"); }} sx={{ ...rowSx, bgcolor: selected ? tokens.accent.focusFill : "transparent" }}>
          {[row.left, { kind: row.kind, text: row.text, label: row.newLine === undefined ? "" : String(row.newLine) }].map((side, s) => (
            <Box
              key={s}
              sx={{
                flex: "1 1 0",
                minWidth: 0,
                display: "flex",
                bgcolor: side.kind === "filler" ? tokens.surface.subtle : rowBg(side.kind),
                borderLeft: s === 1 ? `1px solid ${tokens.border.subtle}` : undefined,
              }}
            >
              {renderGutter(side.label, side.kind)}
              <Box component="span" sx={{ width: uiSize(10), flexShrink: 0, color: side.kind === "add" ? tokens.diff.added.fg : tokens.diff.removed.fg }}>
                {sign(side.kind)}
              </Box>
              <Box component="span" sx={{ minWidth: 0, flex: 1, whiteSpace: "pre-wrap", overflowWrap: "anywhere", pr: uiSize(6) }}>
                <Code text={side.text} lang={lang} />
              </Box>
            </Box>
          ))}
        </Box>
      ) : (
        <Box data-review-row={i} onMouseDown={(e) => { setRegion("doc"); if (e.shiftKey) setVisualAnchor((a) => a ?? cursor); setCursor(i); }} sx={rowSx}>
          {isSourceTab ? null : renderGutter(row.oldLine, row.kind === "add" ? "context" : row.kind)}
          {renderGutter(row.kind === "delete" ? undefined : line, row.kind)}
          <Box component="span" sx={{ width: uiSize(12), flexShrink: 0, color: row.kind === "add" ? tokens.diff.added.fg : tokens.diff.removed.fg }}>
            {sign(row.kind)}
          </Box>
          <Box component="span" sx={{ whiteSpace: "pre", pr: uiSize(16) }}>
            <Code text={row.text} lang={lang} />
          </Box>
        </Box>
      );
    return (
      <React.Fragment key={i}>
        {body}
        {lineNotes.map(noteCard)}
        {lineProblems.map(problemCard)}
        {composing && composing.to === i ? composer : null}
      </React.Fragment>
    );
  };

  const statusRow = (
    <Box
      data-ui-review-status=""
      sx={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        rowGap: uiSize(4),
        gap: uiSize(8),
        px: uiSize(8),
        py: uiSize(4),
        borderTop: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        fontSize: UI_TYPE.xs,
        color: tokens.text.muted,
        minWidth: 0,
      }}
    >
      <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontWeight: 700, color: visualAnchor !== null ? tokens.accent.fg : tokens.text.secondary }}>
        {visualAnchor !== null ? "V-LINE" : "NORMAL"}
      </Box>
      <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, whiteSpace: "nowrap" }}>
        {`Ln ${String(lineOfRow(cursorRow))}${activeChange && !isSourceTab ? ` · hunk ${String(currentHunk + 1)}/${String(activeChange.patch.hunks.length)}` : ""}${activeChange ? ` · +${String(activeChange.additions)} −${String(activeChange.deletions)}` : ""}`}
      </Box>
      {fileProblems.length ? (
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3), whiteSpace: "nowrap" }}>
          <Keycap keys="]d" size="xs" state={region === "doc" ? "available" : "inactive"} />
          {`${String(fileProblems.length)} problem${fileProblems.length > 1 ? "s" : ""}`}
        </Box>
      ) : null}
      {runningDelegation ? (
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), whiteSpace: "nowrap", color: tokens.text.secondary }}>
          <StatusGlyph status="running" label={`${runningDelegation.kind === "review" ? "Review" : "Explain"} running in a fork`} size={11} />
          {`${runningDelegation.kind === "review" ? "Reviewing" : "Explaining"} ${runningDelegation.scope}`}
        </Box>
      ) : null}
      <Box sx={{ flex: 1 }} />
      <ButtonBase
        onClick={runCheck}
        title={`${REVIEW_CHECK.command} · ␣VK`}
        aria-label={`Run project check ${REVIEW_CHECK.id} (␣VK)`}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(5),
          height: uiSize(22),
          px: uiSize(6),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.panel,
          fontSize: UI_TYPE.xs,
          color: tokens.text.secondary,
          maxWidth: "100%",
          minWidth: 0,
        }}
      >
        {check.state === "running" ? (
          <LoadingMark tone="accent" size={10} label="Check running" />
        ) : check.result === "passed" ? (
          <StatusGlyph status="done" label="Last check passed" size={11} />
        ) : (
          <StatusGlyph status="failed" label="Last check failed" size={11} />
        )}
        <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
          {check.state === "running" ? `${REVIEW_CHECK.id} · running…` : `${REVIEW_CHECK.id} · ${check.summary} · ${check.ago}`}
        </Box>
        <Keycap keys="␣VK" size="xs" />
      </ButtonBase>
    </Box>
  );

  const activeTabPreview = tabs.find((t) => t.path === activePath)?.preview ?? false;
  const documentPane = (
    <Box data-ui-review-document="" onMouseDown={() => setRegion("doc")} sx={{ display: "flex", flexDirection: "column", minWidth: 0, minHeight: uiSize(150), flex: 1, overflow: "hidden", ...regionSx("doc") }}>
      <Box sx={{ display: "flex", alignItems: "stretch", minWidth: 0, borderBottom: `1px solid ${tokens.border.subtle}` }}>
        <Box sx={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
          <TabStrip
            level="t2"
            items={narrowTabs ? tabItems.filter((t) => t.id === activePath) : tabItems}
            activeId={activePath}
            overflowCount={narrowTabs && tabItems.length > 1 ? tabItems.length - 1 : undefined}
            overflowShortcut="gt"
            onOverflowClick={() => stepTab(1)}
            onSelect={(id) => switchTab(id)}
          />
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4), px: uiSize(6), flexShrink: 0 }}>
          <Box component="span" title="Previous / next file tab" sx={{ display: "inline-flex", gap: "2px" }}>
            <Keycap keys="gT" size="xs" state={region === "doc" ? "available" : "inactive"} />
            {/* Folded tabs: the overflow badge carries `gt` (one cap per key, C-07). */}
            {narrowTabs && tabItems.length > 1 ? null : (
              <Keycap keys="gt" size="xs" state={region === "doc" ? "available" : "inactive"} />
            )}
          </Box>
          {activeTabPreview ? (
            <ChromeAction label="Keep this tab" icon={<PushPinOutlined fontSize="inherit" />} shortcut="␣VP" onClick={keepTab} />
          ) : null}
          <ChromeAction label="Close this file tab" icon={<CloseOutlined fontSize="inherit" />} shortcut="␣VQ" onClick={() => closeTab()} />
        </Box>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), px: uiSize(10), py: uiSize(5), minWidth: 0, borderBottom: `1px solid ${tokens.border.subtle}` }}>
        {activeChange ? <StatusLetter status={activeChange.status} /> : null}
        <Box sx={{ minWidth: 0, flex: 1, fontSize: UI_TYPE.md }}>
          <PathText path={activePath} strong />
        </Box>
        {activeChange ? (
          // The same chrome chip (size, weight, keycap) as the tab-row actions.
          <ChromeAction
            label="Whole file or the patch's context"
            icon={<DifferenceOutlined fontSize="inherit" />}
            shortcut="␣VZ"
            active={wholeFile}
            onClick={() => setWholeFile((w) => !w)}
          />
        ) : (
          <Text role="micro" tone="muted">Source · unchanged</Text>
        )}
      </Box>
      <Box ref={docBodyRef} sx={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Box
        ref={docScrollRef}
        onScroll={() => hover && setHover(null)}
        role="textbox"
        aria-readonly
        aria-label={`Review document ${activePath}`}
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.base,
          lineHeight: 1.6,
          color: tokens.text.primary,
          bgcolor: tokens.surface.panel,
          py: uiSize(4),
        }}
      >
        {rows.length === 0 ? (
          <Text role="caption" tone="muted" sx={{ p: uiSize(12) }}>
            {activeChange?.status === "deleted" ? "Deleted file" : "No text to show"}
          </Text>
        ) : (
          rows.map(renderRow)
        )}
      </Box>
      {hoverCard}
      </Box>
      {statusRow}
    </Box>
  );

  const inspectorItems = inspList();
  const inspector = (
    <Box
      data-ui-review-inspector={wide ? "side" : "below"}
      onMouseDown={() => setRegion("insp")}
      sx={{ display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, height: "100%", bgcolor: tokens.surface.subtle, ...regionSx("insp") }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(2), px: uiSize(6), py: uiSize(4), borderBottom: `1px solid ${tokens.border.subtle}`, flexWrap: "wrap", rowGap: uiSize(2), flexShrink: 0 }}>
        {inspTabs().map((t) => {
          const n =
            t === "problems" ? problems.length : t === "hunks" ? activeChange?.patch.hunks.length ?? 0 : t === "outline" ? outlineOf(activePath).length : t === "references" ? references?.refs.length ?? 0 : undefined;
          return (
            <ButtonBase
              key={t}
              onClick={() => {
                setInspTab(t);
                setInspCursor(0);
              }}
              sx={{
                flexShrink: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: uiSize(4),
                height: uiSize(22),
                px: uiSize(6),
                borderRadius: `${String(UI_RADIUS.control)}px`,
                fontSize: UI_TYPE.sm,
                fontWeight: 650,
                color: inspTab === t ? tokens.text.primary : tokens.text.muted,
                bgcolor: inspTab === t ? tokens.surface.selected : "transparent",
              }}
            >
              {t === "references" ? `Refs · ${references?.symbol ?? ""}` : t[0]!.toUpperCase() + t.slice(1)}
              {n !== undefined ? <Box component="span" sx={{ fontWeight: 500, color: tokens.text.muted }}>{String(n)}</Box> : null}
              {/* gO works from the Document (FOCUS.md): live there, dim elsewhere. */}
              {t === "outline" ? <Keycap keys="gO" size="xs" state={region === "doc" ? "available" : "inactive"} /> : null}
            </ButtonBase>
          );
        })}
        <Box sx={{ flex: 1, minWidth: uiSize(4) }} />
        <Keycap keys="[ ]" size="xs" state={region === "insp" ? "available" : "inactive"} />
        <CloseAction subject="Inspector" shortcut="␣V]" onClick={toggleInspector} />
      </Box>
      <Box role="listbox" aria-label={`Inspector ${inspTab}`} sx={{ flex: 1, minHeight: 0, overflowY: "auto", py: uiSize(4) }}>
        {inspTab === "details" ? (
          <Box sx={{ px: uiSize(10), py: uiSize(4), display: "grid", gridTemplateColumns: `minmax(${uiSize(70)}, auto) minmax(0, 1fr)`, columnGap: uiSize(10), rowGap: uiSize(5), fontSize: UI_TYPE.sm }}>
            {[
              ["Path", activePath],
              ["Status", activeChange ? `${STATUS_LETTER[activeChange.status].word} · +${String(activeChange.additions)} −${String(activeChange.deletions)}` : "Unchanged"],
              ["Context", `${REVIEW_CONTEXT.machine} · ${REVIEW_CONTEXT.branch}`],
              ["Comparison", REVIEW_CONTEXT.comparison],
              ["Revision", REVIEW_CONTEXT.revision.slice(0, 12)],
              ["Reviewed", reviewed.has(activePath) ? "Yes · this device" : "Not yet"],
              ["Last review", `${REVIEW_CONTEXT.reviewCallId} · approve · complete`],
              ...delegations.map((d) => [d.kind === "review" ? "Fork review" : "Explain", `${d.scope} · ${d.state}`]),
            ].map(([k, v]) => (
              <React.Fragment key={`${k}-${v}`}>
                <Box sx={{ color: tokens.text.muted }}>{k}</Box>
                <Box sx={{ color: tokens.text.primary, fontFamily: k === "Path" || k === "Revision" ? UI_FONT_FAMILY.mono : undefined, overflowWrap: "anywhere" }}>{v}</Box>
              </React.Fragment>
            ))}
          </Box>
        ) : inspectorItems.length === 0 ? (
          <Text role="caption" tone="muted" sx={{ px: uiSize(10), py: uiSize(6) }}>
            {inspTab === "problems" ? (
              <>
                No problems · <Keycap keys="␣VK" size="xs" /> runs the check, <Keycap keys="␣VR" size="xs" /> asks a reviewer
              </>
            ) : inspTab === "hunks" ? (
              "Source file · no hunks"
            ) : (
              "No symbols"
            )}
          </Text>
        ) : (
          inspectorItems.map((item, i) => {
            const isCursor = i === inspCursor && region === "insp";
            const here = item.path === activePath;
            return (
              <ButtonBase
                key={item.key}
                role="option"
                aria-selected={isCursor}
                onClick={() => {
                  setInspCursor(i);
                  if (!here) openFile(item.path, { line: item.line });
                  else setCursor(rowForLine(item.line));
                }}
                sx={{
                  display: "flex",
                  width: "100%",
                  alignItems: "flex-start",
                  justifyContent: "flex-start",
                  gap: uiSize(6),
                  px: uiSize(8),
                  py: uiSize(4),
                  textAlign: "left",
                  bgcolor: isCursor ? tokens.surface.selected : "transparent",
                  opacity: here || inspTab !== "problems" ? 1 : 0.72,
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <FirstLineGlyph linePx={11.5} lineHeight={1.4}>
                  {item.problem ? (
                    <SeverityGlyph severity={item.problem.severity} />
                  ) : (
                    <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.xs, color: tokens.accent.fg, width: uiSize(14), textAlign: "center" }}>
                      {inspTab === "hunks" ? "@@" : inspTab === "references" ? "→" : (KIND_GLYPH[item.meta] ?? "·")}
                    </Box>
                  )}
                </FirstLineGlyph>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Box sx={{ fontSize: UI_TYPE.md, lineHeight: 1.4, color: tokens.text.primary, fontFamily: inspTab === "problems" ? UI_FONT_FAMILY.ui : UI_FONT_FAMILY.mono, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: inspTab === "problems" ? "normal" : "nowrap" }}>
                    {item.label}
                  </Box>
                  <Box sx={{ fontSize: UI_TYPE.xs, color: tokens.text.muted, fontFamily: UI_FONT_FAMILY.mono, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {inspTab === "outline" ? `${item.meta} · L${String(item.line)}` : inspTab === "hunks" ? `${item.meta} · L${String(item.line)}` : item.problem ? `${item.meta} · ${item.problem.source}` : item.meta}
                  </Box>
                </Box>
                {isCursor ? <Keycap keys="↵" size="xs" /> : null}
                {isCursor && item.problem ? <Keycap keys="␣VS" size="xs" /> : null}
              </ButtonBase>
            );
          })
        )}
      </Box>
    </Box>
  );

  const rail = (
    // Folded Navigator (< 900 px): one ChromeAction per view, icon + its real
    // chord in one chip (no corner keycaps, never stacked: L51/L63).
    <Box sx={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: uiSize(6), py: uiSize(6), px: uiSize(4), borderRight: `1px solid ${tokens.border.subtle}`, bgcolor: tokens.surface.subtle }}>
      {(
        [
          ["c", "Changes", <DifferenceOutlined key="c" fontSize="inherit" />],
          ["f", "Files", <FolderOutlined key="f" fontSize="inherit" />],
        ] as const
      ).map(([k, label, icon]) => (
        <ChromeAction key={k} label={label} icon={icon} shortcut={`␣V${k.toUpperCase()}`} onClick={() => leaderRef.current(k)} />
      ))}
    </Box>
  );

  return (
    <Box
      ref={rootRef}
      tabIndex={0}
      data-desktop-keys="own"
      // `]c` `[f` `]d` `]u` and the list-tab keys: Review owns the brackets;
      // Esc only while it has something of its own to close (R3-01).
      data-desktop-claims={desktopClaims("[", "]", (Boolean(hover) || navInset || visualAnchor !== null || (Boolean(references) && region === "insp")) && "Esc")}
      data-ui-code-review={wide ? "wide" : navColumn ? "medium" : "compact"}
      aria-label="Code Review"
      onKeyDown={onKeyDown}
      onFocus={() => setOwns(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOwns(false);
      }}
      sx={{
        flex: 1,
        minHeight: 0,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        outline: "none",
        bgcolor: tokens.surface.panel,
        fontFamily: UI_FONT_FAMILY.ui,
        color: tokens.text.primary,
      }}
    >
      {header}
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", position: "relative" }}>
        {navColumn ? (
          <Box sx={{ width: uiSize(wide ? 280 : 252), flexShrink: 0, borderRight: `1px solid ${tokens.border.subtle}`, minHeight: 0 }}>{navigator}</Box>
        ) : (
          rail
        )}
        {!navColumn && navInset ? (
          <Box
            sx={{
              position: "absolute",
              zIndex: 6,
              top: 0,
              bottom: 0,
              left: uiSize(64),
              // Never past the right edge: the inset starts at the rail (L-17).
              width: `min(${uiSize(300)}, calc(100% - ${uiSize(64)} - ${uiSize(8)}))`,
              boxShadow: tokens.shadow.overlay,
              borderRight: `1px solid ${tokens.border.strong}`,
            }}
          >
            {navigator}
          </Box>
        ) : null}
        <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: wide ? "row" : "column" }}>
          {documentPane}
          {!inspHidden ? (
            <Box
              sx={
                wide
                  ? { width: uiSize(290), flexShrink: 0, borderLeft: `1px solid ${tokens.border.subtle}`, minHeight: 0 }
                  : { flex: "0 1 30%", minHeight: uiSize(96), borderTop: `1px solid ${tokens.border.subtle}` }
              }
            >
              {inspector}
            </Box>
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}
