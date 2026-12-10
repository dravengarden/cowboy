/** Real MUI components under the production Desktop command hub. This fixture
 * needs no Provider account, Controller, socket, or product login. */
import {
  Autocomplete,
  Box,
  Button,
  CssBaseline,
  Dialog,
  Menu,
  MenuItem,
  MenuList,
  Popover,
  Stack,
  TextField,
} from "@mui/material";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BrowserProductTheme } from "../browserProductTheme";
import type { SessionMeta } from "../protocol";
import { DesktopSessionMenu } from "../sessions/SessionListMenus";
import { SurfaceContext } from "../surface/SurfaceProfile";
import type { SurfaceProfile } from "../surface/profile";
import { setVimSetting } from "../vimSetting";
import { DesktopCommandProvider } from "./commands/DesktopCommandProvider";
import { DesktopWorkspaceProvider } from "./DesktopWorkspaceController";
import { CockpitTextField } from "./modalCockpitViews";
import { WorkspacePicker } from "../WorkspacePicker";
import { ChoiceMenu } from "../ui/workbench/ChoiceMenu";
import type { WorkspaceEntry } from "../workspaceHierarchy";

const desktop: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  finePointer: true,
  hover: true,
  touchCapable: false,
};
const mobile: SurfaceProfile = {
  kind: "mobile",
  input: "touch",
  finePointer: false,
  hover: false,
  touchCapable: true,
};
const choices = [
  "Alpha",
  "Disabled",
  "Beta",
  "Charlie",
  "Delta",
  "Echo",
  "Foxtrot",
  "Juliet",
  "Kilo",
  "Lima",
  "Zulu",
];
const session: SessionMeta = {
  id: "popup-fixture",
  title: "Popup session",
  provider: "example",
  cwd: "/fixture",
  status: "running",
};

function SelectionField({ container }: { container?: () => HTMLElement | null }) {
  const [value, setValue] = useState("Alpha");
  return (
    <CockpitTextField
      cockpit
      select
      label="Subscription"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      slotProps={{
        select: {
          MenuProps: {
            ...(container ? { container } : {}),
            slotProps: { paper: { sx: { maxHeight: 130 } } },
          },
        },
      }}
    >
      {choices.map((choice) => (
        <MenuItem key={choice} value={choice} disabled={choice === "Disabled"}>
          {choice}
        </MenuItem>
      ))}
    </CockpitTextField>
  );
}

function PlainMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [picked, setPicked] = useState("");
  return (
    <>
      <Button data-fixture-menu-trigger onClick={(event) => setAnchor(event.currentTarget)}>
        Actions {picked}
      </Button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ root: { "data-ui-exclusive-layer": "" } as object }}
      >
        {choices.map((choice) => (
          <MenuItem
            key={choice}
            disabled={choice === "Disabled"}
            onClick={() => {
              setPicked(choice);
              setAnchor(null);
            }}
          >
            {choice}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function SessionMenu() {
  const [anchor, setAnchor] =
    useState<Parameters<typeof DesktopSessionMenu>[0]["menuAnchor"]>(null);
  const [action, setAction] = useState("");
  return (
    <>
      <Button
        data-desktop-item="popup-fixture"
        onClick={(event) => setAnchor({ row: session, el: event.currentTarget })}
      >
        Session {action}
      </Button>
      <DesktopSessionMenu
        desktop
        menuAnchor={anchor}
        setMenuAnchor={setAnchor}
        setMovePicker={() => setAction("Move")}
        onRequestDelete={() => setAction("Trash")}
        requestRenameFromMenu={() => setAction("Rename")}
        menuHandedOff={false}
        parentOf={new Map()}
        detachChildSession={() => {}}
        menuSessionMuted={false}
        toggleMenuSessionNotifications={() => setAction("Mute")}
        menuHibernate="busy"
        hibernateMenuSession={() => setAction("Hibernate")}
        menuProjection="history"
        setMenuProjection={() => {}}
        onRequestReload={() => setAction("Reload")}
      />
    </>
  );
}

function HorizontalOptions() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [picked, setPicked] = useState("");
  return (
    <>
      <Button data-fixture-horizontal onClick={(event) => setAnchor(event.currentTarget)}>
        Horizontal {picked}
      </Button>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
        <Stack direction="row" role="menu" aria-orientation="horizontal" data-desktop-option-list>
          {["One", "Two", "Three"].map((value) => (
            <Button
              key={value}
              role="menuitem"
              onClick={() => {
                setPicked(value);
                setAnchor(null);
              }}
            >
              {value}
            </Button>
          ))}
        </Stack>
      </Popover>
    </>
  );
}

function LinkedFilter() {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  return (
    <Box data-fixture-linked-filter>
      <TextField
        label="Filter defaults"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        slotProps={{ htmlInput: { "aria-controls": "fixture-linked-list" } }}
      />
      <MenuList id="fixture-linked-list" aria-label="Defaults">
        {choices
          .filter((choice) => choice.toLowerCase().includes(query.toLowerCase()))
          .map((choice) => (
            <MenuItem
              key={choice}
              disabled={choice === "Disabled"}
              selected={choice === picked}
              onClick={() => setPicked(choice)}
            >
              {choice}
            </MenuItem>
          ))}
      </MenuList>
    </Box>
  );
}

function CustomChoiceMenu() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("Alpha");
  return (
    <ChoiceMenu
      label="Custom options"
      open={open}
      onOpenChange={setOpen}
      value={value}
      onChange={setValue}
      options={choices
        .filter((choice) => choice !== "Disabled")
        .map((choice) => ({ id: choice, title: choice }))}
    />
  );
}

function PopupHarness() {
  const [form, setForm] = useState(false);
  const [project, setProject] = useState("");
  const formHost = useRef<HTMLDivElement>(null);
  const entries: WorkspaceEntry[] = [
    { value: "a", label: "Alpha project", help: "/work/alpha" },
    { value: "b", label: "Beta project", help: "/work/beta" },
    { value: "j", label: "Juliet project", help: "/work/juliet" },
  ];
  return (
    <Stack spacing={2} sx={{ width: 350, m: 3 }}>
      <Button data-fixture-form onClick={() => setForm(true)}>
        Open form
      </Button>
      <Dialog open={form} onClose={() => setForm(false)}>
        {/* The Settings workbench's popup container lives INSIDE the owning
            form. Its exclusive form router is not the Select's keymap. */}
        <Box
          ref={formHost}
          data-ui-exclusive-layer
          data-desktop-modal-keys="own"
          data-desktop-keys="own"
          sx={{ p: 2, width: 320 }}
        >
          <SelectionField container={() => formHost.current} />
          <LinkedFilter />
          <Button data-fixture-dismiss onClick={() => setForm(false)}>
            Close
          </Button>
        </Box>
      </Dialog>
      <PlainMenu />
      <SessionMenu />
      <HorizontalOptions />
      <Autocomplete
        id="popup-autocomplete"
        options={choices}
        getOptionDisabled={(choice) => choice === "Disabled"}
        renderInput={(params) => <TextField {...params} label="Search options" />}
      />
      <CustomChoiceMenu />
      <Box data-fixture-workspace>
        <WorkspacePicker
          cockpit
          entries={entries}
          value={project}
          onChange={setProject}
          label="Project"
        />
      </Box>
    </Stack>
  );
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const active = () => document.activeElement as HTMLElement;
const cursor = () => active().textContent?.trim();
const list = () =>
  document.querySelector<HTMLElement>(
    ".MuiPopover-root:not(.MuiModal-hidden) [role='listbox'], .MuiPopover-root:not(.MuiModal-hidden) [role='menu']",
  );
const delay = (ms = 35) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => unknown, description: string): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay();
  }
  throw new Error(`${description}; active=${active()?.outerHTML.slice(0, 400)}`);
}
function query<T extends HTMLElement = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  check(element, `Missing ${selector}`);
  return element;
}
function click(selector: string): HTMLElement {
  const element = query(selector);
  element.focus();
  flushSync(() => element.click());
  return element;
}
function openSelect(): HTMLElement {
  const trigger = query("[role='combobox']:not(input)");
  trigger.focus();
  flushSync(() =>
    trigger.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    ),
  );
  return trigger;
}
function key(value: string, code: string, fields: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: value,
    code,
    bubbles: true,
    cancelable: true,
    ...fields,
  });
  flushSync(() => active().dispatchEvent(event));
  return event;
}

