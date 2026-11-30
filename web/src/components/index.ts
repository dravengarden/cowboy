// Public components entrypoint (`cowboy-web/components`, design/app/pack.yaml).
// Scenes under src/ux import real components only from here; every component
// export declares its layer with `@ux-role`. Add a component when a scene
// needs it, after splitting it into a View that renders from props.
export { CowboyThemeProvider } from "../CowboyThemeProvider";
export type { CowboyThemeProviderProps } from "../CowboyThemeProvider";
export { DesktopModal } from "../desktop/DesktopModal";
export { ConfirmSheet, Sheet } from "../Sheet";
export type { ConfirmSheetAction } from "../Sheet";
export { MessageBubble, ToolCard } from "../TranscriptItems";
export type { ContentChunk, RenderItem } from "../derive";
export { WidgetCard } from "../widgets/WidgetView";
export type { WidgetCardProps } from "../widgets/WidgetView";
