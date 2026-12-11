/** Isolated product App fixture. The fake Controller exposes command receipts
 * so trusted browser keys can prove optimism, confirmation and refusal without
 * touching any real workspace or signed-in profile. */
import { CssBaseline } from "@mui/material";
import { Fragment } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { App } from "../App";
import { BrowserProductTheme } from "../browserProductTheme";
import { DesktopCommandProvider } from "../desktop/commands/DesktopCommandProvider";
import { DesktopWorkspaceProvider } from "../desktop/DesktopWorkspaceController";
import { DesktopEscapeGuardFixture } from "../desktop/DesktopEscapeGuardFixture";
import { SurfaceScope } from "../surface/SurfaceProfile";
import { managementEntryFixture } from "../providerManagement.fixture";
import { loadProviderCatalog, resetProviderCatalog } from "../providerCatalogRegistry";
import { bindProductSyncPrincipal } from "../productSyncIdentity";
import type { Inbound, SessionMeta } from "../protocol";
import {
  applyDocumentFontScale,
  FONT_SCALE_DEFAULT,
  LINE_HEIGHT_DEFAULT,
} from "../readingSettings";
import { sessionFolderMutators, type SessionFoldersValue } from "../sessionFolders";
import { draftMutators, type DraftDocument, type DraftMutationArgs } from "../documents/model";

const SESSION = "rename-session";
const FOLDER = "rename-folder";
const DRAFT = "rename-draft";
const now = Date.now();
const sessions = [
  {
    id: SESSION,
    title: "Rename me",
    provider: "example",
    cwd: "/fixture/project",
    machine_id: "hawk",
    status: "busy",
    supports_current_turn: true,
    origin: "web",
    workspace_id: "project",
    workspace_name: "project",
    created_at_ms: now,
  },
  {
    id: "rename-other",
    title: "Another session",
    provider: "example",
    cwd: "/fixture/project",
    machine_id: "hawk",
    status: "exited",
    origin: "web",
    workspace_id: "project",
    workspace_name: "project",
    created_at_ms: now - 1,
  },
] as SessionMeta[];

interface RenameFixtureProbe {
  held: boolean;
  rejectNext: boolean;
  writes: unknown[];
  ack(): void;
}

function installRenameHttp(probe: RenameFixtureProbe) {
  let draft: DraftDocument = {
    id: DRAFT,
    title: "Fixture draft",
    kind: "document",
    parent_id: FOLDER,
    body: "",
    attachments: [],
    revision: 1,
    body_revision: 1,
    metadata_revision: 1,
    updated_at_ms: now,
    deleted: false,
  };
  const provider = managementEntryFixture("example");
  provider.publisher = provider.manifest.publisher;
  provider.manifest.authentication.required = false;
  provider.manifest.authentication.methods = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), location.href)
      .pathname;
    if (!path.startsWith("/api/")) return originalFetch(input, init);
    if (path === "/api/sync/dataset")
      return Response.json({
        schema: "dravengarden.cowboy.product-sync-dataset/v1",
        dataset_id: `dataset-${"d".repeat(64)}`,
        user_id: "rename-fixture",
        database_version: 2,
        outbox_contract: "atomic-delta-v1",
      });
    if (path === "/api/plugins")
      return Response.json({
        providers: [provider],
        authentications: [],
        authentication_executors: [],
      });
    if (path === "/api/drafts") return Response.json({ entries: [draft] });
    if (path === `/api/drafts/${DRAFT}`) return Response.json(draft);
    if (path === "/api/drafts/mutations") {
      const args = JSON.parse(String(init?.body)) as DraftMutationArgs;
      probe.writes.push(args);
      if (probe.rejectNext) {
        probe.rejectNext = false;
        return Response.json({ error: "Fixture refused this rename" }, { status: 422 });
      }
      draft = draftMutators.change(draft, { ...args, authored_at_ms: Date.now() }) ?? draft;
      return Response.json(draft);
    }
    if (/^\/api\/sessions\/[^/]+\/bootstrap$/.test(path)) {
      const id = path.split("/")[3];
      return Response.json({
        messages: [{ type: "snapshot", session_id: id, events: [], reached_start: true }],
      });
    }
    if (path === "/api/usage") return Response.json({ providers: [], observed_at_ms: Date.now() });
    return new Response("Isolated fixture", { status: 404 });
  }) as typeof fetch;
}

