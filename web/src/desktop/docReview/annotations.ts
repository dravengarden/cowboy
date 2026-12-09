import type { DocumentBlock } from "./blockSegmenter";

export type ReadingMode = "en" | "bilingual" | "zh";

export interface ReviewNote {
  id: string;
  revision: string;
  blockHash: string;
  occurrence: number;
  section: string;
  lineRange?: readonly [number, number];
  /** Always the original English source, even after a fuzzy re-anchor. */
  quote: string;
  translatedQuote?: string;
  readingMode: ReadingMode;
  comment: string;
  resolved: boolean;
}

export interface AnchoredReviewNote extends ReviewNote {
  blockIndex?: number;
  orphaned: boolean;
}

export const ANNOTATIONS_CHANGED = "cowboy:doc-review:changed";
const prefix = (sessionId: string) => `cowboy:doc-review:v2:${sessionId}:`;
export const annotationKey = (sessionId: string, docPath: string) => prefix(sessionId) + docPath;

function isNote(n: unknown): n is ReviewNote {
  if (!n || typeof n !== "object") return false;
  const note = n as Partial<ReviewNote>;
  return (
    typeof note.id === "string" &&
    typeof note.revision === "string" &&
    typeof note.blockHash === "string" &&
    Number.isInteger(note.occurrence) &&
    typeof note.section === "string" &&
    typeof note.quote === "string" &&
    typeof note.comment === "string" &&
    typeof note.resolved === "boolean" &&
    ["en", "bilingual", "zh"].includes(note.readingMode ?? "") &&
    (note.translatedQuote === undefined || typeof note.translatedQuote === "string")
  );
}

/** Migrate existing unsent v1 section notes rather than hiding them. Their
 * canonical quote remains intact and fuzzy anchoring can place them. */
export function legacyNote(value: unknown, revision: string): ReviewNote | undefined {
  if (!value || typeof value !== "object") return undefined;
  const n = value as Partial<ReviewNote>;
  if (
    typeof n.id !== "string" ||
    typeof n.section !== "string" ||
    typeof n.quote !== "string" ||
    typeof n.comment !== "string" ||
    typeof n.resolved !== "boolean"
  )
    return undefined;
  return {
    id: n.id,
    revision,
    section: n.section,
    quote: n.quote,
    comment: n.comment,
    resolved: n.resolved,
    readingMode: "en",
    blockHash: "",
    occurrence: 0,
  };
}

function migrateLegacy(sessionId: string, docPath: string): ReviewNote[] {
  const oldPath =
    docPath.startsWith("draft:") || docPath.startsWith("reply:") || docPath.startsWith("session:")
      ? docPath
      : `${sessionId}:${docPath}`;
  const migrated = new Map<string, ReviewNote>();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith("cowboy:doc-review:v1:")) continue;
    try {
      const [path, revision] = JSON.parse(key.slice("cowboy:doc-review:v1:".length)) as [
        string,
        string,
      ];
      if (path !== oldPath) continue;
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (!Array.isArray(raw)) continue;
      for (const value of raw) {
        const note = legacyNote(value, revision);
        if (note) migrated.set(note.id, note);
      }
    } catch {
      /* A malformed prior note cannot hide other notes. */
    }
  }
  return [...migrated.values()];
}

export function readAnnotations(key: string): ReviewNote[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter(isNote) : [];
  } catch {
    return [];
  }
}

export function readDocumentNotes(sessionId: string, docPath: string): ReviewNote[] {
  const key = annotationKey(sessionId, docPath);
  try {
    if (localStorage.getItem(key) !== null) return readAnnotations(key);
    return migrateLegacy(sessionId, docPath);
  } catch {
    return [];
  }
}

export function writeAnnotations(key: string, notes: readonly ReviewNote[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(notes));
  } catch {
    /* Storage unavailable. */
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(ANNOTATIONS_CHANGED, { detail: key }));
}

export function readSessionNotes(sessionId: string): Record<string, ReviewNote[]> {
  const start = prefix(sessionId);
  const notes: Record<string, ReviewNote[]> = Object.create(null);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(start)) notes[key.slice(start.length)] = readAnnotations(key);
    }
  } catch {
    /* Storage unavailable. */
  }
  return notes;
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}
function similarity(a: string, b: string): number {
  if (a.trim() === b.trim()) return 1;
  const left = words(a),
    right = words(b);
  const common = [...left].filter((word) => right.has(word)).length;
  return (2 * common) / Math.max(1, left.size + right.size);
}

function fuzzyBlock(note: ReviewNote, blocks: readonly DocumentBlock[]): DocumentBlock | undefined {
  const candidates = blocks
    .filter((b) => b.section === note.section)
    .map((block) => ({
      block,
      score: similarity(note.quote, block.enMarkdown),
    }))
    .sort((a, b) => b.score - a.score);
  const best = candidates[0];
  // Repeated identical headings or similarly phrased requirements are
  // ambiguous. Keep the note visible rather than silently misplacing it.
  return best && best.score >= 0.6 && best.score - (candidates[1]?.score ?? 0) >= 0.1
    ? best.block
    : undefined;
}

export function reanchorNotes(
  notes: readonly ReviewNote[],
  blocks: readonly DocumentBlock[],
): AnchoredReviewNote[] {
  return notes.map((note) => {
    const block =
      blocks.find((b) => b.blockHash === note.blockHash && b.occurrence === note.occurrence) ??
      fuzzyBlock(note, blocks);
    return block
      ? { ...note, blockIndex: block.index, orphaned: false }
      : { ...note, orphaned: true };
  });
}

export function boundedTranslatedQuote(text: string): string {
  return text.length > 1200 ? text.slice(0, 1200) + "…" : text;
}

export function compileReviewText(
  path: string,
  revision: string,
  notes: readonly ReviewNote[],
): string {
  const pending = notes.filter((n) => !n.resolved);
  if (!pending.length) return "";
  const directive = pending.some((n) => n.readingMode !== "en")
    ? "The reviewer read a machine-translated Chinese view and may have written comments in Chinese. The canonical source of truth in Git is English: interpret feedback against the canonical English quotes and make all specification edits in English."
    : null;
  return [
    ...(directive ? [directive] : []),
    `## Review of ${path} @ ${revision}`,
    ...pending.map((n, i) =>
      [
        `### ${i + 1}. ${n.section}${"orphaned" in n && n.orphaned ? " (orphaned — original passage)" : ""}`,
        ...(n.revision !== revision ? [`Quoted revision: ${n.revision}`] : []),
        `> ${n.quote.replace(/\n/g, "\n> ")}`,
        ...(n.translatedQuote && n.readingMode !== "en"
          ? [`_(Translated view seen by reviewer: ${boundedTranslatedQuote(n.translatedQuote)})_`]
          : []),
        n.comment,
      ].join("\n\n"),
    ),
  ].join("\n\n");
}
