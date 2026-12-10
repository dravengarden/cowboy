// Public surface of Matrix's business-free React + MUI app-shell component.
export { DetentSheet, type DetentSheetProps } from "./detent-sheet.tsx";
export { ScrollEdges } from "./scroll-edges.tsx";
export { READER_TOP_FROST_FADE, readerTopEdge, readerTopFrost, readerTopInset } from "./reader-top-edge.ts";
export { FLOATING_CONTROLS_BOTTOM, floatingIslandSurfaceSx, readerBottomEdge } from "./reader-bottom-edge.ts";
export {
  haptic,
  type HapticNotification,
  type HapticStyle,
  notificationHaptic,
  prepareSelectionHaptic,
  selectionHaptic,
} from "./haptics.ts";
export { type HapticDelegationOptions, installHaptics } from "./haptic-delegation.ts";
export {
  isAnyDetentSheetOpen,
  markDetentSheetOpen,
  subscribeAnyDetentSheetOpen,
  useAnyDetentSheetOpen,
} from "./detent-sheet-open.ts";
export {
  BottomSheet,
  type BottomSheetProps,
  FloatingActionIsland,
  type MobileSheetAction,
  MobileSheetActionGroup,
  MobileSheetDismiss,
} from "./bottom-sheet.tsx";
export { SettingsSheet, type SettingsSheetProps, ThemeModeControl } from "./settings-sheet.tsx";
export { NavShell, type NavShellApi, type NavShellProps } from "./nav-shell.tsx";
export {
  type AutoUpdateOptions,
  type AutoUpdateState,
  type Banner,
  type BannerKind,
  ConnectionBanner,
  type ConnectionBannerProps,
  type ConnectionStore,
  type ConnectionStoreOptions,
  createConnectionStore,
  UpdateActionPill,
  type UpdateDownload,
  useAutoUpdate,
} from "./connection-banner.tsx";
export {
  tickUpdateCountdown,
  updateAllowed,
  type UpdateCountdown,
  type UpdateGate,
  type UpdateIntent,
  type UpdatePhase,
  updateReloadsNow,
} from "./update-policy.ts";
export {
  updateFillShare,
  updateFillSx,
  updateHairlineSx,
  updatePercentLabel,
  updateShowsHairline,
} from "./update-presentation.ts";
export {
  type GalleryImage,
  type GalleryInlineSvg,
  type GalleryMedia,
  ImageLightbox,
  type ImageLightboxProps,
} from "./image-lightbox.tsx";
export { createSharedTheme, type SharedThemeOptions } from "./theme.ts";
export { type ThemeModeState, useThemeMode } from "./theme-mode.ts";
export type { ThemeChoice, ThemeMode } from "./theme-types.ts";
export { type SplashHtml, splashHtml, type SplashOptions } from "./splash.ts";
export {
  compareNativeVersions,
  getNativeAppVersion,
  type NativeReleaseChannel,
  type NativeReleaseChannelKind,
  type NativeReleaseManifest,
  NativeReleaseUpdatePrompt,
  type NativeReleaseUpdatePromptProps,
  openNativeReleaseUrl,
} from "./native-release-update.tsx";
export * from "./sheet-context-dock";
export * from "./sheet-context-summary";
export * from "./ui-response.ts";
