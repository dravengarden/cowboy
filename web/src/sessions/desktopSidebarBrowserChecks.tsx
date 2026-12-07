import { Box, CssBaseline, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BrowserProductTheme } from "../browserProductTheme";
import { DesktopNavigator } from "../desktop/sidebar/DesktopNavigator";
import { DesktopWorkspaceProvider } from "../desktop/DesktopWorkspaceController";
import { DesktopCommandProvider } from "../desktop/commands/DesktopCommandProvider";
import { desktopFocusRootSx } from "../desktop/desktopFocusPrimitives";
import { SessionList } from "../SessionList";
import { SurfaceScope, type SurfaceProfile } from "../surface/SurfaceProfile";
import { rt, setInteractiveState } from "../store/state";
import { loadProviderCatalog, resetProviderCatalog } from "../providerCatalogRegistry";
import { sidebarFixtureData, sidebarProviderFixtures } from "./desktopSidebar.fixture";
import { CURRENT_ROW_FILL } from "./sessionListRowStyles";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 220));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const desktopProfile: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};
const mobileProfile: SurfaceProfile = {
  kind: "mobile",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};

export async function renderDesktopSidebarPreview() {
  const originalFetch = globalThis.fetch;
  const previousState = rt.state;
  const previousAbandoned = rt.productSessionAbandoned;
  const previousCached = rt.cachedTailSessions;
  const html = document.documentElement;
  const previousStyle = html.getAttribute("style");
  const foldKey = "cowboy:session-children:expanded";
  const previousFold = localStorage.getItem(foldKey);
  localStorage.removeItem(foldKey);
  const { sessions, folders, draft } = sidebarFixtureData();
  const providers = sidebarProviderFixtures();
  globalThis.fetch = async (input, init) => {
    const path = String(input instanceof Request ? input.url : input);
    if (new URL(path, location.href).pathname === "/api/plugins")
      return Response.json({ providers, authentications: [], authentication_executors: [] });
    return originalFetch(input, init);
  };
  rt.productSessionAbandoned = true;
  rt.cachedTailSessions = new Set(
    sessions.filter((s) => s.id !== "sidebar-offline").map((s) => s.id),
  );
  setInteractiveState({ ...rt.state, sessionFolders: folders, sessionFoldersReady: true });
  resetProviderCatalog();
  await loadProviderCatalog();
  const host = document.createElement("div");
  host.dataset.sidebarPreview = "true";
  host.tabIndex = -1;
  host.style.cssText = "width:360px;height:640px";
  document.body.append(host);
  const root = createRoot(host);
  const commands: string[] = [];
  const props = {
    sessions,
    drafts: [draft],
    activeId: "sidebar-quiet",
    onDraftAction: () => {
      commands.push("draft");
    },
    onPick: (id: string) => {
      commands.push(`pick:${id}`);
    },
    onNew: () => {},
    onNewInFolder: (id: string | null) => {
      commands.push(`new:${id}`);
    },
    onRequestDelete: (session: { id: string }) => {
      commands.push(`trash:${session.id}`);
    },
    onRequestInfo: () => {},
    onRequestReload: () => {},
    onRequestRename: (session: { id: string }) => {
      commands.push(`rename:${session.id}`);
    },
    loaded: true,
  };
  const render = (desktop: boolean): void => {
    const scale = desktop ? 0.65 : 1;
    html.style.fontSize = `${scale * 100}%`;
    html.style.setProperty("--cowboy-font-scale", String(scale));
    html.style.setProperty("--cowboy-ui-unit", `${16 * scale}px`);
    html.style.setProperty(
      "--cowboy-desktop-size-unit",
      desktop ? "var(--cowboy-ui-unit)" : "16px",
    );
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          <SurfaceScope profile={desktop ? desktopProfile : mobileProfile}>
            {desktop ? (
              <DesktopWorkspaceProvider>
                <DesktopCommandProvider>
                  <Box
                    data-desktop-workspace-root
                    sx={{ height: "100%", ...desktopFocusRootSx(CURRENT_ROW_FILL) }}
                  >
                    <Stack
                      data-desktop-pane="sessions"
                      data-desktop-region="sessions.list"
                      data-desktop-reorderable="true"
                      tabIndex={-1}
                      sx={{
                        height: "100%",
                        bgcolor: "var(--cb-surface-subtle)",
                        overflow: "hidden",
                      }}
                    >
                      <DesktopNavigator
                        {...props}
                        desktop
                        onCreate={(kind) => commands.push(`create:${kind}`)}
                      />
                    </Stack>
                  </Box>
                </DesktopCommandProvider>
              </DesktopWorkspaceProvider>
            ) : (
              <SessionList {...props} desktop={false} mobileDrawer />
            )}
          </SurfaceScope>
        </BrowserProductTheme>,
      ),
    );
  };
  render(true);
  await tick();
  const row = (id: string): HTMLElement => {
    const result = host.querySelector<HTMLElement>(`[data-desktop-item="${id}"]`);
    check(result, `missing sidebar row ${id}`);
    return result;
  };
  const cleanup = () => {
    root.unmount();
    host.remove();
    if (previousStyle === null) html.removeAttribute("style");
    else html.setAttribute("style", previousStyle);
    if (previousFold === null) localStorage.removeItem(foldKey);
    else localStorage.setItem(foldKey, previousFold);
    rt.cachedTailSessions = previousCached;
    rt.productSessionAbandoned = previousAbandoned;
    setInteractiveState(previousState);
    globalThis.fetch = originalFetch;
    resetProviderCatalog();
  };
  return { host, row, commands, render, cleanup };
}

