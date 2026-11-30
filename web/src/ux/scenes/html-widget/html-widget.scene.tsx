// First: in-memory storage for sandboxed review frames (see the module).
import "../../mocks/storage";
import type { Scene, SceneContext, SceneMeta } from "@ux-pack/scene-kit";
import { Alert, Box, Stack } from "@mui/material";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import {
  CowboyThemeProvider,
  DesktopModal,
  MessageBubble,
  ToolCard,
  WidgetCard,
} from "cowboy-web/components";
import { ServicesProvider, SurfaceScope } from "cowboy-web/services";
import { useEffect, useMemo, useState } from "react";
import { HtmlPoster } from "../../drafts/HtmlPoster";
import { HtmlSendConfirm } from "../../drafts/HtmlSendConfirm";
import { HtmlStage } from "../../drafts/HtmlStage";
import { MobileHtmlPage } from "../../drafts/MobileHtmlPage";
import { NativeHtmlSurface } from "../../drafts/NativeHtmlSurface";
import { StageSplit } from "../../drafts/StageSplit";
import { backgroundTasksApp, guestSendText } from "../../fixtures/htmlWidget";
import {
  agentReply,
  desktopSurface,
  NOW,
  PROVIDER,
  phoneSurface,
  PUBLISHED_AT,
  toolCalls,
  userRequest,
} from "../../fixtures/transcript";
import { fakeServices } from "../../mocks/services";

/**
 * The HTML widget (docs/widget-html.md §8) on real transcript rows: the
 * poster inside the real WidgetCard, the Desktop stage beside the transcript
 * or in the real DesktopModal, the Safari/PWA pushed page and the iOS native
 * surface. Ported from the HTML prototype design/app/prototypes/html-widget.
 */
const meta = {
  title: "Widgets/HTML widget",
  component: WidgetCard,
  decorators: [
    (Story, { review }) => {
      const services = useMemo(() => fakeServices({ now: NOW }), []);
      const mobile = review.viewport === "mobile";
      // Markdown renders through a lazy chunk; mark the scene ready once it
      // has replaced its source fallback (ready: "manual").
      useEffect(() => {
        const t = setTimeout(() => window.uxScene?.ready(), 800);
        return () => clearTimeout(t);
      }, []);
      return (
        <CowboyThemeProvider
          mode={review.theme === "dark" ? "dark" : "light"}
          baseFontSize={mobile ? 16 : 14}
        >
          <SurfaceScope profile={mobile ? phoneSurface : desktopSurface}>
            <ServicesProvider services={services}>
              <Story />
            </ServicesProvider>
          </SurfaceScope>
        </CowboyThemeProvider>
      );
    },
  ],
  parameters: {
    ux: {
      title: "HTML widget",
      intent:
        "Review agent-published HTML prototypes from the transcript: an inline poster, a keyboard-first Desktop stage, the iOS native surface and the static Safari/PWA page, with one live frame at a time.",
      status: "exploring",
      plan: "docs/widget-html.md",
      ready: "manual",
      pack: "cowboy.app@0.3.0",
      new: [
        "HtmlPoster",
        "HtmlSendConfirm",
        "HtmlStage",
        "MobileHtmlPage",
        "NativeHtmlSurface",
        "StageSplit",
      ],
      decisions: ["0001", "0002", "0003", "0004", "0005"],
      aliases: {
        "./src/store.ts": "src/ux/mocks/store.ts",
        "./src/ProtectedImage.tsx": "src/ux/mocks/protectedImage.tsx",
        "./src/protectedImage.ts": "src/ux/mocks/protectedImage.tsx",
        "virtual:cowboy-app-runtime": "src/ux/mocks/viteVirtual.ts",
        "virtual:cowboy-dom-runtime": "src/ux/mocks/viteVirtual.ts",
        "@jitl/quickjs-wasmfile-release-sync/wasm?url": "src/ux/mocks/viteVirtual.ts",
      },
      viewports: ["desktop", "mobile"],
      themes: ["light", "dark"],
      states: {
        platform: {
          label: "Platform",
          options: [
            { id: "chrome", label: "Chrome · scripted", viewports: ["desktop"] },
            { id: "ios", label: "iOS app · Lockdown", viewports: ["mobile"] },
            { id: "static", label: "Safari/PWA · static" },
          ],
          default: "chrome",
        },
        view: {
          label: "View",
          options: [
            { id: "row", label: "Poster row" },
            { id: "inline", label: "Run inline", viewports: ["desktop"] },
            { id: "open", label: "Opened" },
            { id: "immersive", label: "Immersive", viewports: ["desktop"] },
          ],
          default: "row",
        },
      },
      actions: {
        "guest-send": { label: "Guest sends “Ask the agent”" },
        background: { label: "Background → return", when: { platform: ["ios"] } },
        crash: { label: "Crash WebContent", when: { platform: ["ios"] } },
      },
      panels: { "protocol-log": { label: "Protocol log" } },
    },
  },
} satisfies SceneMeta<typeof WidgetCard>;
export default meta;