async function checkSelect(): Promise<void> {
  click("[data-fixture-form]");
  await until(() => document.querySelector("[data-fixture-dismiss]"), "form opens");
  const trigger = openSelect();
  await until(
    () => cursor() === "Alpha" && !!list()?.contains(active()),
    "Select opens on current option",
  );
  const first = active();
  key("j", "KeyJ");
  check(cursor() === "Beta", "j skips disabled, not MUI J typeahead, inside an exclusive form");
  key("Process", "KeyK", { keyCode: 229 });
  check(active() === first, "idle CJK k returns to the current option");
  key("G", "KeyG", { shiftKey: true });
  check(cursor() === "Zulu", "G goes to the end");
  key("j", "KeyJ");
  check(cursor() === "Zulu", "Select keeps MUI's native no-wrap edge");
  key("g", "KeyG");
  key("g", "KeyG");
  check(active() === first, "gg goes to the first option");
  key("d", "KeyD", { ctrlKey: true });
  check(active() !== first && cursor() !== "Zulu", "Ctrl+D advances a half page");
  key("u", "KeyU", { ctrlKey: true });
  check(active() === first, "Ctrl+U returns a half page");
  check(first.getAttribute("aria-selected") === "true", "movement has not changed the value");
  key("j", "KeyJ");
  check(active().getAttribute("aria-selected") === "false", "focus and selection remain distinct");
  check(
    active().matches(":focus-visible, .Mui-focusVisible, [data-desktop-popup-cursor]") &&
      getComputedStyle(active()).boxShadow !== "none",
    "the new option has a visibly painted keyboard perimeter",
  );
  key("l", "KeyL");
  await until(() => !list() && active() === trigger, "l selects and restores trigger focus");
  check(trigger.textContent?.trim() === "Beta", "l commits the focused option");
  openSelect();
  await until(() => cursor() === "Beta" && !!list()?.contains(active()), "reopen on new value");
  key("h", "KeyH");
  await until(
    () => !list() && active() === trigger,
    "h closes the Select and returns to its trigger",
  );
  check(!!document.querySelector("[data-fixture-dismiss]"), "h did not close the owning form");
  check(
    key("h", "KeyH", { repeat: true }).defaultPrevented,
    "held dismiss stroke never reaches the exposed form",
  );
  active().dispatchEvent(new KeyboardEvent("keyup", { key: "h", code: "KeyH", bubbles: true }));
  click("[data-fixture-dismiss]");
  await until(
    () => !document.querySelector("[data-fixture-dismiss]"),
    "owning form closes separately",
  );
}

async function checkLinkedFilter(): Promise<void> {
  click("[data-fixture-form]");
  await until(
    () => document.querySelector("[data-fixture-linked-filter] input"),
    "linked search form opens",
  );
  const input = query<HTMLInputElement>("[data-fixture-linked-filter] input");
  input.focus();
  const selected = () => document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
  key("j", "KeyJ", { ctrlKey: true });
  check(selected()?.textContent === "Alpha" && active() === input, "first linked search option");
  key("j", "KeyJ", { ctrlKey: true });
  check(
    selected()?.textContent === "Beta" && active() === input,
    "linked search skips disabled while retaining Insert",
  );
  check(selected()?.hasAttribute("data-desktop-search-cursor"), "linked search paints its cursor");
  key("l", "KeyL", { ctrlKey: true });
  check(
    selected()?.classList.contains("Mui-selected"),
    "linked search activates via the real MenuItem callback",
  );
  check(!key("k", "KeyK").defaultPrevented, "plain letters stay with the linked filter");
  typeQuery(input, "zzz");
  check(!input.hasAttribute("aria-activedescendant"), "query changes clear stale cursors");
  check(
    key("j", "KeyJ", { ctrlKey: true }).defaultPrevented && active() === input,
    "empty linked list still owns its motion",
  );
  key("h", "KeyH", { ctrlKey: true });
  check(input.value === "", "Ctrl+H clears the linked filter");
  click("[data-fixture-dismiss]");
  await until(() => !document.querySelector("[data-fixture-dismiss]"), "linked filter closes");
}

