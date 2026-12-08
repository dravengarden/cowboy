/** Real Desktop App over the existing isolated composer-surfaces fixture.
 * The update and outage inputs are synthetic; no connection to a Controller,
 * credentials or real reload is needed to exercise Layer N. */
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { StrictMode, useState, useSyncExternalStore } from "react";
import { Box } from "@mui/material";
import { BrowserProductTheme } from "../../browserProductTheme";
import { SurfaceScope } from "../../surface/SurfaceProfile";
import {
  applyDocumentFontScale,
  FONT_SCALE_DEFAULT,
  LINE_HEIGHT_DEFAULT,
} from "../../readingSettings";
import { mountComposerSurfacesKeyboardAcceptance } from "../../composerSurfacesBrowserConformance";
import { conn } from "../../clientConnection";
import { notify, outage, rt, setState } from "../../store/state";
import { DocumentNotifications } from "../../documents/DocumentNotifications";
import { recordUndo } from "../../undoActions";
import { UndoHistoryHost } from "../../UndoHistorySheet";
import { NotificationSettingsContent } from "../../NotificationSettings";
import { ModalLayer, Overlay } from "../workbench";
import { ToastStack, ToastSurface } from "./index";
import { setDesktopToastPlacement } from "./toastPlacement";
import { uiSize, UI_FONT_FAMILY, UI_RADIUS } from "../tokens/designTokens";
import { tokenVar } from "../themes/variables";

const BUILD = "/assets/main-CU_zI0Zg.js";

function desktopPointer() {
  // CDP's isolated headless context reports no hover/pointer. Match the
  // Desktop keyboard-acceptance harness, not a Mobile user agent.
  const native = globalThis.matchMedia;
  globalThis.matchMedia = (query) => {
    if (!/\((?:any-)?pointer:|\(hover:/.test(query)) return native.call(globalThis, query);
    return {
      matches: query.includes("(pointer: fine)") || query.includes("(hover: hover)"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => true,
    };
  };
}

/** Separate React root to exercise the actual root-level document notice
 * producer alongside the independently mounted stage/app notice producers. */
function ExtraNotices({ actions }: { actions: string[] }) {
  const [approval, setApproval] = useState(true);
  const dismiss = () => {
    actions.push("dismiss approval");
    setApproval(false);
  };
  return (
    <>
      <DocumentNotifications />
      <UndoHistoryHost />
      {approval && (
        <ToastStack>
          <ToastSurface
            variant="approval"
            title="Approval requested"
            detail="Review this command before allowing the agent to proceed."
            body={
              <Box
                component="code"
                sx={{
                  display: "block",
                  p: uiSize(8),
                  borderRadius: `${UI_RADIUS.control}px`,
                  bgcolor: tokenVar("surface.inset"),
                  color: tokenVar("text.primary"),
                  border: `1px solid ${tokenVar("border.default")}`,
                  fontFamily: UI_FONT_FAMILY.mono,
                }}
              >
                git status --short
              </Box>
            }
            actions={[
              {
                label: "Allow once",
                kind: "primary",
                onClick: () => {
                  actions.push("allow");
                  setApproval(false);
                },
              },
              { label: "Details", kind: "secondary", onClick: () => actions.push("details") },
              { label: "Dismiss", kind: "dismiss", onClick: dismiss },
            ]}
            durationMs={500}
            persistent
            onDismiss={dismiss}
          />
        </ToastStack>
      )}
    </>
  );
}

export async function mountToastBrowserConformance() {
  desktopPointer();
  applyDocumentFontScale(document.documentElement, FONT_SCALE_DEFAULT, LINE_HEIGHT_DEFAULT);
  const actions: string[] = [];
  const listeners = new Set<() => void>();
  const update = { kind: "update", version: BUILD } as const;
  let banner: typeof update | undefined;
  const read = () => banner;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  conn.useConnectionBanner = function useFixtureBanner() {
    return useSyncExternalStore(subscribe, read, read);
  };
  conn.downloadUpdate = async (progress) => {
    progress(1, 1);
    return "ready";
  };
  conn.reloadIntoUpdate = async () => {
    actions.push("reload");
  };

  await mountComposerSurfacesKeyboardAcceptance();
  outage.markLive();
  outage.begin();
  outage.countFailure();
  outage.countFailure();
  setState({ ...rt.state, connected: false });
  banner = update;
  for (const listener of listeners) listener();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let openSettings = () => {};
  function FixtureSettings() {
    // The App acceptance harness deliberately has no ProductAuthGate. Use the
    // real Notifications content inside the normal modal primitive instead
    // of starting a sign-in just to navigate to a preference.
    const [open, setOpen] = useState(false);
    openSettings = () => setOpen(true);
    if (!open) return null;
    const close = () => setOpen(false);
    return (
      <Box sx={{ position: "fixed", inset: 0, zIndex: 1300 }}>
        <ModalLayer onDismiss={close} closeOnEscape>
          <Overlay
            intent="form"
            size="compact"
            title="Notification preferences"
            onClose={close}
          >
            <NotificationSettingsContent embedded />
          </Overlay>
        </ModalLayer>
      </Box>
    );
  }
  flushSync(() =>
    root.render(
      <StrictMode>
        <SurfaceScope
          profile={{
            kind: "desktop",
            input: "keyboard-pointer",
            touchCapable: false,
            finePointer: true,
            hover: true,
          }}
        >
          <BrowserProductTheme>
            <ExtraNotices actions={actions} />
            <FixtureSettings />
          </BrowserProductTheme>
        </SurfaceScope>
      </StrictMode>,
    ),
  );

  return {
    actions,
    publishSuccess: () => recordUndo("Draft moved to Trash", []),
    publishWarning: () => notify("Retry limit reached", "warning"),
    setPlacement: setDesktopToastPlacement,
    openSettings: () => openSettings(),
    dispose: () => {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}
