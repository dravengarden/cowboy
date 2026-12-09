import { test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import { MenuItem } from "@mui/material";
import { CockpitTextField } from "../desktop/modalCockpitViews";
import { CreateFormPane, CreateContextSelectionField } from "./CreateSessionDesktopForm";
import { CreateVariantPicker } from "../CreateVariantPicker";
import { SurfaceScope } from "../surface/SurfaceProfile";
import { classifySurface } from "../surface/profile";

test("Create's Desktop fields use static labels and named native controls, not MUI notches", () => {
  const props = { label: "Title", value: "New session", helperText: "Clear to auto-name" };
  const desktop = renderToStaticMarkup(
    createElement(CockpitTextField, { ...props, cockpit: true }),
  );
  const legacy = renderToStaticMarkup(createElement(CockpitTextField, props));
  assert(desktop.includes("data-cockpit-field"));
  assert(desktop.includes('class="MuiFormLabel-root'));
  assert(!desktop.includes('class="MuiInputLabel-root'));
  assert(!desktop.includes("<fieldset"));
  assert(desktop.includes("aria-describedby="));
  assert(desktop.includes('value="New session"'));
  assert(legacy.includes("MuiInputLabel-root"));
  assert(legacy.includes("<fieldset"));
  assert(!legacy.includes("data-cockpit-field"));

  const select = renderToStaticMarkup(
    createElement(
      CockpitTextField,
      {
        cockpit: true,
        select: true,
        label: "Subscription",
        value: "work",
        helperText: "Available",
      },
      createElement(MenuItem, { value: "work" }, "Work"),
    ),
  );
  assert(select.includes('role="combobox"'));
  assert(select.includes("aria-labelledby="));
  assert(select.includes("data-ui-dropdown-caret"));
  assert(!select.includes("<fieldset"));
});

test("the context drill-down retains its opener and independent removable selections", () => {
  const html = renderToStaticMarkup(
    createElement(CreateContextSelectionField, {
      open: false,
      disabled: false,
      labels: [{ id: "one", label: "Design notes" }],
      onOpen: () => {},
      onRemove: () => {},
    }),
  );
  assert(html.includes("Context sessions (optional)"));
  assert(html.includes('aria-label="Select sessions"'));
  assert(html.includes('aria-haspopup="dialog"'));
  assert(html.includes("data-ui-opens"));
  assert(!html.includes("data-ui-dropdown-caret"));
  assert(html.includes("Design notes"));
});

test("only Desktop Create sections introduce panes, and the same children stay mounted", () => {
  const props = {
    pane: "provider",
    label: "Provider & Preset",
    section: "Runtime / Provider & Preset",
  };
  const child = createElement("button", { type: "button" }, "Choose");
  const desktop = renderToStaticMarkup(
    createElement(CreateFormPane, { ...props, desktop: true, children: child }),
  );
  const mobile = renderToStaticMarkup(
    createElement(CreateFormPane, { ...props, desktop: false, children: child }),
  );
  assert(desktop.includes('data-modal-pane="provider"'));
  assert(desktop.includes('data-modal-pane-focused="false"'));
  assert(desktop.includes("Runtime / Provider &amp; Preset"));
  assertEquals(mobile, '<button type="button">Choose</button>');
});

test("compact tabs keep the two original tab IDs, panel association and digit slots", () => {
  const html = renderToStaticMarkup(
    createElement(SurfaceScope, {
      profile: classifySurface({
        finePointer: true,
        hover: true,
        tabletWidth: false,
        touchCapable: false,
        desktopHost: true,
      }),
      children: createElement(CreateVariantPicker, {
        value: "folder",
        disabled: false,
        onChange: () => {},
        keyboard: true,
        cockpit: true,
        digitsAvailable: true,
      }),
    }),
  );
  for (const [variant, digit] of [
    ["session", 1],
    ["folder", 2],
  ]) {
    assert(html.includes(`id="create-${variant}-tab"`));
    assert(html.includes(`aria-keyshortcuts="${digit}"`));
  }
  assertEquals((html.match(/aria-controls="create-variant-panel"/g) ?? []).length, 2);
  assertEquals((html.match(/data-ui-keycap=""/g) ?? []).length, 2);
  assertEquals((html.match(/data-shortcut-state="available"/g) ?? []).length, 2);
});
