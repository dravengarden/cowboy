// Isolated choice-inspector keyboard checks for the widget browser suite.
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CssBaseline } from "@mui/material";
import { BrowserProductTheme } from "../browserProductTheme";
import { isMac } from "../platform";
import { SurfaceContext, type SurfaceProfile } from "../surface/SurfaceProfile";
import { DesktopWorkspaceProvider } from "../desktop/DesktopWorkspaceController";
import { DesktopCommandProvider } from "../desktop/commands/DesktopCommandProvider";
import { DesktopEscapeGuardFixture } from "../desktop/DesktopEscapeGuardFixture";
import WidgetView from "./WidgetView";
import { parseWidgetValue } from "./widgetDocument";
import { setInteractionTransport } from "./widgetInteractions";

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

async function waitFor<T>(probe: () => T | null | undefined, label: string): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const found = probe();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out: ${label}`);
}

export async function pressWidget(key: string, code: string, extra: KeyboardEventInit = {}) {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...extra }),
  );
  await new Promise((resolve) => setTimeout(resolve, 25));
}

export async function inspectorChoiceChecks(
  container: HTMLElement,
  value: unknown,
  desktop: SurfaceProfile,
): Promise<void> {
  const parsed = parseWidgetValue(value);
  check(parsed.ok, "inspector choice fixture");
  const calls: { values: string[]; message_sha256?: string }[] = [];
  setInteractionTransport(async (_session, _widget, request) => {
    calls.push(request);
    return { status: 200, body: { message: "Inspector choice", message_sha256: "preview" } };
  });
  const root = createRoot(container);
  try {
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={desktop}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopEscapeGuardFixture>
              <DesktopWorkspaceProvider>
                <DesktopCommandProvider>
                  <WidgetView
                    document={parsed.document}
                    verified
                    interaction={{
                      sessionId: "s",
                      widgetId: "w",
                      revision: 1,
                      closed: false,
                      decided: {},
                    }}
                  />
                </DesktopCommandProvider>
              </DesktopWorkspaceProvider>
            </DesktopEscapeGuardFixture>
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
    const opener = await waitFor(
      () => container.querySelector<HTMLElement>("[data-widget-open]"),
      "inspector Open",
    );
    opener.click();
    const inspector = await waitFor(
      () => document.querySelector<HTMLElement>("[data-widget-inspector]"),
      "choice inspector",
    );
    const options = [
      ...inspector.querySelectorAll<HTMLInputElement>('[data-widget-choice="cache"] input'),
    ];
    options[0]!.focus();
    await pressWidget("2", "Digit2");
    check(options[1]!.checked, "inspector digit picks second option");
    await pressWidget("Enter", "Enter", isMac ? { metaKey: true } : { ctrlKey: true });
    await waitFor(
      () => document.querySelector("[data-widget-confirm-message]"),
      "inspector submit previews",
    );
    check(
      calls.length === 1 && calls[0]!.values[0] === "logs" && !calls[0]!.message_sha256,
      "inspector Mod+Enter only previews the selected choice",
    );
  } finally {
    root.unmount();
    setInteractionTransport(null);
  }
}
