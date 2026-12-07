import { expect, test } from "bun:test";
import type { SessionAction } from "./agentCommands";
import { type ComposerModal, type ComposerSurfaces, composerSurfacesReducer } from "./composerSurfaces.ts";

type OpenModal = Exclude<ComposerModal, { kind: "none" }>;
const anchor = {} as HTMLElement;
const none: ComposerModal = { kind: "none" };
const toolbar: OpenModal = { kind: "toolbarSettings" };
const context: OpenModal = { kind: "context", action: { kind: "reset" } as SessionAction };
const delivery: OpenModal = { kind: "delivery", anchor };
const stop: OpenModal = { kind: "stop" };
const at = (modal: ComposerModal, fullscreen = false): ComposerSurfaces => ({ fullscreen, modal });

test("opening a surface replaces whatever was open and keeps full-screen", () => {
  for (const before of [none, toolbar, context, delivery]) {
    for (const next of [toolbar, context, delivery, stop]) {
      expect(composerSurfacesReducer(at(before, true), { type: "open", modal: next })).toEqual(at(next, true));
    }
  }
});

test("a close dismisses only the surface it names", () => {
  expect(composerSurfacesReducer(at(toolbar), { type: "close", kind: "toolbarSettings" })).toEqual(at(none));
  // The picker's Stop replaces it with the stop confirmation; the picker's own
  // close arriving afterwards must not dismiss that confirmation.
  const stopping = composerSurfacesReducer(at(delivery, true), { type: "open", modal: stop });
  expect(composerSurfacesReducer(stopping, { type: "close", kind: "delivery" })).toBe(stopping);
});

test("full-screen is independent of the slot", () => {
  const picking = at(delivery);
  expect(composerSurfacesReducer(picking, { type: "fullscreen", open: true })).toEqual(at(delivery, true));
  const expanded = at(none, true);
  expect(composerSurfacesReducer(expanded, { type: "fullscreen", open: true })).toBe(expanded);
  expect(composerSurfacesReducer(expanded, { type: "fullscreen", open: false })).toEqual(at(none));
});

test("a context reset closes full-screen while keeping active modal surfaces", () => {
  expect(composerSurfacesReducer(at(none, true), { type: "contextReset" })).toEqual(at(none));
  expect(composerSurfacesReducer(at(toolbar, true), { type: "contextReset" })).toEqual(at(toolbar));
  const settled = at(toolbar);
  expect(composerSurfacesReducer(settled, { type: "contextReset" })).toBe(settled);
});
