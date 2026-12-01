// The page's HTML stage on Desktop (docs/widget-html.md §8.2): the side panel
// beside the transcript, the immersive modal, and the confirmation of guest
// sends. `HtmlStageHost` wraps the Conversation pane's transcript once per
// page; `HtmlStage` is the stage container of one placement.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import { DesktopModal } from "../../desktop/DesktopModal";
import { copyText } from "../../clipboard";
import { relativeAge } from "../../syncStatus";
import { useServices } from "../../services/context";
import { currentAppIcon } from "../../appIcons";
import { appearancePalette } from "../../appearanceThemes";
import { createCowboyTheme } from "../../theme";
import { HtmlGuestFrame, useFrameBackground } from "./HtmlGuestFrame";
import { HtmlSendConfirmHost } from "./HtmlSendConfirm";
import { HtmlStageView } from "./HtmlStageView";
import { StageSplit } from "./StageSplit";
import { VIEWPORT_PRESETS } from "./htmlStageModel";

const RATIO_KEY = "cowboy:html-stage-ratio";

function storedRatio(): number {
  try {
    const value = Number(localStorage.getItem(RATIO_KEY));
    return value > 0 && value < 1 ? value : 0.6;
  } catch {
    return 0.6;
  }
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The stage of one placement (panel or immersive), keyboard-first.
 * @ux-role container
 * @ux-usage Rendered by HtmlStageHost; reads the page's stage store.
 * @ux-status experimental
 */
export function HtmlStage({
  placement,
}: {
  placement: "panel" | "immersive";
}): React.JSX.Element | null {
  const { htmlApps, clock } = useServices();
  const stage = htmlApps.stage;
  const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
  const appScheme = useTheme().palette.mode;
  const frameTheme = snapshot.frameTheme ?? appScheme;
  const background = useFrameBackground(frameTheme);
  const [showSource, setShowSource] = useState(false);
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    if (snapshot.toolbarRequest > 0) region.current?.focus();
  }, [snapshot.toolbarRequest]);
  const target = snapshot.target;
  if (!target) return null;
  const toggleTheme = (): void => stage.setFrameTheme(frameTheme === "dark" ? "light" : "dark");
  const copy = (): void => void copyText(snapshot.source ?? "");
  const save = (): void => {
    if (!snapshot.source) return;
    const base = target.title.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "document";
    download(`${base}-v${target.version}.html`, snapshot.source);
  };
  // Leaving immersive restores the panel, or closes where none fits (§8.2).
  const immersive = (): void => {
    if (placement === "panel") stage.move("immersive");
    else if (stage.panelFits) stage.move("panel");
    else stage.close();
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.target !== region.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const preset = VIEWPORT_PRESETS.find((p) => p.key === event.key);
    const handled = ((): boolean => {
      if (preset) stage.setPreset(preset.id);
      else if (event.key === "[" || event.key === "]")
        return true; // versions: step 5
      else if (event.key === "t") toggleTheme();
      else if (event.key === "r") stage.reload();
      else if (event.key === "s") setShowSource((s) => !s);
      else if (event.key === "y") copy();
      else if (event.key === "f") immersive();
      else if (event.key === "i" || event.key === "Enter") stage.focusFrame();
      else if (event.key === "Escape" && placement === "panel") stage.close();
      else return false;
      return true;
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const notice =
    snapshot.status === "running" && snapshot.message ? (
      <Alert severity="info" variant="outlined">
        {snapshot.message}
      </Alert>
    ) : undefined;
  return (
    <HtmlStageView
      title={target.title}
      handle={target.handle}
      version={target.version}
      age={target.publishedAtMs === null ? null : relativeAge(target.publishedAtMs, clock.now())}
      placement={placement}
      frameTheme={frameTheme}
      preset={snapshot.preset}
      scale={snapshot.scale}
      showSource={showSource}
      source={snapshot.source}
      notice={notice}
      frame={<HtmlGuestFrame placement={placement} background={background} />}
      regionRef={region}
      onKeyDown={onKeyDown}
      onPreset={(preset) => stage.setPreset(preset)}
      onFrameTheme={toggleTheme}
      onReload={() => stage.reload()}
      onToggleSource={() => setShowSource((s) => !s)}
      onCopySource={copy}
      onDownload={save}
      onToggleImmersive={immersive}
      onClose={() => stage.close()}
    />
  );
}

/** Page wiring of the stage: theme, locale, focus and page visibility. */
function useStageEnvironment(sessionId: string | null): void {
  const stage = useServices().htmlApps.stage;
  const theme = useTheme();
  useEffect(() => {
    stage.hosted += 1;
    return () => {
      stage.hosted -= 1;
      stage.close();
    };
  }, [stage]);
  useEffect(() => {
    const base = theme.typography.fontSize;
    stage.setEnvironment({
      appScheme: theme.palette.mode,
      themeFor: (scheme) =>
        scheme === theme.palette.mode
          ? theme
          : createCowboyTheme(appearancePalette(currentAppIcon(), scheme === "dark"), base),
      locale: navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  }, [stage, theme]);
  useEffect(() => {
    // A document of another session never stays on screen.
    const current = stage.getSnapshot().target;
    if (current && current.sessionId !== sessionId) stage.close();
  }, [stage, sessionId]);
  useEffect(() => {
    // The parent cannot see clicks inside the frame; it sees its own blur
    // with the frame focused (§5 step 3).
    const onBlur = (): void => {
      setTimeout(() => {
        if (document.activeElement?.matches("iframe[data-html-frame]")) stage.frameFocused();
      }, 0);
    };
    const onVisibility = (): void => stage.pageVisibility();
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [stage]);
}

/**
 * The Conversation pane's transcript with the page's HTML stage: the side
 * panel, the immersive modal and the guest-send confirmation.
 * @ux-role container
 * @ux-usage DesktopWorkspace wraps the transcript in it; scenes render it
 * with a fake stage store from `cowboy-web/services`.
 * @ux-status experimental
 */
export function HtmlStageHost({
  sessionId,
  children,
}: {
  sessionId: string | null;
  children: React.ReactNode;
}): React.JSX.Element {
  const stage = useServices().htmlApps.stage;
  const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
  useStageEnvironment(sessionId);
  const [ratio] = useState(storedRatio);
  const onRatio = useCallback((next: number): void => {
    try {
      localStorage.setItem(RATIO_KEY, String(next));
    } catch {}
  }, []);
  // Below 680 px of pane the panel is not offered: Fullscreen is immersive.
  const onFits = useCallback(
    (fits: boolean): void => {
      stage.panelFits = fits;
      if (!fits && stage.getSnapshot().placement === "panel") stage.move("immersive");
    },
    [stage],
  );
  // Leaving immersive restores the panel, or closes where none fits.
  const leaveImmersive = (): void => (stage.panelFits ? stage.move("panel") : stage.close());
  const target = snapshot.target;
  return (
    <>
      <StageSplit
        transcript={children}
        stage={snapshot.placement === "panel" ? <HtmlStage placement="panel" /> : null}
        initialRatio={ratio}
        onRatio={onRatio}
        onFits={onFits}
      />
      <DesktopModal
        open={snapshot.placement === "immersive" && target !== null}
        fill
        onClose={leaveImmersive}
        title={target?.title ?? ""}
        description={`${target?.handle ? `#${target.handle} · ` : ""}immersive`}
        icon={<WidgetsOutlined fontSize="small" sx={{ color: "text.secondary" }} />}
      >
        <Box sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {snapshot.placement === "immersive" ? <HtmlStage placement="immersive" /> : null}
        </Box>
      </DesktopModal>
      <HtmlSendConfirmHost />
    </>
  );
}
