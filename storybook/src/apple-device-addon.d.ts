// The addon is resolved from APPLE_DEVICE_ADDON_PATH at build time (see
// .storybook/main.ts), so its published types are not on the type-check path.
// These declarations cover the subset Cowboy uses.
declare module "@columbus/storybook-addon-apple-device" {
  import type { AddonTypes, PreviewAddon } from "storybook/internal/csf";
  export default function addonAppleDevice(): PreviewAddon<AddonTypes>;
}

declare module "@columbus/storybook-addon-apple-device/review" {
  export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

  export interface RuntimeSettingSchema {
    key: string;
    label: string;
    type: "select" | "boolean" | "number" | "text";
    options?: Array<string | number | boolean>;
    min?: number;
    max?: number;
    step?: number;
    group?: string;
  }

  export interface RuntimeActionSchema {
    key: string;
    label: string;
    group?: string;
  }

  export interface RuntimeSchema {
    settings: RuntimeSettingSchema[];
    actions: RuntimeActionSchema[];
  }

  export interface ReviewRuntime {
    describe(): RuntimeSchema;
    applySettings(patch: Record<string, Json>): Record<string, Json> | Promise<Record<string, Json>>;
    runAction(action: string): void | Promise<void>;
    currentSettings?(): Record<string, Json>;
  }

  export interface ResolvedReviewView {
    spec: { device: string; orientation: "portrait" | "landscape"; shell: "browser" | "pwa" | "native" };
    surface: "mobile" | "tablet" | "desktop";
    touch: boolean;
    displayMode: "browser" | "standalone";
  }

  export function isReviewMode(): boolean;
  export function getReviewDevice(): ResolvedReviewView | null;
  export function registerReviewRuntime(runtime: ReviewRuntime): () => void;
  export function updateReviewArgs(patch: Record<string, Json>): boolean;
}