function tokenColor(name: string, property: "backgroundColor" | "color" = "color"): string {
  const el = document.createElement("span");
  el.style[property] = `var(--cb-${name})`;
  document.body.append(el);
  const value = getComputedStyle(el)[property];
  el.remove();
  return value;
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.9;
}

function visibleActions(row: HTMLElement) {
  return [...row.querySelectorAll<HTMLButtonElement>("[data-ui-chrome-action]")].filter(
    (button) => button.getBoundingClientRect().width > 0,
  );
}

function checkBounds(host: HTMLElement) {
  const list = host.querySelector<HTMLElement>("ul.MuiList-root");
  check(list, "missing sidebar list");
  check(
    list.scrollWidth <= list.clientWidth + 1,
    `sidebar horizontal overflow: ${list.scrollWidth} > ${list.clientWidth}`,
  );
  for (const row of host.querySelectorAll<HTMLElement>("[data-desktop-item]")) {
    const bounds = row.getBoundingClientRect();
    const actions = visibleActions(row);
    const title = row.querySelector("[data-desktop-row-title], [data-desktop-folder-count]");
    if (title && actions.length > 0) {
      check(
        title.getBoundingClientRect().right <= actions[0]!.getBoundingClientRect().left + 1,
        `actions cover title/count in ${row.dataset.desktopItem}`,
      );
    }
    for (const button of actions) {
      const b = button.getBoundingClientRect();
      check(
        b.left >= bounds.left - 1 && b.right <= bounds.right + 1,
        `action overflows ${row.dataset.desktopItem}: ${button.getAttribute("aria-label")}`,
      );
    }
  }
}

