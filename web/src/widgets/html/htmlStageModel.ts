// Shared model of the Desktop HTML stage (docs/widget-html.md §8): where the
// single live frame is, which document it shows, and the viewport presets.

export type HtmlStagePlacement = "inline" | "panel" | "immersive";

/** The document a stage shows: one stored version of one widget. */
export type HtmlStageTarget = {
  sessionId: string;
  widgetId: string;
  nodeId: string;
  /** `w<n>` as the transcript shows it, when the widget has one. */
  handle: string | null;
  title: string;
  version: number;
  sha256: string;
  bytes: number;
  /** `<pack> <version>` when the version was stamped against a design pack. */
  pack: string | null;
  /** When the version was published, for its age. */
  publishedAtMs: number | null;
};

export type ViewportPresetId = "phone" | "tablet" | "desktop" | "fit";

export interface ViewportPreset {
  id: ViewportPresetId;
  label: string;
  /** Layout width in px; 0 is the stage's own width. */
  width: number;
  key: string;
}

/** §8.2: Phone 390, Tablet 820, Desktop 1440 and Fit, until design packs
 *  supply their own viewports (step 7). */
export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  { id: "phone", label: "Phone 390", width: 390, key: "1" },
  { id: "tablet", label: "Tablet 820", width: 820, key: "2" },
  { id: "desktop", label: "Desktop 1440", width: 1440, key: "3" },
  { id: "fit", label: "Fit", width: 0, key: "0" },
];

export function presetWidth(id: ViewportPresetId): number {
  return VIEWPORT_PRESETS.find((preset) => preset.id === id)?.width ?? 0;
}

/** The frame's layout box in a slot of `slot` CSS px (§8.2): the layout
 *  width is the preset's, so the document's media queries see the real
 *  breakpoint, scaled down (never up) to fit; the height fills the slot. */
export function frameLayout(
  preset: ViewportPresetId,
  slot: { width: number; height: number },
): { width: number; height: number; scale: number } {
  const layoutWidth = presetWidth(preset) || slot.width;
  const scale = layoutWidth > 0 && slot.width > 0 ? Math.min(1, slot.width / layoutWidth) : 1;
  return {
    width: Math.max(0, Math.round(layoutWidth)),
    height: Math.max(0, Math.round(slot.height / scale)),
    scale,
  };
}

/** Inline run heights by the node's `height` (§9.1), as `dom_app`'s. */
export const INLINE_HEIGHT = { xs: 160, sm: 320, md: 360, lg: 720 } as const;

/** The stage keys (§8.2), shown in the stage's key line. */
export const STAGE_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["[ ]", "version"],
  ["1 2 3 0", "viewport"],
  ["t", "theme"],
  ["r", "reload"],
  ["s", "source"],
  ["y", "copy"],
  ["f", "immersive"],
  ["i", "frame"],
  ["Esc", "close"],
];
