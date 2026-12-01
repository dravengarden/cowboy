// Public pure-component entrypoint (`cowboy-web/components`; see docs/design-primitives.md).
// Storybook 11 stories and composed prototypes import real Cowboy-level and
// Provider-level views from here so accepted prototypes ship with zero drift.

// Foundations & Theme
export { CowboyThemeProvider } from "../CowboyThemeProvider";
export type { CowboyThemeProviderProps } from "../CowboyThemeProvider";

// Tier 0 — App Shell Primitives
export {
  BottomSheet,
  ConnectionBanner,
  DetentSheet,
  ScrollEdges,
  SettingsSheet,
} from "@cowboy/app-shell";

// Desktop Workbench, Modals, Shortcuts, Run Config & Usage
export {
  DesktopApprovalDockView,
  type DesktopApprovalDockChoice,
} from "../desktop/DesktopApprovalDock";
export {
  DesktopLeaderMenuView,
  type DesktopLeaderMenuEntry,
  type DesktopLeaderMenuGroup,
} from "../desktop/commands/DesktopLeaderMenu";
export { DesktopModal } from "../desktop/DesktopModal";
export { DesktopPanel } from "../desktop/DesktopPanel";
export {
  DesktopPromptBufferBar,
  type DesktopPromptBufferBarProps,
} from "../desktop/DesktopPromptBufferBar";
export { DesktopShortcutBar } from "../desktop/DesktopShortcutBar";
export type {
  DesktopShortcutGroup,
  DesktopShortcutSlot,
} from "../desktop/DesktopShortcutBar";
export {
  ConfigOptionControl,
  RecommendedPresetControls,
} from "../desktop/RunConfigControls";
export {
  RunConfigurationDialogView,
  type RunConfigurationDialogViewProps,
} from "../desktop/RunConfigurationDialog";
export {
  UsageGroupedSegment,
  usageGroupRows,
  type UsageGroupCell,
  type UsageGroupRow,
} from "../desktop/UsageGroupedSegment";
export { ShortcutKeycap } from "../ShortcutKeycap";
export type {
  ShortcutKeycapAvailability,
  ShortcutKeycapVariant,
} from "../ShortcutKeycap";

// Mobile Workbench, Docks & Sheets
export {
  MobileComposerAccessoryButton,
  MobileComposerAccessoryDock,
  MobileComposerEditingBar,
  MobileComposerFixedActionSlot,
} from "../MobileComposerAccessoryDock";
export { MobileDecisionActions } from "../MobileDecisionActions";
export { MobileSessionsDock } from "../MobileSessionsDock";
export { SegmentedTabs, type SegmentedTabOption } from "../SegmentedTabs";
export { ConfirmSheet, Sheet } from "../Sheet";
export type { ConfirmSheetAction } from "../Sheet";

// Sessions & Metadata
export { SessionActionBadgeView } from "../SessionAttention";
export { SessionCacheSparkline } from "../SessionCacheSparkline";
export { SessionCallsBadgeView } from "../SessionCallsBadge";
export { SessionMachineBadge } from "../SessionMachineBadge";
export {
  SessionCacheGlyphView,
  SessionObligationBadgeView,
} from "../SessionOfflineBadges";
export { SessionRowTitleView } from "../SessionRowTitle";
export { StatusDot, statusColor, statusLabel } from "../SessionStatusDot";

// Transcript, Background Tasks & Approvals
export {
  ApprovalChoiceButtons,
  type ApprovalChoice,
} from "../ApprovalChoiceButtons";
export { BackgroundTasksBarView } from "../BackgroundTasksBar";
export { StatusChip } from "../StatusChip";
export { SubagentDetail, taskChipColor, taskToneColor } from "../SubagentCard";
export { PendingCallRow, TaskChip, taskTone } from "../TaskRow";
export { ThoughtCard } from "../ThoughtCard";
export { MessageBubble, ToolCard } from "../TranscriptItems";
export type { ContentChunk, RenderItem } from "../derive";

// Provider-Level Data-Driven Surfaces & Widgets
export { ProviderQuotaStatusRow } from "../ProviderQuotaStatus";
export {
  ProviderMark,
  ProviderMarkStack,
  ProviderSurface,
} from "../ProviderSurface";
export { ProviderThoughtSteps } from "../ProviderTranscript";
export { WidgetCard } from "../widgets/WidgetView";
export type { WidgetCardProps } from "../widgets/WidgetView";
