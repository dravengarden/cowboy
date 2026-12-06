import { COMMUNITY_THEMES } from "./community";
import { DRAVEN_GARDEN_DARK, DRAVEN_GARDEN_LIGHT } from "./dravenGarden";
import { resolveTheme } from "./resolve";
import type { ResolvedTheme, ThemeAppearance, ThemeDefinition } from "./types";

export const DEFAULT_DARK_THEME_ID = "draven-garden-dark";
export const DEFAULT_LIGHT_THEME_ID = "draven-garden-light";
export const THEMES: readonly ThemeDefinition[] = [
  DRAVEN_GARDEN_DARK,
  DRAVEN_GARDEN_LIGHT,
  ...COMMUNITY_THEMES,
];

export function themeById(id: string): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}

export function defaultThemeId(appearance: ThemeAppearance): string {
  return appearance === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID;
}

const cache = new WeakMap<ThemeDefinition, ResolvedTheme>();
export function resolvedTheme(def: ThemeDefinition): ResolvedTheme {
  const cached = cache.get(def);
  if (cached) return cached;
  const theme = resolveTheme(def);
  cache.set(def, theme);
  return theme;
}

/** A stale/missing slot never silently switches the user's chosen appearance. */
export function themeForAppearance(appearance: ThemeAppearance, id?: string): ThemeDefinition {
  const def = id ? themeById(id) : undefined;
  return def?.appearance === appearance
    ? def
    : appearance === "dark"
      ? DRAVEN_GARDEN_DARK
      : DRAVEN_GARDEN_LIGHT;
}