function installRenameControllerFixture(includeChild: boolean) {
  const fixtureSessions = includeChild
    ? [
        ...sessions,
        {
          ...sessions[0]!,
          id: "rename-child",
          title: "Worker",
          parent_session_id: SESSION,
          parent_relation: "delegation" as const,
          delegation_task_id: "t31-child",
          created_at_ms: now + 1,
        },
      ]
    : sessions;
  let titles = Object.fromEntries(fixtureSessions.map((session) => [session.id, session.title]));
  let folders: SessionFoldersValue = {
    folders: [
      {
        id: FOLDER,
        name: "Fixture folder",
        parent: null,
        position: 0,
        project: null,
        defaults: {},
      },
    ],
    placement: { [SESSION]: FOLDER },
  };
  let titleVersion = 1;
  let folderVersion = 1;
  const delayed: (() => void)[] = [];
  const probe = {
    held: false,
    rejectNext: false,
    writes: [] as unknown[],
    ack() {
      probe.held = false;
      for (const deliver of delayed.splice(0)) deliver();
    },
  };
  function handleRename(
    frame: Extract<Inbound, { type: "sync" }>,
    publish: (message: unknown) => void,
  ) {
    if (frame.name !== "rename" || (frame.state !== "title" && frame.state !== "folders")) return;
    probe.writes.push(frame);
    const deliver = () => {
      if (probe.rejectNext) {
        probe.rejectNext = false;
        publish({
          type: "command_result",
          session_id: "",
          cmid: frame.id,
          outcome: "rejected",
          message: "Fixture refused this rename",
        });
        return;
      }
      if (frame.state === "title") {
        const args = frame.args as { session_id: string; title: string };
        titles = { ...titles, [args.session_id]: args.title };
        publish({
          type: "sync_patch",
          state: "title",
          value: titles,
          version: ++titleVersion,
          confirmed: [frame.id],
        });
      } else {
        folders = sessionFolderMutators.rename(folders, frame.args as { id: string; name: string });
        publish({
          type: "sync_patch",
          state: "folders",
          value: folders,
          version: ++folderVersion,
          confirmed: [frame.id],
        });
      }
    };
    if (probe.held) delayed.push(deliver);
    else setTimeout(deliver, 80);
  }
  class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    readyState = 1;
    bufferedAmount = 0;
    protocol = "cowboy-sync-v1";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose = null;
    onerror = null;
    constructor() {
      setTimeout(() => {
        this.onopen?.();
        this.publish({ type: "sessions", sessions: fixtureSessions });
        this.publish({
          type: "sync_patch",
          state: "title",
          value: titles,
          version: titleVersion,
          confirmed: [],
          resync: true,
        });
        this.publish({
          type: "sync_patch",
          state: "folders",
          value: folders,
          version: folderVersion,
          confirmed: [],
          resync: true,
        });
        this.publish({ type: "bootstrap_complete" });
      }, 30);
    }
    publish(message: unknown) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    send(data: string) {
      const frame = JSON.parse(data) as Inbound;
      if (frame.type === "sync") handleRename(frame, (message) => this.publish(message));
    }
    close() {
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  installRenameHttp(probe);
  return probe;
}

export async function mountRenameBrowserFixture(
  surface: "desktop" | "touch",
  { narrow = false, includeChild = false } = {},
) {
  if (narrow) {
    applyDocumentFontScale(document.documentElement, FONT_SCALE_DEFAULT, LINE_HEIGHT_DEFAULT);
    localStorage.setItem("cowboy.desktop.shellGeometry.v1", JSON.stringify({ sidebarWidth: 240 }));
  }
  if (includeChild)
    localStorage.setItem("cowboy:session-children:expanded", JSON.stringify([SESSION]));
  const probe = installRenameControllerFixture(includeChild);
  Object.assign(globalThis, { renameFixture: probe });
  bindProductSyncPrincipal("rename-fixture");
  localStorage.setItem("cowboy:active", SESSION);
  localStorage.setItem("cowboy:vim", "1");
  resetProviderCatalog();
  await loadProviderCatalog();
  const container = document.createElement("div");
  container.style.cssText = "height:100dvh;width:100vw;overflow:hidden";
  document.body.append(container);
  const root = createRoot(container);
  const EscapeGuard = surface === "desktop" ? DesktopEscapeGuardFixture : Fragment;
  flushSync(() =>
    root.render(
      <BrowserProductTheme>
        <CssBaseline />
        <SurfaceScope
          profile={
            surface === "desktop"
              ? {
                  kind: "desktop",
                  input: "keyboard-pointer",
                  touchCapable: false,
                  finePointer: true,
                  hover: true,
                }
              : {
                  kind: "mobile",
                  input: "touch",
                  touchCapable: true,
                  finePointer: false,
                  hover: false,
                }
          }
        >
          <EscapeGuard>
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <App surface={surface} themeMode="light" onSetThemeMode={() => {}} />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </EscapeGuard>
        </SurfaceScope>
      </BrowserProductTheme>,
    ),
  );
  return probe;
}

export async function runRenameBrowserConformance(): Promise<string[]> {
  const probe = await mountRenameBrowserFixture("desktop", { narrow: true, includeChild: true });
  const { checkRenameBrowser } = await import("./renameBrowserChecks");
  return checkRenameBrowser(probe);
}
