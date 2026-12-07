/**
 * Storybook Review options passed to @columbus/storybook-addon-apple-device.
 * Kept in their own module so web tests can pin them against the app.
 */
export const COWBOY_REVIEW_OPTIONS = {
  /** Global the iOS native shell sets (web/src/nativeShell.ts). */
  nativeShellFlag: "__cowboyNativeShell",
  /** Must equal UNRELIABLE_VIEWPORT_OVERLAP_RATIO (web/src/keyboardGeometry.ts). */
  keyboardDetectRatio: 0.55,
  /**
   * Review leader chord (modifiers + KeyboardEvent.code). Matrix binds no
   * Control+Backquote: the Desktop leader is Space / Cmd+K / Alt+K, Vim maps
   * only Control+letters and a few named keys, and the composer keymaps have
   * no Backquote chord.
   */
  leader: "Control+Backquote",
} as const;