async function checkChoiceMenu(): Promise<void> {
  const trigger = click("[data-ui-choice-menu]");
  await until(() => !!document.querySelector("[data-choice-menu-cursor]"), "ChoiceMenu opens");
  const row = () => document.querySelector("[data-choice-menu-cursor]");
  const initial = row();
  key("Process", "KeyJ", { keyCode: 229 });
  check(
    row() !== initial && row()?.textContent?.includes("Beta"),
    "ChoiceMenu resolves physical j",
  );
  key("k", "KeyK");
  check(row() === initial, "ChoiceMenu k returns");
  key("d", "KeyD", { ctrlKey: true });
  check(row() !== initial, "ChoiceMenu page down");
  key("u", "KeyU", { ctrlKey: true });
  check(row() === initial, "ChoiceMenu page up");
  key("l", "KeyL");
  await until(() => !row() && active() === trigger, "ChoiceMenu l selects");
}

async function checkMenu(): Promise<void> {
  const trigger = click("[data-fixture-menu-trigger]");
  await until(() => cursor() === "Alpha" && !!list()?.contains(active()), "menu cursor");
  key("k", "KeyK");
  check(cursor() === "Zulu", "ordinary Menu wraps like ArrowUp");
  key("j", "KeyJ");
  check(cursor() === "Alpha", "ordinary Menu wraps like ArrowDown");
  const paper = list()!.closest<HTMLElement>(".MuiPopover-paper")!;
  paper.tabIndex = -1;
  paper.focus();
  check(active() === paper, "fixture parks focus on the popup frame");
  key("j", "KeyJ");
  check(cursor() === "Alpha" && list()?.contains(active()), "j enters the menu from its Paper");
  key("j", "KeyJ", { isComposing: true });
  check(cursor() === "Alpha", "composition cannot move or trigger MUI typeahead");
  const enter = key("Enter", "Enter", { isComposing: true });
  check(
    !enter.defaultPrevented && list()?.contains(active()),
    "composition Enter does not activate",
  );
  key("j", "KeyJ");
  check(cursor() === "Beta", "j resumes after composition");
  key(" ", "Space");
  check(
    document.documentElement.dataset.desktopLeader !== "armed",
    "menu Space never arms the workspace leader",
  );
  key("Enter", "Enter");
  await until(() => !list() && active() === trigger, "Enter chooses the menu item");
  check(trigger.textContent?.includes("Beta"), "Enter invokes the chosen menu callback");
}