function checkDesktopSidebarGeometry({
  host,
  row,
}: Awaited<ReturnType<typeof renderDesktopSidebarPreview>>) {
  const folder = row("folder:sidebar-cardea");
  const parent = row("sidebar-parent");
  const quiet = row("sidebar-quiet");
  const list = quiet.parentElement!;
  check(near(parseFloat(getComputedStyle(list).paddingLeft), 6), "Desktop list must be inset");
  check(near(parseFloat(getComputedStyle(list).paddingTop), 4), "Desktop list top breathing room");
  check(
    getComputedStyle(quiet).borderRadius === "4px" &&
      getComputedStyle(quiet).borderLeftWidth === "0px",
    "Desktop active row is fill-only",
  );
  check(
    getComputedStyle(quiet).backgroundColor === tokenColor("accent-bg", "backgroundColor"),
    "active fill is not semantic",
  );
  check(
    getComputedStyle(parent, "::before").backgroundImage === "none",
    "Desktop tree guide is still painted",
  );
  check(
    near(parent.getBoundingClientRect().left - folder.getBoundingClientRect().left, 12),
    "Desktop indentation must be 12 design px",
  );
  const folderIcon = folder.querySelector<SVGElement>("[data-desktop-folder-icon='bound']");
  check(
    folderIcon && getComputedStyle(folderIcon).color === tokenColor("accent-solid"),
    "bound folder icon is not accent",
  );
  check(
    row("folder:sidebar-release").querySelector("[data-desktop-folder-icon='folder']"),
    "plain folder icon missing",
  );
  const status = parent.querySelector<HTMLElement>("[data-desktop-row-leading]")!;
  const provider = parent.querySelector<HTMLElement>("[data-desktop-provider-icon='codex']")!;
  const title = parent.querySelector<HTMLElement>("[data-desktop-row-title]")!;
  check(
    provider.querySelector("svg[aria-label='codex fixture icon']"),
    "Provider manifest icon missing",
  );
  check(
    near(provider.getBoundingClientRect().width, 13.5) &&
      status.getBoundingClientRect().right < provider.getBoundingClientRect().left &&
      provider.getBoundingClientRect().right < title.getBoundingClientRect().left,
    "Provider logo must sit between status and title",
  );
  const quietTitleLine = quiet.querySelector<HTMLElement>("[data-desktop-row-line='title']")!;
  check(
    !quietTitleLine.querySelector("[data-desktop-session-subtitle]"),
    "session metadata should sit on Line 2, not crowd the title line",
  );
  const quietFacts = quiet.querySelector<HTMLElement>("[data-desktop-row-facts]")!;
  check(
    !quietFacts.querySelector("[role='note']") &&
      quietFacts.querySelector("[data-desktop-session-subtitle]")?.textContent === "hawk",
    "quiet row should show compact machine metadata without extra badges on Line 2",
  );
  const line = parent.querySelector<HTMLElement>("[data-desktop-row-facts]")!;
  const note = line.querySelector("[role='note']")!;
  const parentMeta = line.querySelector<HTMLElement>("[data-desktop-session-subtitle]")!;
  const parentFold = line.querySelector<HTMLElement>("[data-session-child-fold]")!;
  check(
    Boolean(note) &&
      parentMeta.textContent === "hawk" &&
      parentFold.getBoundingClientRect().right <= parentMeta.getBoundingClientRect().left + 1,
    "facts line must place compact metadata after badges and fold control",
  );
  check(
    getComputedStyle(note).backgroundColor === tokenColor("status-warning-bg", "backgroundColor"),
    "attention badge is not tinted",
  );
  const draft = row("draft:sidebar-draft");
  check(
    draft.querySelector("[data-desktop-session-subtitle]")?.textContent === "Draft" &&
      !draft.querySelector(".MuiListItemText-root"),
    "Draft is not a compact single line",
  );
  checkBounds(host);

  return { folder, parent, title };
}

async function checkLargeScaleFold(host: HTMLElement, parent: HTMLElement): Promise<void> {
  // At 125% the counts can scroll within their own lane, but the fold
  // chevron and S menu must still fit the narrow pane.
  const html = document.documentElement;
  html.style.fontSize = "125%";
  html.style.setProperty("--cowboy-font-scale", "1.25");
  html.style.setProperty("--cowboy-ui-unit", "20px");
  parent.focus();
  parent.scrollIntoView({ block: "nearest" });
  await tick();
  const foldChevron = parent.querySelector<HTMLElement>("[data-child-fold-chevron]")!;
  check(
    foldChevron.getBoundingClientRect().right <= parent.getBoundingClientRect().right + 1,
    "large text scale clipped the fold chevron",
  );
  checkBounds(host);
  const fold = parent.querySelector<HTMLElement>("[data-session-child-fold]")!;
  fold.click();
  await tick();
  const child = host.querySelector<HTMLElement>("[data-session-child-row='sidebar-worker']")!;
  child.scrollIntoView({ block: "nearest" });
  await tick();
  const childLogo = child.querySelector("[data-desktop-provider-icon]")!;
  const detach = child.querySelector("[data-session-child-detach]")!;
  check(
    childLogo.getBoundingClientRect().right <= detach.getBoundingClientRect().left + 1 &&
      detach.getBoundingClientRect().right <= child.getBoundingClientRect().right + 1,
    "large text scale overlaps attached child identity and detach control",
  );
  fold.click();
  await tick();
}

