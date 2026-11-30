// Prototype model of the html_app widget (docs/widget-html.md §9.1). Draft:
// the node type does not exist in production yet.

/** Where the document runs: scripted Chrome, the iOS Lockdown surface, or the static render. */
export type HtmlPlatform = "chrome" | "ios" | "static";

/** Where the single live frame is (docs/widget-html.md §8.1, I6). */
export type HtmlPlacement = "row" | "inline" | "panel" | "immersive" | "page" | "surface";

export interface HtmlAppVersion {
  version: number;
  /** Publish time, already formatted (fixtures pin it). */
  time: string;
  age: string;
  /** The document as published. */
  html: string;
  /** The §3.3 static render: scripts and handlers removed. */
  staticHtml: string;
  removedScripts: number;
}

export interface HtmlApp {
  widgetId: string;
  handle: string;
  title: string;
  /** `<pack> <version>` when the document was stamped against a design pack. */
  pack?: string | undefined;
  versions: HtmlAppVersion[];
}

export interface ViewportPreset {
  id: "phone" | "tablet" | "desktop" | "fit";
  label: string;
  /** Layout width in px; 0 is the stage's own width. */
  width: number;
  key: string;
}

export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  { id: "phone", label: "Phone 390", width: 390, key: "1" },
  { id: "tablet", label: "Tablet 820", width: 820, key: "2" },
  { id: "desktop", label: "Desktop 1440", width: 1440, key: "3" },
  { id: "fit", label: "Fit", width: 0, key: "0" },
];

/** Bounds on guest sends (docs/widget-html.md §10). */
export const GUEST_SEND_LIMIT = {
  chars: 2000,
  pending: 1,
  perWindow: 3,
  windowSeconds: 30,
} as const;

export function versionOf(app: HtmlApp, n: number): HtmlAppVersion {
  return app.versions.find((v) => v.version === n) ?? app.versions[app.versions.length - 1]!;
}

export function sizeLabel(html: string): string {
  return `${(new TextEncoder().encode(html).length / 1024).toFixed(1)} KB`;
}
