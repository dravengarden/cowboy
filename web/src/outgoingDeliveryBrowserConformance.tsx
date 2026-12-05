/** Real Transcript, Composer and store over an isolated transport: a prompt the
 *  Hub holds while the session's Machine reconnects is mirrored in the
 *  conversation as an outgoing message that names the wait, stays in the Queue
 *  panel, and can be cancelled to Drafts until the Hub takes it. */
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Box, CssBaseline } from "@mui/material";
import { BrowserProductTheme } from "./browserProductTheme";
import { SurfaceProvider } from "./surface/SurfaceProfile";
import { DesktopCommandProvider } from "./desktop/commands/DesktopCommandProvider";
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { ComposerWorkspace } from "./Composer";
import { Transcript } from "./Transcript";
import { bindProductSyncPrincipal } from "./productSyncIdentity";
import { openSession, useStore } from "./store";
import { ComposerRecovery } from "./PutBackButton";
import type { Envelope, MachineSummary, SessionMeta, WireQueued } from "./protocol";

export async function runOutgoingDeliveryBrowserConformance(): Promise<string[]> {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  const session: SessionMeta = {
    id: "outgoing",
    title: "Outgoing delivery",
    provider: "example",
    cwd: "/fixture",
    status: "running",
    machine_id: "ovh",
  };
  const machine = (connected: boolean): MachineSummary => ({
    id: "ovh",
    display_name: "ovh",
    platform: "linux",
    architecture: "x86_64",
    status: connected ? "online" : "reconnecting",
    local: false,
    connected,
    schedulable: true,
    workspaces: [],
    components: [],
  } as unknown as MachineSummary);
  const prompt: WireQueued = {
    id: "q-1",
    text: "Explain stitch from first principles",
    content: [],
    cmid: "c-stitch",
    origin: { kind: "owner" },
  };
  let queue: WireQueued[] = [prompt];
  let drafts: WireQueued[] = [];
  let version = 0;
  const timeline: Envelope[] = [];
  let socket: FixtureSocket | undefined;
  const commands: Array<Record<string, unknown>> = [];
  const results: string[] = [];
  const check = (ok: unknown, message: string): void => {
    if (!ok) throw new Error(message);
    results.push(message);
  };
  const until = async (predicate: () => boolean, message: string): Promise<void> => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`${message}; commands=${JSON.stringify(commands.map((c) => c.type))}; body=${
      document.body.textContent?.slice(0, 400)
    }`);
  };
  const publishQueue = (): void => {
    version += 1;
    socket?.publish({
      type: "sync_patch",
      state: `queue:${session.id}`,
      version,
      value: { queue, drafts },
      confirmed: [],
    });
  };
  class FixtureSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    readyState = 1;
    protocol = "cowboy-sync-v1";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror = null;
    constructor() {
      socket = this;
      setTimeout(() => {
        this.onopen?.();
        this.publish({ type: "machines", revision: 1, machines: [machine(false)] });
        this.publish({ type: "sessions", sessions: [session] });
        this.publish({ type: "bootstrap_complete" });
        publishQueue();
      }, 20);
    }
    publish(message: unknown): void {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    send(data: string): void {
      const command = JSON.parse(data) as Record<string, unknown>;
      commands.push(command);
      if (command.type === "connection_probe") {
        this.publish(command);
        return;
      }
      // The Hub moves the queued row to drafts, keeping id and cmid.
      if (command.type === "move_to_draft" || command.type === "queued_to_draft") {
        const moved = queue.find((row) => row.id === command.id);
        queue = queue.filter((row) => row.id !== command.id);
        if (moved) drafts = [...drafts, moved];
        version += 1;
        this.publish({
          type: "sync_patch",
          state: `queue:${session.id}`,
          version,
          value: { queue, drafts },
          confirmed: typeof command.cmid === "string" ? [command.cmid] : [],
        });
      }
    }
    close(): void {
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = FixtureSocket as unknown as typeof WebSocket;
  bindProductSyncPrincipal("outgoing-fixture");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (!path.startsWith("/api/")) return originalFetch(input, init);
    if (path === "/api/sync/dataset") {
      return Response.json({
        schema: "dravengarden.cowboy.product-sync-dataset/v1",
        dataset_id: `dataset-${"b".repeat(64)}`,
        user_id: "outgoing-fixture",
        database_version: 2,
        outbox_contract: "atomic-delta-v1",
      });
    }
    if (path.endsWith("/bootstrap")) {
      return Response.json({
        messages: [{ type: "snapshot", session_id: session.id, events: timeline, reached_start: true }],
      });
    }
    if (path === "/api/usage") return Response.json({ providers: [], observed_at_ms: Date.now() });
    return new Response("Unavailable in isolated fixture", { status: 404 });
  }) as typeof fetch;
  const container = document.createElement("div");
  container.style.cssText = "height:760px;max-height:100vh;width:390px;max-width:100%;margin:auto";
  document.body.append(container);
  const root = createRoot(container);
  function Fixture(): React.JSX.Element {
    const state = useStore();
    const meta = state.sessionsById.get(session.id) ?? session;
    return (
      <SurfaceProvider>
        <BrowserProductTheme>
          <CssBaseline />
          <DesktopWorkspaceProvider>
            <DesktopCommandProvider>
              <Box sx={{ height: "100%", display: "flex", flexDirection: "column" }}>
                <ComposerRecovery.Provider value>
                  <Transcript
                    sessionId={session.id}
                    provider={session.provider}
                    cwd={session.cwd}
                    status={meta.status}
                    timeline={state.timelines.get(session.id) ?? []}
                    loading={false}
                    connected={state.connected}
                  />
                </ComposerRecovery.Provider>
                <ComposerWorkspace sessionId={session.id} status={meta.status} />
              </Box>
            </DesktopCommandProvider>
          </DesktopWorkspaceProvider>
        </BrowserProductTheme>
      </SurfaceProvider>
    );
  }
  const bubble = (): HTMLElement | null =>
    container.querySelector<HTMLElement>("[data-optimistic-user-bubble='outgoing']");
  const queuePanel = (): Element | null => container.querySelector("[data-mobile-pending-panel='queued']");
  try {
    flushSync(() => root.render(<Fixture />));
    openSession(session.id);
    await until(() => bubble() !== null, "held prompt stays in the conversation");
    check(bubble()!.textContent?.includes("Explain stitch"), "outgoing bubble shows the prompt text");
    check(
      container.textContent?.includes("Waiting for Machine ovh to reconnect"),
      "outgoing bubble names the disconnected Machine",
    );
    check(queuePanel() !== null, "the Queue panel keeps the row and its controls");

    socket!.publish({ type: "machines", revision: 2, machines: [machine(true)] });
    await until(
      () => container.textContent?.includes("Sending…") === true,
      "reconnected Machine turns the wait into sending",
    );
    check(!container.textContent?.includes("Waiting for Machine"), "Machine wait clears on reconnect");

    socket!.publish({ type: "sessions", sessions: [{ ...session, status: "busy" }] });
    await until(() => bubble() === null, "a running turn ends the mirror");
    check(queuePanel() !== null, "queued behind a running turn, the prompt lives in the Queue panel");

    socket!.publish({ type: "sessions", sessions: [{ ...session, status: "crashed" }] });
    await new Promise((resolve) => setTimeout(resolve, 200));
    check(bubble() === null, "a stopped agent with no wait claims no automatic send");

    socket!.publish({ type: "sessions", sessions: [session] });
    await until(() => bubble() !== null, "running again, the prompt is outgoing");
    const cancel = container.querySelector<HTMLButtonElement>("button[aria-label='cancel send']");
    check(cancel !== null, "a queued outgoing prompt offers cancel");
    cancel!.click();
    await until(() => bubble() === null, "cancel retires the outgoing bubble");
    await until(
      () => commands.some((command) => command.type === "queued_to_draft"),
      "cancel asks the Hub to keep the prompt as a draft",
    );
    check(!commands.some((command) => command.type === "remove_queued"), "cancel moves to drafts and never deletes");

    // The Hub takes the next prompt: it lingers for its echo without Cancel.
    queue = [{ ...prompt, id: "q-2", cmid: "c-next", text: "Next prompt" }];
    drafts = [];
    publishQueue();
    await until(() => bubble() !== null, "a new queued prompt is outgoing");
    queue = [];
    publishQueue();
    await until(
      () => bubble() !== null && container.querySelector("button[aria-label='cancel send']") === null,
      "a prompt the Hub took lingers without Cancel",
    );
    check(true, "a departed prompt cannot be cancelled into nothing");
    return results;
  } finally {
    root.unmount();
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
  }
}