/** Run against the real Navigator, themes, row controller and command owner. */
export async function checkDesktopSidebarRows(): Promise<string> {
  const fixture = await renderDesktopSidebarPreview();
  const { host, row, commands, render } = fixture;
  try {
    host.focus();
    await tick();
    const { folder, parent, title } = checkDesktopSidebarGeometry(fixture);
    const before = title.getBoundingClientRect();
    const rowHeight = parent.getBoundingClientRect().height;
    parent.focus();
    await tick();
    check(
      getComputedStyle(parent).backgroundColor ===
        tokenColor("element-selected", "backgroundColor"),
      "cursor fill does not match semantic selected",
    );
    const after = title.getBoundingClientRect();
    check(
      near(before.left, after.left) &&
        near(before.width, after.width) &&
        near(rowHeight, parent.getBoundingClientRect().height),
      "cursor actions reflowed title or row",
    );
    check(visibleActions(parent).length === 4, "wide row is missing the joined R/M/X/S actions");
    visibleActions(parent)
      .find((b) => b.getAttribute("aria-label") === "Rename (R)")!
      .click();
    visibleActions(parent)
      .find((b) => b.getAttribute("aria-label") === "Move to Trash (X)")!
      .click();
    check(
      commands.join(",") === "rename:sidebar-parent,trash:sidebar-parent",
      "row action bypassed its live command or selected the parent",
    );
    visibleActions(parent)
      .find((b) => b.getAttribute("aria-label") === "Move to folder or tab (M)")!
      .click();
    await tick();
    check(
      host.querySelector("[data-move-picking='true']"),
      "Move action did not enter the live Move pick",
    );
    parent.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    await tick();
    check(!host.querySelector("[data-move-picking='true']"), "Move pick did not cancel");
    // Move picking projects out unrelated rows; reacquire the current DOM row.
    const current = row("sidebar-quiet");
    current.focus();
    await tick();
    check(
      getComputedStyle(current).backgroundColor ===
        tokenColor("element-selectedHover", "backgroundColor"),
      "current + cursor fill must be deeper",
    );
    folder.focus();
    await tick();
    visibleActions(folder)
      .find((b) => b.getAttribute("aria-label")?.endsWith("(A)"))!
      .click();
    check(
      commands.at(-1) === "new:sidebar-cardea" && folder.getAttribute("aria-expanded") === "true",
      "folder New action toggled or selected its row",
    );
    parent.focus();
    await tick();
    const fold = parent.querySelector<HTMLElement>("[data-session-child-fold='sidebar-parent']")!;
    fold.click();
    await tick();
    check(fold.getAttribute("aria-expanded") === "true", "Desktop fold did not expand");
    check(
      row("sidebar-worker").querySelector("[data-session-child-detach='sidebar-worker']"),
      "worker detach lost",
    );
    check(
      row("sidebar-fork").querySelector("[data-session-child-glyph='forked']"),
      "fork glyph lost",
    );
    check(
      near(
        row("sidebar-worker").getBoundingClientRect().left - parent.getBoundingClientRect().left,
        12,
      ),
      "child is not indented",
    );
    fold.focus();
    fold.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    await tick();
    check(fold.getAttribute("aria-expanded") === "false", "keyboard fold did not collapse");
    fold.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }),
    );
    await tick();
    check(fold.getAttribute("aria-expanded") === "true", "Space fold did not expand");
    fold.click();
    await tick();
    for (const width of [272, 240]) {
      host.style.width = `${width}px`;
      parent.focus();
      await tick();
      check(
        visibleActions(parent).some((b) => b.getAttribute("aria-label") === "Actions (S)"),
        "narrow row lost its action menu",
      );
      checkBounds(host);
    }
    await checkLargeScaleFold(host, parent);
    host.style.width = "375px";
    render(false);
    await tick();
    check(
      !host.querySelector(
        "[data-desktop-provider-icon], [data-desktop-row-facts], [data-desktop-row-actions]",
      ),
      "Desktop-only chrome leaked onto Mobile",
    );
    check(
      row("draft:sidebar-draft").querySelector(".MuiListItemText-root"),
      "Mobile draft lost its two-line row",
    );
    check(
      row("folder:sidebar-cardea").querySelector(".MuiChip-root"),
      "Mobile folder lost its project chip",
    );
    return "Desktop inset sidebar, Provider logos, tinted facts, zero-reflow actions and child fold retain Mobile parity";
  } finally {
    fixture.cleanup();
  }
}
