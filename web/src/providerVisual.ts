import { parseColor, relativeLuminance } from "./ui/themes/color";
import { currentProviderEntry } from "./providerCatalogRegistry";
import {
  providerSurfaceColor,
  providerSurfaceColors,
  type ProviderVisual,
} from "./visualHostMap.ts";

export type ThemeMode = "light" | "dark";
export type { ProviderVisual } from "./visualHostMap.ts";
export { applyVisualHostPlugins } from "./visualHostMap.ts";

/** Relative luminance of a #RRGGBB accent, or null when the token is not hex. */
export function providerAccentLuminance(accent: string): number | null {
  if (!/^#[0-9a-f]{6}$/i.test(accent.trim())) return null;
  return relativeLuminance(parseColor(accent));
}

/** Keep monochrome Provider marks readable on both papers. Grok cream #E8E4DC
 *  vanishes on light Settings/transcript paper the same way #18181B vanished
 *  on dark paper. */
export function readableProviderAccent(
  accent: string,
  mode: ThemeMode,
  fallback: string,
): string {
  const luminance = providerAccentLuminance(accent);
  if (luminance === null) return accent;
  if (mode === "dark") return luminance < 0.25 ? fallback : accent;
  if (luminance <= 0.55) return accent;
  const authored = accent.trim().toLowerCase();
  for (const pair of Object.values(providerSurfaceColors())) {
    if (pair.dark.primary.toLowerCase() === authored) return pair.light.primary;
  }
  return fallback;
}

export function providerVisual(
  provider: string,
  mode: ThemeMode,
  providerVersion?: string,
  providerDigest?: string,
): ProviderVisual {
  const authored = providerSurfaceColor(
    provider,
    providerVersion,
    providerDigest,
  );
  if (authored) return authored[mode];
  const packaged = currentProviderEntry(
    provider,
    providerVersion,
    providerDigest,
  );
  if (packaged) {
    return {
      primary: packaged.manifest.display.accent,
      secondary: packaged.manifest.display.secondary_accent,
    };
  }
  return {
    primary: "var(--cb-status-neutral-fg)",
    secondary: "var(--cb-text-secondary)",
  };
}
