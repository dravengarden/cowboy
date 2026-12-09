import { test, expect } from "bun:test";
import type { KvStorage } from "@cowboy/state-store";
import {
  activeTheme,
  applyThemeToDocument,
  createThemeRuntime,
  THEME_SETTINGS_KEY,
} from "./runtime";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  resolvedTheme,
  themeForAppearance,
} from "./registry";
import { TOKEN_KEYS } from "./types";

function memory(entries: Record<string, string> = {}): KvStorage {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test("migrates old Curlseal appearance to Matrix default and leaves the app icon untouched", () => {
  const storage = memory({ "cowboy-theme-mode": "dark", "cowboy-app-icon-v2": "curlseal-042" });
  const runtime = createThemeRuntime(storage);
  expect(runtime.settings.get()).toEqual({
    mode: "dark",
    darkThemeId: DEFAULT_DARK_THEME_ID,
    lightThemeId: DEFAULT_LIGHT_THEME_ID,
  });
  expect(storage.getItem("cowboy-app-icon-v2")).toBe("curlseal-042");
  expect(JSON.parse(storage.getItem(THEME_SETTINGS_KEY)!)).toEqual(runtime.settings.get());
  runtime.setMode("light");
  expect(createThemeRuntime(storage).settings.get().mode).toBe("light");
});

test("system mode follows the OS and previews cross appearances without persistence", () => {
  const storage = memory();
  const runtime = createThemeRuntime(storage);
  const active = (system: "dark" | "light") =>
    activeTheme(runtime.settings.get(), system, runtime.preview.get());
  expect(active("dark").id).toBe(DEFAULT_DARK_THEME_ID);
  expect(active("light").id).toBe(DEFAULT_LIGHT_THEME_ID);
  const before = storage.getItem(THEME_SETTINGS_KEY);
  runtime.previewTheme(DEFAULT_LIGHT_THEME_ID);
  expect(active("dark").appearance).toBe("light");
  expect(storage.getItem(THEME_SETTINGS_KEY)).toBe(before);
  expect(createThemeRuntime(storage).preview.get()).toBeNull();
  runtime.previewTheme(null);
  expect(active("dark").id).toBe(DEFAULT_DARK_THEME_ID);
  runtime.setThemeForAppearance("dark", DEFAULT_LIGHT_THEME_ID);
  expect(runtime.settings.get().darkThemeId).toBe(DEFAULT_DARK_THEME_ID);
  runtime.setMode("light");
  expect(active("dark").id).toBe(DEFAULT_LIGHT_THEME_ID);
});

test("invalid saved ids fall back to their own appearance", () => {
  const storage = memory({
    [THEME_SETTINGS_KEY]: JSON.stringify({
      mode: "other",
      darkThemeId: DEFAULT_LIGHT_THEME_ID,
      lightThemeId: "missing",
    }),
  });
  expect(createThemeRuntime(storage).settings.get()).toEqual({
    mode: "system",
    darkThemeId: DEFAULT_DARK_THEME_ID,
    lightThemeId: DEFAULT_LIGHT_THEME_ID,
  });
});

test("publishes every custom property once and only rewrites changed ones", () => {
  const props = new Map<string, string>();
  let writes = 0;
  const style = {
    colorScheme: "",
    getPropertyValue: (key: string) => props.get(key) ?? "",
    setProperty: (key: string, value: string) => {
      writes++;
      props.set(key, value);
    },
  };
  const root = { style } as unknown as HTMLElement;
  const dark = resolvedTheme(themeForAppearance("dark"));
  const light = resolvedTheme(themeForAppearance("light"));
  applyThemeToDocument(dark, root);
  expect(writes).toBe(TOKEN_KEYS.length);
  expect(style.colorScheme).toBe("dark");
  applyThemeToDocument(dark, root);
  expect(writes).toBe(TOKEN_KEYS.length);
  applyThemeToDocument(light, root);
  expect(writes).toBe(
    TOKEN_KEYS.length + TOKEN_KEYS.filter((key) => dark.tokens[key] !== light.tokens[key]).length,
  );
  expect(style.colorScheme).toBe("light");
  expect(props.get("--cb-surface-canvas")).toBe(light.nested.surface.canvas);
});
