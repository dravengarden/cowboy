import { test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeProvider, createTheme } from "@mui/material";
import { assert, assertStringIncludes } from "../../../../tools/test-assert";
import { UI_BORDER, UI_ICON, UI_RADIUS, UI_TYPE, uiSize } from "../tokens/designTokens";
import { WidgetChip, type WidgetChipVariant } from "./WidgetChip";
import { WidgetField } from "./WidgetField";
import { OptionList } from "./OptionList";
import { WidgetFrame, WidgetEvidence } from "./WidgetFrame";
import { tokenVar } from "../themes/variables";

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(createElement(ThemeProvider, { theme: createTheme() }, element));
}

test("widget frame geometry, surface and evidence measure are the canonical kit", () => {
  for (const [variant, measure, border, radius] of [
    ["request", uiSize(760), UI_BORDER.default, `${UI_RADIUS.panel}px`],
    ["report", uiSize(960), UI_BORDER.subtle, uiSize(UI_RADIUS.control)],
    ["nested", "100%", UI_BORDER.subtle, `${UI_RADIUS.control}px`],
  ] as const) {
    const html = render(createElement(WidgetFrame, { variant }, "card"));
    assertStringIncludes(html, `max-width:${measure}`);
    assertStringIncludes(html, `border:${border}`);
    assertStringIncludes(html, `border-radius:${radius}`);
  }
  const evidence = render(createElement(WidgetEvidence, { mono: true }, "command"));
  assertStringIncludes(evidence, "<pre");
  assertStringIncludes(evidence, "white-space:pre;");
  assertStringIncludes(evidence, `font-size:${UI_TYPE.md}`);
  assertStringIncludes(evidence, `max-height:min(30vh, ${uiSize(260)})`);
});

test("chips retain the same geometry and inactive keycaps when disabled, across all variants", () => {
  for (const variant of ["primary", "secondary", "danger", "ghost"] satisfies WidgetChipVariant[]) {
    for (const disabled of [false, true]) {
      const html = render(
        createElement(
          WidgetChip,
          {
            variant,
            disabled,
            shortcut: "␣AY",
            "data-fixture-choice": "yes",
          },
          "Allow once",
        ),
      );
      assertStringIncludes(html, `min-height:${uiSize(24)}`);
      assertStringIncludes(html, 'data-fixture-choice="yes"');
      assertStringIncludes(html, `data-shortcut-state="${disabled ? "inactive" : "available"}"`);
      if (disabled) {
        assertStringIncludes(html, `background-color:${tokenVar("surface.subtle")}`);
        assertStringIncludes(html, `color:${tokenVar("text.muted")}`);
        assertStringIncludes(html, `border:${UI_BORDER.subtle}`);
        assertStringIncludes(html, "opacity:1");
        assertStringIncludes(html, 'disabled=""');
      }
    }
  }
  const busy = render(createElement(WidgetChip, { busy: true }, "Submit"));
  assertStringIncludes(busy, 'aria-busy="true"');
  assertStringIncludes(busy, `width:${UI_ICON.xs}`);
  const link = render(
    createElement(WidgetChip, { href: "https://example.invalid", target: "_blank" }, "Open"),
  );
  assertStringIncludes(link, "<a");
  assertStringIncludes(link, 'href="https://example.invalid"');
});

test("option list has native radio/checkbox controls, stable selection and scope, and touch targets", () => {
  const props = {
    options: [
      { value: "one", title: "One", data: { "data-elicitation-choice": "" } },
      { value: "two", title: "Two", preview: "preview" },
    ],
    selected: ["one"],
    onToggle: () => {},
    ariaLabel: "Choose",
    focusDefault: "one",
  };
  const compact = render(createElement(OptionList, props));
  assertStringIncludes(compact, 'role="radiogroup"');
  assertStringIncludes(compact, 'type="radio"');
  assertStringIncludes(compact, 'data-selected="true"');
  assertStringIncludes(compact, 'data-desktop-focus-default=""');
  assertStringIncludes(compact, `min-height:${uiSize(28)}`);
  assertStringIncludes(compact, 'data-elicitation-preview="closed"');
  assertStringIncludes(compact, 'data-shortcut-state="inactive"');
  const touch = render(
    createElement(OptionList, { ...props, density: "touch", multiple: true, disabled: true }),
  );
  assertStringIncludes(touch, 'role="group"');
  assertStringIncludes(touch, 'type="checkbox"');
  assertStringIncludes(touch, 'data-selected="true"');
  assertStringIncludes(touch, "min-height:44px");
  assert(!touch.includes("data-ui-keycap"));
});

test("compact field keeps native labels and touch text remains 16 CSS pixels", () => {
  const desktop = render(createElement(WidgetField, { ariaLabel: "Secret", type: "password" }));
  assertStringIncludes(desktop, 'aria-label="Secret"');
  assertStringIncludes(desktop, 'type="password"');
  assertStringIncludes(desktop, `min-height:${uiSize(28)}`);
  const touch = render(
    createElement(WidgetField, { ariaLabel: "Note", multiline: true, density: "touch" }),
  );
  assertStringIncludes(touch, "min-height:44px");
  assertStringIncludes(touch, "font-size:16px");
  assertStringIncludes(touch, "<textarea");
});
