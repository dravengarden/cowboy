import { UI_FONT_FAMILY, UI_WEIGHT } from "../tokens/designTokens";

export interface TabWidthSpec {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
  readonly hasLeadingDot: boolean;
  readonly hasIcon: boolean;
  readonly hasDirty: boolean;
  readonly badge?: string | undefined;
  readonly shortcut?: string | undefined;
  readonly showClose: boolean;
}

export interface AdaptiveTabAllocation {
  readonly id: string;
  readonly width: number;
  readonly preferredWidth: number;
  readonly compressed: boolean;
}

export interface AdaptiveTabLayoutResult {
  readonly visible: readonly AdaptiveTabAllocation[];
  readonly hiddenIds: readonly string[];
  readonly compact: boolean;
}

export interface AdaptiveTabLayoutOptions {
  readonly items: readonly TabWidthSpec[];
  readonly availableWidth: number;
  readonly level: "t1" | "t2";
  readonly overflowButtonWidth?: number | undefined;
  readonly gap?: number | undefined;
  readonly measureText?: ((text: string, font: string) => number) | undefined;
}

/** Tab label and keycap type steps (design px; `UI_TYPE.md` / `UI_TYPE.xs`). */
const LABEL_PX = 11.5;
const KEYCAP_PX = 9.5;

let cachedCanvasCtx: CanvasRenderingContext2D | null | undefined;

function defaultMeasureText(text: string, font: string): number {
  if (typeof document !== "undefined") {
    if (cachedCanvasCtx === undefined) {
      try {
        const canvas = document.createElement("canvas");
        cachedCanvasCtx = canvas.getContext("2d");
      } catch {
        cachedCanvasCtx = null;
      }
    }
    if (cachedCanvasCtx) {
      cachedCanvasCtx.font = font;
      return Math.ceil(cachedCanvasCtx.measureText(text).width);
    }
  }
  // Deterministic fallback for headless/unit-test environments
  let px = 0;
  for (const ch of text) {
    px += ch.charCodeAt(0) > 255 ? 12.5 : 7.2;
  }
  return Math.ceil(px);
}

const LEVEL_BOUNDS = {
  t1: { inactiveFloor: 112, activeFloor: 148, maxWideCap: 268 },
  t2: { inactiveFloor: 88, activeFloor: 128, maxWideCap: 244 },
} as const;

export function estimateTabPreferredWidth(
  spec: TabWidthSpec,
  level: "t1" | "t2",
  compact: boolean,
  measureText: (text: string, font: string) => number = defaultMeasureText,
): number {
  const bounds = LEVEL_BOUNDS[level];
  // Design px at the default scale: `TabStrip` measures its room in design
  // px too (measured CSS px / font scale), so every width here is design px
  // and the strip renders allocations with `uiSize` (L50). Fonts match the
  // tab label (`UI_TYPE.md`) and its keycap (`UI_TYPE.xs`).
  const labelFont = `${String(spec.active ? UI_WEIGHT.strong : UI_WEIGHT.medium)} ${String(LABEL_PX)}px ${UI_FONT_FAMILY.ui}`;
  const monoFont = `${String(UI_WEIGHT.strong)} ${String(KEYCAP_PX)}px ${UI_FONT_FAMILY.mono}`;

  const padX = compact ? 15 : 18;
  const gapPx = compact ? 5 : 6;
  let content = measureText(spec.label, labelFont) + 2;

  if (spec.hasLeadingDot) content += 11 + gapPx;
  if (spec.hasIcon) content += 14 + gapPx;
  if (spec.hasDirty) content += 8 + gapPx;
  if (spec.badge) content += measureText(spec.badge, monoFont) + 2 + gapPx;
  if (spec.shortcut) {
    // Compact inactive tabs draw the bare digit (`1`), active ones the full slot.
    const keys = compact && !spec.active ? spec.shortcut.replace(/^␣/, "") : spec.shortcut;
    content += measureText(keys, monoFont) + 14 + gapPx;
  }
  // Only the active closable tab reserves width for the inline close glyph.
  if (spec.showClose) content += 20;

  return Math.min(bounds.maxWideCap, Math.max(bounds.inactiveFloor, Math.ceil(padX + content)));
}