async function checkSessionMenu(): Promise<void> {
  const trigger = click("[data-desktop-item='popup-fixture']");
  await until(
    () => active().getAttribute("data-session-shortcut") === ",",
    "session action menu owns focus",
  );
  key("j", "KeyJ");
  check(
    active().getAttribute("data-session-shortcut") === "r",
    "j moves the real session actions cursor",
  );
  key("k", "KeyK");
  check(active().getAttribute("data-session-shortcut") === ",", "k moves it back");
  key("G", "KeyG", { shiftKey: true });
  check(active().getAttribute("data-session-shortcut") === "x", "session menu G");
  key("g", "KeyG");
  key("g", "KeyG");
  key("d", "KeyD", { ctrlKey: true });
  check(active().getAttribute("data-session-shortcut") !== ",", "session menu Ctrl+D");
  key("u", "KeyU", { ctrlKey: true });
  check(active().getAttribute("data-session-shortcut") === ",", "session menu Ctrl+U");
  key("j", "KeyJ");
  key("l", "KeyL", { ctrlKey: true });
  await until(
    () => !list() && active() === trigger,
    "Ctrl+L chooses the cursor rather than the Reload mnemonic",
  );
  check(trigger.textContent?.includes("Rename"), "session action callback");
  click("[data-desktop-item='popup-fixture']");
  await until(() => !!list()?.contains(active()), "session menu reopens");
  key("h", "KeyH", { ctrlKey: true });
  await until(
    () => !list() && active() === trigger,
    "Ctrl+H closes rather than the Hibernate mnemonic",
  );
}

async function checkHorizontal(): Promise<void> {
  const trigger = click("[data-fixture-horizontal]");
  await until(() => !!list(), "custom Popover opens");
  key("l", "KeyL");
  check(cursor() === "One", "horizontal l enters the first choice");
  key("l", "KeyL");
  check(cursor() === "Two", "horizontal l moves right");
  key("ArrowRight", "ArrowRight");
  check(cursor() === "Three", "horizontal native arrow matches l");
  key("ArrowLeft", "ArrowLeft");
  check(cursor() === "Two", "horizontal native arrow matches h");
  key("h", "KeyH");
  check(cursor() === "One", "horizontal h moves left");
  key("Enter", "Enter");
  await until(() => !list() && active() === trigger, "horizontal Enter chooses");
  check(trigger.textContent?.includes("One"), "horizontal choice callback");
}