type Ctx = SceneContext<Record<string, unknown>>;

/** Review state when a host drives it, local state when the build runs alone. */
function useAxis(ctx: Ctx, axis: "platform" | "view"): [string, (next: string) => void] {
  const [local, setLocal] = useState<string | null>(null);
  const value = local ?? ctx.review.states[axis] ?? "";
  useEffect(() => setLocal(null), [ctx.review.states[axis]]);
  const set = (next: string): void => {
    if (ctx.client) ctx.client.set({ states: { ...ctx.review.states, [axis]: next } });
    else setLocal(next);
  };
  return [value, set];
}

/** Everything the reviewer can reach: poster → open/inline/immersive, guest send, iOS lifecycle. */
export const Default: Scene<typeof WidgetCard> = {
  render: (_args, ctx) => {
    const mobile = ctx.review.viewport === "mobile";
    const [platformState] = useAxis(ctx, "platform");
    const platform = (mobile && platformState === "chrome" ? "ios" : platformState) as
      | "chrome"
      | "ios"
      | "static";
    const [viewState, setView] = useAxis(ctx, "view");
    const view =
      platform !== "chrome" && (viewState === "inline" || viewState === "immersive")
        ? "open"
        : viewState;
    const [version, setVersion] = useState(3);
    const [frameTheme, setFrameTheme] = useState<"light" | "dark">(
      ctx.review.theme === "dark" ? "dark" : "light",
    );
    const [preset, setPreset] = useState<"phone" | "tablet" | "desktop" | "fit">("fit");
    const [lifecycle, setLifecycle] = useState<"live" | "reset" | "crashed">("live");
    const [reloadKey, setReloadKey] = useState(0);
    const [pending, setPending] = useState<string | null>(null);
    useEffect(
      () => setFrameTheme(ctx.review.theme === "dark" ? "dark" : "light"),
      [ctx.review.theme],
    );
    const log = (line: string): void => ctx.client?.panel("protocol-log").log(line);
    const send = (text: string): void => {
      log(`guest send (${text.length} chars) → confirm`);
      setPending((p) => p ?? text.slice(0, 2000));
    };
    useEffect(
      () =>
        ctx.client?.on("action", (id) => {
          if (id === "guest-send") send(guestSendText);
          if (id === "background") {
            log("background: snapshot, destroy; return: re-boot");
            setLifecycle("reset");
            setReloadKey((k) => k + 1);
          }
          if (id === "crash") {
            log("webContentProcessDidTerminate");
            setLifecycle("crashed");
          }
        }),
      [ctx.client],
    );
    const app = backgroundTasksApp;
    const placement =
      view === "inline"
        ? "inline"
        : view === "immersive"
          ? "immersive"
          : view === "open"
            ? mobile
              ? platform === "ios"
                ? "surface"
                : "page"
              : "panel"
            : "row";
    const stageProps = {
      app,
      version,
      onVersion: (n: number) => (setVersion(n), log(`version v${n}: restart`)),
      frameTheme,
      onFrameTheme: (t: "light" | "dark") => (setFrameTheme(t), log(`host-context theme=${t}`)),
      preset,
      onPreset: (p: "phone" | "tablet" | "desktop" | "fit") => (setPreset(p), log(`viewport ${p}`)),
      scripted: platform === "chrome",
      notice:
        platform === "static" ? (
          <Alert severity="info">
            {`Static preview: ${app.versions[version - 1]?.removedScripts ?? 0} scripts removed. The interactive version runs in Chrome on a Mac or in the Cowboy app.`}
          </Alert>
        ) : undefined,
      onClose: () => setView("row"),
      onSend: send,
      onLog: log,
    };
    const transcript = (
      <Stack spacing={1.25} sx={{ maxWidth: 760, mx: "auto", px: mobile ? 1.5 : 2.5, py: 2 }}>
        <MessageBubble role="user" chunks={userRequest} provider={PROVIDER} desktop={!mobile} />
        {toolCalls.map((item) => (
          <ToolCard
            key={item.key}
            item={item}
            desktop={!mobile}
            selected={false}
            onOpen={() => log(`tool ${item.id}`)}
          />
        ))}
        <MessageBubble role="assistant" chunks={agentReply} provider={PROVIDER} desktop={!mobile} />
        <WidgetCard
          title={app.title}
          summary="Interactive prototype"
          handle={app.handle}
          updatedAtMs={PUBLISHED_AT}
          now={NOW}
          desktop={!mobile}
          open={placement !== "row" && placement !== "inline"}
          onOpen={() => setView("open")}
          foldHeight={null}
        >
          <HtmlPoster
            app={app}
            version={version}
            platform={platform}
            placement={placement}
            desktop={!mobile}
            frameTheme={frameTheme}
            onRun={() => (setView("inline"), log("claimFullApp: row"))}
            onStop={() => setView("row")}
            onFullscreen={() => setView("open")}
            onImmersive={() => setView("immersive")}
            onOpen={() => setView("open")}
            onShow={() => setView("open")}
            onCopyLink={() => log("copied deep link; marked waiting for review")}
            onSend={send}
          />
        </WidgetCard>
      </Stack>
    );
    const confirm = (
      <HtmlSendConfirm
        open={pending !== null}
        text={pending ?? ""}
        source={`HTML #${app.handle} v${version}`}
        native={platform === "ios"}
        onSend={() => (log("send{confirmed:true} → prompt"), setPending(null))}
        onCancel={() => (log("send cancelled"), setPending(null))}
      />
    );
    if (mobile) {
      return (
        <Box
          sx={{
            position: "relative",
            height: "100vh",
            overflow: "hidden",
            bgcolor: "background.default",
            color: "text.primary",
            "--cowboy-system-top-clearance": "var(--ux-safe-area-inset-top, 0px)",
          }}
        >
          <Box sx={{ height: "100%", overflow: "auto", pt: "var(--ux-safe-area-inset-top, 0px)" }}>
            {transcript}
          </Box>
          {placement === "page" ? (
            <MobileHtmlPage
              {...stageProps}
              onBack={() => setView("row")}
              onFollowUp={(text) => log(`follow-up prompt: ${text}`)}
            />
          ) : null}
          {placement === "surface" ? (
            <NativeHtmlSurface
              {...stageProps}
              lifecycle={lifecycle}
              reloadKey={reloadKey}
              onReload={() => (setLifecycle("live"), setReloadKey((k) => k + 1), log("reload"))}
              onClose={() => (setLifecycle("live"), setView("row"), log("closed"))}
              onFollowUp={(text) => log(`prompt{text}: ${text}`)}
            />
          ) : null}
          {confirm}
        </Box>
      );
    }
    return (
      <Box sx={{ height: "100vh", bgcolor: "background.default", color: "text.primary" }}>
        <StageSplit
          transcript={transcript}
          stage={
            placement === "panel" ? (
              <HtmlStage
                {...stageProps}
                placement="panel"
                onToggleImmersive={() => setView("immersive")}
              />
            ) : null
          }
        />
        <DesktopModal
          open={placement === "immersive"}
          fill
          onClose={() => setView("open")}
          title={app.title}
          description={`#${app.handle} · immersive`}
          icon={<WidgetsOutlined fontSize="small" sx={{ color: "text.secondary" }} />}
        >
          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <HtmlStage
              {...stageProps}
              placement="immersive"
              onToggleImmersive={() => setView("open")}
            />
          </Box>
        </DesktopModal>
        {confirm}
      </Box>
    );
  },
};
