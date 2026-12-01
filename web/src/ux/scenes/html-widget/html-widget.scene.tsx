import type { Scene, SceneContext, SceneMeta } from "@ux-pack/scene-kit";
import { Alert, Box, Stack } from "@mui/material";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import {
  CowboyThemeProvider,
  DesktopModal,
  HtmlGuestFrame,
  HtmlPosterView,
  HtmlStageHost,
  MessageBubble,
  ToolCard,
  WidgetCard,
} from "cowboy-web/components";
import {
  type HtmlStageTarget,
  ServicesProvider,
  SurfaceScope,
  useServices,
} from "cowboy-web/services";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { HtmlPoster } from "../../drafts/HtmlPoster";
import { HtmlSendConfirm } from "../../drafts/HtmlSendConfirm";
import { HtmlStage } from "../../drafts/HtmlStage";
import { MobileHtmlPage } from "../../drafts/MobileHtmlPage";
import { NativeHtmlSurface } from "../../drafts/NativeHtmlSurface";
import { StageSplit } from "../../drafts/StageSplit";
import { versionOf } from "../../drafts/htmlWidgetModel";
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
import { sceneGuestSend, sceneHtmlApps } from "../../mocks/htmlStage";
import { fakeServices } from "../../mocks/services";

/**
 * The HTML widget (docs/widget-html.md §8) on real transcript rows. Desktop
 * Chrome (step 3) renders the real components: the HtmlPosterView row in the
 * real WidgetCard, the real stage store with its slots (inline, the
 * HtmlStageHost panel beside the transcript, the immersive DesktopModal) and
 * the real send confirmation; only the shell is a scene stand-in
 * (mocks/htmlStage.ts). The static path, the Safari/PWA pushed page and the
 * iOS native surface are still drafts (steps 4, 6 and 8).
 */
const meta = {
  title: "Widgets/HTML widget",
  component: WidgetCard,
  decorators: [
    (Story, { review }) => {
      const services = useMemo(
        () =>
          fakeServices({
            now: NOW,
            htmlApps: sceneHtmlApps((t) => versionOf(backgroundTasksApp, t.version).html),
          }),
        [],
      );
      const mobile = review.viewport === "mobile";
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
      status: "accepted",
      plan: "docs/widget-html.md",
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
      // The transcript shows no math and no fenced code: drop the KaTeX and
      // Prism grammars (with KaTeX's fonts) from the build.
      stubModules: ["katex", "refractor"],
      // Screenshots freeze Date and the scene clock at the fixtures' NOW.
      clock: "2026-11-30T14:40:00Z",
      // The running task's elapsed time ticks inside the scripted guest.
      mask: ["iframe >>> [data-s=run] .meta"],
      // Every poster row, the Desktop placements and both phone pages.
      baselines: [
        "view=row",
        "viewport=desktop theme=light platform=chrome view=inline,open,immersive",
        "viewport=mobile theme=light platform=ios,static view=open",
      ],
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
    // Desktop Chrome runs on the real stage store: the review axis drives it
    // and its placement drives the axis back.
    const stage = useServices().htmlApps.stage;
    const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
    const realStage = !mobile && platform === "chrome";
    useEffect(() => {
      if (!realStage) return;
      if (view === "row") stage.close();
      else
        stage.open(
          TARGET,
          view === "inline" ? "inline" : view === "immersive" ? "immersive" : "panel",
        );
    }, [stage, view, realStage]);
    useEffect(() => {
      if (!realStage) return;
      // The live placement: the effect above may have just moved it.
      const p = stage.getSnapshot().placement;
      const next = p === null ? "row" : p === "panel" ? "open" : p;
      if (next !== view) setView(next);
    }, [snapshot.placement, realStage]);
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
          if (id === "guest-send") {
            // A running real stage takes the send from its guest frame.
            if (document.querySelector("iframe[data-html-frame]")) sceneGuestSend(guestSendText);
            else send(guestSendText);
          }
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
    if (realStage) {
      const at = snapshot.placement ?? "row";
      const row = (
        <WidgetCard
          title={TARGET.title}
          summary="Interactive prototype"
          handle={TARGET.handle ?? undefined}
          updatedAtMs={PUBLISHED_AT}
          now={NOW}
          desktop
          open={at === "panel" || at === "immersive"}
          onOpen={() => stage.open(TARGET, "panel")}
          foldHeight={null}
        >
          <HtmlPosterView
            title={TARGET.title}
            version={TARGET.version}
            age={versionOf(app, TARGET.version).age}
            bytes={TARGET.bytes}
            pack={TARGET.pack}
            poster={null}
            placement={at}
            stopped={snapshot.status === "stopped" ? snapshot.message : null}
            inlineHeight={360}
            inlineFrame={
              at === "inline" ? (
                <HtmlGuestFrame placement="inline" background="background.default" />
              ) : null
            }
            onRun={() => stage.open(TARGET, "inline")}
            onStop={() => stage.close()}
            onFullscreen={() => stage.open(TARGET, "panel")}
            onImmersive={() => stage.open(TARGET, "immersive")}
            onShow={() => stage.open(TARGET, snapshot.placement ?? "panel")}
          />
        </WidgetCard>
      );
      return (
        <Box
          sx={{
            height: "100vh",
            display: "flex",
            bgcolor: "background.default",
            color: "text.primary",
          }}
        >
          <HtmlStageHost sessionId="scene">
            <Box sx={{ flex: 1, minHeight: 0, overflow: "auto" }}>
              <Stack spacing={1.25} sx={{ maxWidth: 760, mx: "auto", px: 2.5, py: 2 }}>
                <MessageBubble role="user" chunks={userRequest} provider={PROVIDER} desktop />
                {toolCalls.map((item) => (
                  <ToolCard
                    key={item.key}
                    item={item}
                    desktop
                    selected={false}
                    onOpen={() => log(`tool ${item.id}`)}
                  />
                ))}
                <MessageBubble role="assistant" chunks={agentReply} provider={PROVIDER} desktop />
                {row}
              </Stack>
            </Box>
          </HtmlStageHost>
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

const TARGET: HtmlStageTarget = {
  sessionId: "scene",
  widgetId: backgroundTasksApp.widgetId,
  nodeId: "proto",
  handle: backgroundTasksApp.handle,
  title: backgroundTasksApp.title,
  version: 3,
  sha256: "0".repeat(64),
  bytes: new TextEncoder().encode(versionOf(backgroundTasksApp, 3).html).length,
  pack: backgroundTasksApp.pack ?? null,
  publishedAtMs: PUBLISHED_AT,
};