function distributeWidth(
  entries: readonly { spec: TabWidthSpec; pref: number; floor: number }[],
  budget: number,
  gap: number,
): AdaptiveTabAllocation[] {
  if (entries.length === 0) return [];
  const totalGaps = Math.max(0, entries.length - 1) * gap;
  const totalPref = entries.reduce((sum, e) => sum + e.pref, 0);

  if (totalPref + totalGaps <= budget) {
    return entries.map((e) => ({
      id: e.spec.id,
      width: e.pref,
      preferredWidth: e.pref,
      compressed: false,
    }));
  }

  const totalFloor = entries.reduce((sum, e) => sum + e.floor, 0);
  const remaining = Math.max(0, budget - totalGaps - totalFloor);
  const slacks = entries.map((e) => Math.max(0, e.pref - e.floor));
  const totalSlack = slacks.reduce((sum, s) => sum + s, 0);

  let used = 0;
  return entries.map((e, idx) => {
    const share = totalSlack > 0 ? Math.floor((remaining * (slacks[idx] ?? 0)) / totalSlack) : 0;
    const rawW = Math.min(e.pref, e.floor + share);
    const maxAllowed = Math.max(
      e.floor,
      budget - totalGaps - used - entries.slice(idx + 1).reduce((s, n) => s + n.floor, 0),
    );
    const width = Math.min(rawW, maxAllowed);
    used += width;
    return {
      id: e.spec.id,
      width,
      preferredWidth: e.pref,
      compressed: width < e.pref,
    };
  });
}

function selectVisibleEntries(
  entries: readonly { spec: TabWidthSpec; pref: number; floor: number }[],
  fitBudget: number,
  gap: number,
): readonly { spec: TabWidthSpec; pref: number; floor: number }[] {
  const picked: { spec: TabWidthSpec; pref: number; floor: number }[] = [];
  let sumFloor = 0;

  for (const entry of entries) {
    const nextCost = sumFloor + (picked.length > 0 ? gap : 0) + entry.floor;
    if (picked.length === 0 || nextCost <= fitBudget) {
      picked.push(entry);
      sumFloor = nextCost;
    } else {
      break;
    }
  }

  const activeEntry = entries.find((e) => e.spec.active);
  if (activeEntry && !picked.some((e) => e.spec.id === activeEntry.spec.id)) {
    while (picked.length > 0) {
      picked.pop();
      const candidateCost =
        picked.reduce((s, e) => s + e.floor, 0) + activeEntry.floor + picked.length * gap;
      if (picked.length === 0 || candidateCost <= fitBudget) {
        picked.push(activeEntry);
        break;
      }
    }
  }

  return picked;
}

/**
 * Adaptive three-regime tab allocator (Chrome / VS Code / Zed style):
 * 1. Wide: every tab gets its intrinsic title width up to maxWideCap.
 * 2. Elastic shrink: proportional slack compression down to readable floors
 *    (keeping longer titles wider and active tab protected) with zero clipping.
 * 3. Progressive overflow: guarantees the active tab stays visible, expands
 *    chosen tabs smoothly into fitBudget, and routes overflow cleanly to `+N`.
 */
export function computeAdaptiveTabLayout({
  items,
  availableWidth,
  level,
  overflowButtonWidth = 64,
  gap = 3,
  measureText = defaultMeasureText,
}: AdaptiveTabLayoutOptions): AdaptiveTabLayoutResult {
  const compact = availableWidth > 0 && availableWidth < 540;
  if (items.length === 0) {
    return { visible: [], hiddenIds: [], compact };
  }

  const bounds = LEVEL_BOUNDS[level];
  const entries = items.map((spec) => {
    const pref = estimateTabPreferredWidth(spec, level, compact, measureText);
    const floor = Math.min(pref, spec.active ? bounds.activeFloor : bounds.inactiveFloor);
    return { spec, pref, floor };
  });

  if (availableWidth <= 0) {
    return {
      visible: entries.map((e) => ({
        id: e.spec.id,
        width: e.pref,
        preferredWidth: e.pref,
        compressed: false,
      })),
      hiddenIds: [],
      compact: false,
    };
  }

  const totalGaps = Math.max(0, entries.length - 1) * gap;
  const totalFloor = entries.reduce((sum, e) => sum + e.floor, 0);

  if (totalFloor + totalGaps <= availableWidth) {
    return {
      visible: distributeWidth(entries, availableWidth, gap),
      hiddenIds: [],
      compact,
    };
  }

  const fitBudget = Math.max(bounds.activeFloor, availableWidth - overflowButtonWidth - gap);
  const picked = selectVisibleEntries(entries, fitBudget, gap);
  const pickedIds = new Set(picked.map((e) => e.spec.id));
  const hiddenIds = entries.filter((e) => !pickedIds.has(e.spec.id)).map((e) => e.spec.id);

  return {
    visible: distributeWidth(picked, fitBudget, gap),
    hiddenIds,
    compact,
  };
}