function typeQuery(input: HTMLInputElement, value: string): void {
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function checkAutocomplete(): Promise<void> {
  const input = query<HTMLInputElement>("#popup-autocomplete");
  input.focus();
  key("ArrowDown", "ArrowDown");
  await until(() => !!document.querySelector(".MuiAutocomplete-popper"), "Autocomplete opens");
  // With autoHighlight off, the first native arrow may only open the list.
  if (!input.getAttribute("aria-activedescendant")) key("ArrowDown", "ArrowDown");
  await until(() => !!input.getAttribute("aria-activedescendant"), "Autocomplete native highlight");
  const highlighted = () =>
    document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
  const initial = highlighted();
  for (const letter of ["j", "k", "h", "l"]) {
    check(
      !key(letter, `Key${letter.toUpperCase()}`).defaultPrevented,
      "plain search letters stay with Insert",
    );
    check(highlighted() === initial, "plain search letters never move the virtual cursor");
  }
  key("Process", "KeyJ", { keyCode: 229, ctrlKey: true });
  check(
    highlighted()?.textContent === "Beta" && active() === input,
    "Ctrl+J moves the virtual cursor over a disabled option",
  );
  check(highlighted()?.classList.contains("Mui-focusVisible"), "MUI paints its keyboard highlight");
  key("k", "KeyK", { ctrlKey: true });
  check(highlighted() === initial, "Ctrl+K keeps input focus and moves back");
  key("d", "KeyD", { ctrlKey: true });
  check(highlighted() !== initial && active() === input, "Autocomplete Ctrl+D moves a half page");
  key("u", "KeyU", { ctrlKey: true });
  check(highlighted() === initial, "Autocomplete Ctrl+U moves back");
  key("j", "KeyJ", { ctrlKey: true, isComposing: true });
  check(highlighted() === initial, "Autocomplete composition owns Ctrl+J");
  key("l", "KeyL", { ctrlKey: true });
  await until(
    () =>
      active() === input &&
      input.value === "Alpha" &&
      !document.querySelector(".MuiAutocomplete-popper"),
    "Ctrl+L selects and retains the input",
  );
  key("ArrowDown", "ArrowDown");
  await until(() => document.querySelector(".MuiAutocomplete-popper"), "Autocomplete reopens");
  typeQuery(input, "no-match");
  await until(() => !!document.querySelector(".MuiAutocomplete-noOptions"), "empty Autocomplete");
  check(
    key("j", "KeyJ", { ctrlKey: true }).defaultPrevented && active() === input,
    "empty options still own Ctrl+J",
  );
  check(
    key("l", "KeyL", { ctrlKey: true }).defaultPrevented && input.value === "no-match",
    "empty Ctrl+L cannot select or submit",
  );
  key("h", "KeyH", { ctrlKey: true });
  await until(
    () => !document.querySelector(".MuiAutocomplete-popper") && active() === input,
    "Ctrl+H closes even an empty Autocomplete",
  );
}

async function checkWorkspacePicker(): Promise<void> {
  const trigger = query<HTMLInputElement>("[data-fixture-workspace] input[role='combobox']");
  trigger.focus();
  key("Enter", "Enter");
  await until(
    () => document.querySelector("input[aria-label='Search projects']"),
    "WorkspacePicker search opens",
  );
  const search = query<HTMLInputElement>("input[aria-label='Search projects']");
  await until(() => active() === search, "WorkspacePicker owns focus");
  const before = search.getAttribute("aria-activedescendant");
  key("j", "KeyJ", { ctrlKey: true });
  check(
    search.getAttribute("aria-activedescendant") !== before && active() === search,
    "existing searchable WorkspacePicker retains Ctrl+J",
  );
  check(!key("h", "KeyH").defaultPrevented, "WorkspacePicker keeps plain search letters");
  key("k", "KeyK", { ctrlKey: true });
  const current = document.getElementById(search.getAttribute("aria-activedescendant") ?? "");
  check(current, "WorkspacePicker has a real cursor row");
  current.focus();
  key("G", "KeyG", { shiftKey: true });
  check(cursor()?.includes("Juliet"), "WorkspacePicker G reaches its last project");
  key("g", "KeyG");
  key("g", "KeyG");
  check(cursor()?.includes("Alpha"), "WorkspacePicker gg reaches its first project");
  key("h", "KeyH", { ctrlKey: true });
  await until(
    () => !document.querySelector("input[aria-label='Search projects']"),
    "WorkspacePicker closes without moving the form",
  );
}

export async function runOptionPopupBrowserConformance(): Promise<string[]> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const results: string[] = [];
  setVimSetting(true);
  try {
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={desktop}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <PopupHarness />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
    await delay(100);
    for (const [name, run] of [
      [
        "Cockpit Select inside an exclusive form: hjkl, gg/G, pages, disabled rows and restored focus",
        checkSelect,
      ],
      [
        "Linked MUI MenuList search: Control cursor, activation, query reset and empty result",
        checkLinkedFilter,
      ],
      ["Custom ChoiceMenu: physical movement, Control pages and choice", checkChoiceMenu],
      ["MUI Menu: wrap, Paper fallback, IME, Space isolation, activation", checkMenu],
      [
        "Real session actions: cursor, pages, mnemonic-safe activation and dismissal",
        checkSessionMenu,
      ],
      ["Custom horizontal option Popover: h/l and Enter", checkHorizontal],
      [
        "MUI Autocomplete: Ctrl motions, visible virtual cursor, Insert, IME and empty results",
        checkAutocomplete,
      ],
      ["WorkspacePicker keeps its custom Input-with-Options ownership", checkWorkspacePicker],
    ] as const) {
      await run();
      results.push(name);
    }
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={mobile}>
          <BrowserProductTheme>
            <SelectionField />
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
    await delay(100);
    const trigger = openSelect();
    await until(() => cursor() === "Alpha" && !!list()?.contains(active()), "mobile Menu opens");
    key("j", "KeyJ");
    check(cursor() === "Juliet", "outside Desktop MUI typeahead remains native");
    key("Escape", "Escape");
    await until(() => !list() && active() === trigger, "mobile Escape unchanged");
    results.push("Mobile keeps MUI's hardware typeahead and Escape");
    return results;
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}
