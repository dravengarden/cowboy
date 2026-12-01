// Public pure-component entrypoint (`cowboy-web/components`; see docs/design-primitives.md).
// Storybook 11 stories and composed prototypes import real Cowboy-level and
// Provider-level views from here so accepted prototypes ship with zero drift.
export { CowboyThemeProvider } from "../CowboyThemeProvider";
export type { CowboyThemeProviderProps } from "../CowboyThemeProvider";
export { DesktopModal } from "../desktop/DesktopModal";
export { DesktopShortcutBar } from "../desktop/DesktopShortcutBar";
export type { DesktopShortcutGroup, DesktopShortcutSlot } from "../desktop/DesktopShortcutBar";
export { MobileSessionsDock } from "../MobileSessionsDock";
export { ProviderQuotaStatusRow } from "../ProviderQuotaStatus";
export { ProviderMark, ProviderMarkStack, ProviderSurface } from "../ProviderSurface";
export { ProviderThoughtSteps } from "../ProviderTranscript";
export { ConfirmSheet, Sheet } from "../Sheet";
export type { ConfirmSheetAction } from "../Sheet";
export { ShortcutKeycap } from "../ShortcutKeycap";
export type { ShortcutKeycapAvailability, ShortcutKeycapVariant } from "../ShortcutKeycap";
export { StatusChip } from "../StatusChip";
export { ThoughtCard } from "../ThoughtCard";
export { MessageBubble, ToolCard } from "../TranscriptItems";
export type { ContentChunk, RenderItem } from "../derive";
export { WidgetCard } from "../widgets/WidgetView";
export type { WidgetCardProps } from "../widgets/WidgetView";
