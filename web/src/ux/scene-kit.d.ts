// Types of @ux-pack/scene-kit 0.3 (packages/scene-kit/src/types.ts) for
// scenes. ux-pack is an external, opt-in tool (AGENTS.md "Design packs"), not
// a dependency of cowboy-web, so the app's own type check resolves the scene
// authoring types from this declaration. Scenes import types only; the
// runtime comes from ux-scene at build time. Keep it in step with the
// ux-pack release the packs target (design/app/pack.yaml specVersion).
declare module "@ux-pack/scene-kit" {
  import type { ComponentProps, ComponentType, JSXElementConstructor, ReactNode } from "react";

  export type SceneStatus = "exploring" | "accepted" | "implemented" | "rejected";

  export interface StateOption {
    id: string;
    label: string;
    viewports?: string[];
    args?: Record<string, unknown>;
  }

  export interface StateAxis {
    label: string;
    options: StateOption[];
    default?: string;
  }

  export interface UxParameters {
    title?: string;
    intent: string;
    status: SceneStatus;
    plan?: string;
    pack: string;
    new?: string[];
    decisions?: string[];
    ready?: "auto" | "manual";
    aliases?: Record<string, string>;
    viewports?: string[];
    themes?: Array<"light" | "dark">;
    states?: Record<string, StateAxis>;
    actions?: Record<string, { label: string; when?: Record<string, string[]> }>;
    panels?: Record<string, { label: string; kind?: "log" | "text" }>;
  }

  export interface ReviewState {
    viewport: string;
    theme: string;
    states: Record<string, string>;
    highlightNew: boolean;
    panels: Record<string, boolean>;
  }

  export interface UxReviewClient {
    state: ReviewState;
    framed: boolean;
    on(event: "state", fn: (s: ReviewState, prev?: ReviewState) => void): () => void;
    on(event: "action", fn: (id: string) => void): () => void;
    set(patch: Partial<Pick<ReviewState, "viewport" | "theme" | "states">>): void;
    panel(id: string): { log(...args: unknown[]): void; set(text: string): void; clear(): void };
  }

  export interface SceneContext<Args = Record<string, unknown>> {
    args: Args;
    parameters: { ux: UxParameters } & Record<string, unknown>;
    review: ReviewState;
    client?: UxReviewClient;
    id: string;
  }

  export type StoryFn = ComponentType;
  export type Decorator<Args = Record<string, unknown>> = (
    Story: StoryFn,
    context: SceneContext<Args>,
  ) => ReactNode;

  type AnyComponent = JSXElementConstructor<never>;
  type ArgsOf<C> = C extends AnyComponent ? ComponentProps<C> : Record<string, unknown>;

  export interface SceneMeta<C = unknown> {
    title: string;
    component?: C;
    decorators?: Decorator<ArgsOf<C>>[];
    args?: Partial<ArgsOf<C>>;
    parameters: { ux: UxParameters } & Record<string, unknown>;
    tags?: string[];
  }

  export interface Scene<C = unknown> {
    name?: string;
    args?: Partial<ArgsOf<C>>;
    render?: (args: ArgsOf<C>, context: SceneContext<ArgsOf<C>>) => ReactNode;
    decorators?: Decorator<ArgsOf<C>>[];
    parameters?: Record<string, unknown>;
    tags?: string[];
  }
}

// The scene runtime's global (packages/scene-kit/src/runtime.tsx): a scene
// declared with `ready: "manual"` calls `window.uxScene.ready()` itself,
// without importing @ux-pack/scene-kit/runtime, which cowboy-web cannot
// resolve.
interface Window {
  uxScene?: { ready(): void; id: string };
}
