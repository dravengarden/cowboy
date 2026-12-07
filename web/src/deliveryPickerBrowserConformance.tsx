import { useState } from "react";
import { Menu, MenuItem } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BrowserProductTheme } from "./browserProductTheme";
import { DeliveryPicker } from "./DeliveryPicker";
import { SurfaceContext, type SurfaceProfile } from "./surface/SurfaceProfile";

/** A Desktop profile regardless of the test browser's pointer devices. */
const DESKTOP: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { DesktopCommandProvider } from "./desktop/commands/DesktopCommandProvider";

/** The live session view offers Steer at once: a slow or failing options
 *  read never shows it as unavailable. */

/** Antigravity queued rows offer Wrap up & send next for Owner rows (including
 *  while self-editing that exact row), while blocking non-Owner rows and
 *  unrelated edit holds. */
async function checkQueuedAntigravityWrapUp(
  root: ReturnType<typeof createRoot>,
  check: (value: unknown, message: string) => void,
  key: (key: string, extra?: KeyboardEventInit) => void,
): Promise<void> {
  const wrapped: string[] = [];
  let editing = false;
  let editingId: string | null = null;
  let editingToken: string | null = null;
  globalThis.fetch = async () =>
    Response.json({
      target: { worker_epoch: "w-agy", turn_id: "t-agy" },
      steer: false,
      wrap_up_steering: true,
      wrap_up_queued_supported: true,
      wrap_up_draft_supported: true,
      controls: { version: 1, next_checkpoint: false },
      status: "busy",
      paused: false,
      editing,
      editing_id: editingId,
      editing_token: editingToken,
      hold: null,
      policy: { mode: "next_turn", revision: 0 },
    });
  const open = (opts: {
    session: string;
    ownerAuthored: boolean;
    editingRowId?: string | null;
    editingToken?: string | null;
  }): void => {
    const anchor = document.createElement("button");
    document.body.append(anchor);
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={DESKTOP}>
          <DesktopWorkspaceProvider>
            <DesktopCommandProvider>
              <BrowserProductTheme>
                <DeliveryPicker
                  sessionId={opts.session}
                  anchor={anchor}
                  busy
                  steerReady={false}
                  wrapUpReady
                  contextReady
                  ownerAuthored={opts.ownerAuthored}
                  editingRowId={opts.editingRowId ?? null}
                  editingToken={opts.editingToken ?? null}
                  disallowSteer
                  paused={false}
                  queueCount={0}
                  queued
                  onClose={() => {}}
                  onNextTurn={() => {}}
                  onQueueFront={() => {}}
                  onSteer={() => {}}
                  onWrapUp={(target) => wrapped.push(target?.turn_id ?? "none")}
                  onSendAndPause={() => {}}
                  onStop={() => {}}
                />
              </BrowserProductTheme>
            </DesktopCommandProvider>
          </DesktopWorkspaceProvider>
        </SurfaceContext.Provider>,
      )
    );
  };
  const wrapRow = () =>
    document.querySelector<HTMLElement>('[data-delivery-command="wrap_up"]');
  const frontRow = () =>
    document.querySelector<HTMLElement>('[data-delivery-command="front"]');

  // 1. Owner queued row at index 0: Wrap up is enabled and focused once fresh target arrives while Queue first is Already first.
  open({ session: "agy-owner-q0", ownerAuthored: true });
  for (
    let i = 0;
    i < 60 &&
      (document.activeElement !== wrapRow() ||
        wrapRow()?.getAttribute("aria-disabled") === "true");
    i++
  ) {
    await new Promise((r) => setTimeout(r, 20));
  }
  check(
    wrapRow()?.getAttribute("aria-disabled") !== "true" &&
      document.activeElement === wrapRow(),
    `Antigravity Owner queued row offers and focuses Wrap up & send next (ariaDisabled=${wrapRow()?.getAttribute("aria-disabled")}, active=${document.activeElement?.getAttribute("data-delivery-command") ?? document.activeElement?.tagName}, picker=${document.querySelector("[data-delivery-picker]")?.textContent})`,
  );
  check(
    frontRow()?.getAttribute("aria-disabled") === "true" &&
      frontRow()?.textContent?.includes("Already first"),
    "Queued row at index 0 still marks Queue first as Already first",
  );
  key("Enter");
  check(
    wrapped.at(-1) === "t-agy",
    "Activating Wrap up on an Antigravity queued row forwards the captured turn target",
  );
  flushSync(() => root.render(<></>));

  // 2. Non-Owner queued row: disabled with provenance explanation.
  open({ session: "agy-peer-q0", ownerAuthored: false });
  for (let i = 0; i < 60 && !wrapRow(); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 80));
  check(
    wrapRow()?.getAttribute("aria-disabled") === "true" &&
      wrapRow()?.textContent?.includes("Only your own messages can request wrap-up"),
    "Non-Owner queued row disables Wrap up with provenance explanation",
  );
  flushSync(() => root.render(<></>));

  // 3. Self-editing the same row keeps Wrap up enabled; editing another row blocks it.
  editing = true;
  editingId = "q-self";
  editingToken = "tok-self";
  open({ session: "agy-self-edit", ownerAuthored: true, editingRowId: "q-self", editingToken: "tok-self" });
  for (
    let i = 0;
    i < 60 &&
      (document.activeElement !== wrapRow() ||
        wrapRow()?.getAttribute("aria-disabled") === "true");
    i++
  ) {
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 80));
  check(
    wrapRow()?.getAttribute("aria-disabled") !== "true",
    "Self-editing a queued row keeps Wrap up enabled",
  );
  flushSync(() => root.render(<></>));

  editingId = "q-self";
  editingToken = "tok-other-tab";
  open({ session: "agy-other-edit", ownerAuthored: true, editingRowId: "q-self", editingToken: "tok-self" });
  for (let i = 0; i < 60 && !wrapRow()?.textContent?.includes("Finish editing"); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
  check(
    wrapRow()?.getAttribute("aria-disabled") === "true" &&
      wrapRow()?.textContent?.includes("Finish editing queued message first"),
    "Editing a different queued row still blocks Wrap up",
  );
  flushSync(() => root.render(<></>));
}

async function checkLiveSteer(
  root: ReturnType<typeof createRoot>,
  check: (value: unknown, message: string) => void,
  key: (key: string, extra?: KeyboardEventInit) => void,
): Promise<void> {
  const steered: string[] = [];
  let reads = 0;
  let mode: "hang" | "fail-once" | "native-cycle" = "hang";
  globalThis.fetch = async () => {
    reads++;
    if (mode === "hang") return await new Promise<Response>(() => {});
    if (mode === "fail-once" && reads === 1) throw new TypeError("network");
    return Response.json({
      target: {
        worker_epoch: "w",
        turn_id: mode === "native-cycle" ? "native-cycle-a" : "live",
      },
      steer: true,
      controls: { version: 1, next_checkpoint: mode === "native-cycle" },
      status: "busy",
      paused: false,
      hold: null,
      policy: { mode: "steer", revision: 0 },
    });
  };
  const open = (session: string): void => {
    const anchor = document.createElement("button");
    document.body.append(anchor);
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={DESKTOP}>
          <DesktopWorkspaceProvider>
            <DesktopCommandProvider>
              <BrowserProductTheme>
                <DeliveryPicker
                  sessionId={session}
                  anchor={anchor}
                  busy
                  steerReady
                  paused={false}
                  queueCount={0}
                  onClose={() => {}}
                  onNextTurn={() => {}}
                  onQueueFront={() => {}}
                  onSteer={(target) => steered.push(target?.turn_id ?? "capture")}
                  onSendAndPause={() => {}}
                  onStop={() => {}}
                />
              </BrowserProductTheme>
            </DesktopCommandProvider>
          </DesktopWorkspaceProvider>
        </SurfaceContext.Provider>,
      )
    );
  };
  const steerRow = () =>
    document.querySelector<HTMLElement>('[data-delivery-command="steer"]');
  open("live-hang");
  for (let attempt = 0; attempt < 50 && document.activeElement !== steerRow(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  check(
    steerRow()?.getAttribute("aria-disabled") !== "true" &&
      document.activeElement === steerRow(),
    "Steer is offered and focused while the options read is still pending",
  );
  check(
    !steerRow()?.textContent?.includes("unavailable"),
    "A pending read never reads as unavailable",
  );
  key("Enter");
  check(steered.at(-1) === "capture", "Steer without a fresh target captures it on submit");
  mode = "fail-once";
  reads = 0;
  flushSync(() => root.render(<></>));
  open("live-retry");
  for (let attempt = 0; attempt < 150 && reads < 2; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(reads >= 2, "a failed options read is retried");
  check(
    !document.querySelector("[data-delivery-picker]")?.textContent?.includes("Runtime unavailable"),
    "a transient failure never shows Runtime unavailable",
  );
  key("Enter");
  check(steered.at(-1) === "live", "after the retry Steer carries the fresh turn");
  flushSync(() => root.render(<></>));
  // Claude's self-started follow-up is named by the worker. Steer joins it
  // and says so instead of "Active turn unavailable".
  mode = "native-cycle";
  reads = 0;
  open("native-cycle");
  const picker = () => document.querySelector("[data-delivery-picker]");
  for (let attempt = 0; attempt < 150 && !picker()?.textContent?.includes("follow-up"); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  check(
    steerRow()?.getAttribute("aria-disabled") !== "true" &&
      steerRow()?.textContent?.includes("Joins the agent's follow-up now"),
    "Steer joins a self-started cycle and says so",
  );
  check(
    !picker()?.textContent?.includes("unavailable"),
    "A self-started cycle never reads as unavailable",
  );
  check(
    document.querySelector('[data-delivery-command="checkpoint"]')
      ?.getAttribute("aria-disabled") !== "true",
    "Next checkpoint joins the same cycle",
  );
  steerRow()?.focus();
  key("Enter");
  check(steered.at(-1) === "native-cycle-a", "Steer carries the self-started cycle as its exact target");
  flushSync(() => root.render(<></>));
}

/** Any MUI menu on Desktop takes the same Vim keys, with no local handler. */
async function checkMenuGrammar(
  root: ReturnType<typeof createRoot>,
  check: (value: unknown, message: string) => void,
  key: (key: string, extra?: KeyboardEventInit) => void,
): Promise<void> {
  const picked: string[] = [];
  let closed = 0;
  flushSync(() =>
    root.render(
      <SurfaceContext.Provider value={DESKTOP}>
        <DesktopWorkspaceProvider>
          <DesktopCommandProvider>
            <BrowserProductTheme>
              <Menu
                open
                anchorReference="anchorPosition"
                anchorPosition={{ top: 40, left: 40 }}
                onClose={() => closed++}
              >
                {["One", "Two", "Three"].map((label) => (
                  <MenuItem
                    key={label}
                    data-menu-row={label}
                    onClick={() => picked.push(label)}
                  >
                    {label}
                  </MenuItem>
                ))}
              </Menu>
            </BrowserProductTheme>
          </DesktopCommandProvider>
        </DesktopWorkspaceProvider>
      </SurfaceContext.Provider>,
    )
  );
  const row = () => document.activeElement?.getAttribute("data-menu-row");
  for (let attempt = 0; attempt < 50 && row() !== "One"; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  check(row() === "One", "A menu opens on its first row");
  key("j", { code: "KeyJ" });
  check(row() === "Two", "j moves down any Desktop menu");
  key("G", { code: "KeyG", shiftKey: true });
  check(row() === "Three", "G reaches the last menu row");
  key("k", { code: "KeyK" });
  check(row() === "Two", "k moves up any Desktop menu");
  key("l", { code: "KeyL" });
  check(picked.at(-1) === "Two", "l activates the menu row");
  key("h", { code: "KeyH" });
  check(closed === 1, "h closes the menu");
}

async function checkIdleDeliveryMenu(
  root: ReturnType<typeof createRoot>,
  check: (value: unknown, message: string) => void,
  key: (key: string, extra?: KeyboardEventInit) => void,
): Promise<void> {
  const calls: string[] = [];
  const anchor = document.createElement("button");
  anchor.style.position = "fixed";
  anchor.style.bottom = "20px";
  anchor.style.right = "20px";
  document.body.append(anchor);
  // No policy reply is needed to highlight or choose the idle Send row.
  globalThis.fetch = async () => await new Promise<Response>(() => {});
  const show = (profile: SurfaceProfile) => flushSync(() =>
    root.render(
      <SurfaceContext.Provider value={profile}>
        <DesktopWorkspaceProvider>
          <DesktopCommandProvider>
            <BrowserProductTheme>
              <DeliveryPicker
                sessionId="idle-delivery-no-read"
                anchor={anchor}
                busy={false}
                paused={false}
                queueCount={0}
                onClose={() => calls.push("close")}
                onNextTurn={() => calls.push("send")}
                onQueueFront={() => calls.push("front")}
                onSteer={() => calls.push("steer")}
                onSendAndPause={() => calls.push("pause")}
                onStop={() => calls.push("stop")}
              />
            </BrowserProductTheme>
          </DesktopCommandProvider>
        </DesktopWorkspaceProvider>
      </SurfaceContext.Provider>,
    )
  );
  const rows = () => Array.from(document.querySelectorAll<HTMLElement>("[data-delivery-command]"));
  try {
    flushSync(() => root.render(null));
    show(DESKTOP);
    for (let i = 0; i < 20 && rows().length === 0; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check(rows().length === 2 && rows()[0]?.textContent?.trim() === "Send" &&
      document.activeElement === rows()[0], "Idle Desktop focuses Send even while options read hangs");
    key("Enter", { repeat: true });
    key("Enter", { isComposing: true });
    check(calls.length === 0, "Held Return and IME still cannot activate the default");
    key("Enter");
    check(calls.join(",") === "send", "One explicit Enter sends");
    key("ArrowDown");
    check(rows()[1]?.textContent?.includes("Send & pause") && document.activeElement === rows()[1], "ArrowDown reaches Send & pause");
    key("k", { code: "KeyK" });
    check(document.activeElement === rows()[0], "k returns to Send");
    key("j", { code: "KeyJ" });
    key("Enter");
    key("Escape");
    check(calls.join(",") === "send,pause,close", "Idle mode selection and dismissal dispatch once");
    flushSync(() => root.render(null));
    show({ kind: "mobile", input: "touch", touchCapable: true, finePointer: false, hover: false });
    for (let i = 0; i < 20 && rows().length === 0; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check(rows().some(row => row.dataset.deliveryCommand === "steer") &&
      rows().some(row => row.dataset.deliveryCommand === "next" && row.textContent?.includes("Next turn")) &&
      rows().some(row => row.dataset.deliveryCommand === "front"),
    "Mobile retains the existing idle picker rows and labels");
  } finally {
    flushSync(() => root.render(null));
    anchor.remove();
  }
}

export async function checkDeliveryPicker(): Promise<string> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  let setBusy!: (busy: boolean) => void;
  let setQueued!: (count: number) => void;
  let setPaused!: (paused: boolean) => void;
  let finishFirstRead!: () => void;
  let reads = 0;
  globalThis.fetch = async () => {
    if (reads++ === 0) {
      await new Promise<void>((resolve) => finishFirstRead = resolve);
    }
    return Response.json({
      target: { worker_epoch: "worker-1", turn_id: "turn-1" },
      steer: true,
      controls: { version: 1, next_checkpoint: true },
      status: "busy",
      paused: false,
      hold: null,
      policy: { mode: "steer", revision: 0 },
    });
  };
  function Harness() {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [busy, updateBusy] = useState(true);
    const [queueCount, updateQueueCount] = useState(0);
    const [paused, updatePaused] = useState(false);
    setBusy = updateBusy;
    setQueued = updateQueueCount;
    setPaused = updatePaused;
    return (
      <BrowserProductTheme>
        <button
          style={{ position: "fixed", bottom: 20, right: 20 }}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          Send…
        </button>
        <DeliveryPicker
          sessionId="fixture"
          anchor={anchor}
          busy={busy}
          paused={paused}
          queueCount={queueCount}
          onClose={() => {
            calls.push("close");
            setAnchor(null);
          }}
          onNextTurn={() => calls.push("next")}
          onQueueFront={() => calls.push("front")}
          onSteer={(target, checkpoint) =>
            calls.push(
              `${checkpoint ? "checkpoint" : "steer"}:${target?.turn_id ?? "capture"}`,
            )}
          onSendAndPause={() => calls.push("pause")}
          onStop={() => calls.push("stop")}
        />
      </BrowserProductTheme>
    );
  }
  const check = (value: unknown, message: string): void => {
    if (!value) throw new Error(message);
  };
  const key = (key: string, extra: KeyboardEventInit = {}): void => {
    flushSync(() =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...extra,
        }),
      )
    );
  };
  const ready = (): boolean =>
    document.activeElement?.getAttribute("data-delivery-command") === "steer" &&
    document.activeElement.getAttribute("aria-disabled") !== "true" &&
    document.activeElement.closest('[role="menu"]')?.getAttribute(
        "aria-busy",
      ) === "false";
  try {
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider value={DESKTOP}>
          <DesktopWorkspaceProvider>
            <DesktopCommandProvider>
              <Harness />
            </DesktopCommandProvider>
          </DesktopWorkspaceProvider>
        </SurfaceContext.Provider>,
      )
    );
    flushSync(() => host.querySelector("button")!.click());
    const initialSteer = document.querySelector<HTMLElement>(
      '[data-delivery-command="steer"]',
    )!;
    check(
      initialSteer.getAttribute("aria-disabled") === "true",
      "Steer is disabled during capability discovery",
    );
    check(
      !initialSteer.classList.contains("Mui-selected"),
      "An unavailable default never looks selected",
    );
    check(
      getComputedStyle(initialSteer).color !== getComputedStyle(
        document.querySelector<HTMLElement>('[data-delivery-command="next"]')!,
      ).color,
      "Unavailable Steer is visually distinct from actionable rows",
    );
    initialSteer.click();
    check(calls.length === 0, "Loading Steer cannot submit a message");
    check(
      initialSteer.textContent?.includes("Checking runtime"),
      "A disabled Steer explains why",
    );
    check(
      !document.querySelector(
        '[data-delivery-command="interrupt"]',
      ),
      "Delivery menu omits interrupt",
    );
    finishFirstRead();
    for (let attempt = 0; attempt < 50 && !ready(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    check(
      document.activeElement?.getAttribute("data-delivery-command") === "steer",
      "Default delivery receives focus",
    );
    check(
      !document.querySelector("[data-delivery-picker] .Mui-selected"),
      "Actions have no selected state",
    );
    check(
      document.querySelectorAll("[data-delivery-picker] .MuiListItemIcon-root")
        .length === 5,
      "Every action has an icon",
    );
    key("Enter", { repeat: true });
    key("Enter", { isComposing: true });
    check(calls.length === 0, "Held Enter and IME cannot deliver");
    key("Enter");
    check(
      calls.at(-1) === "steer:turn-1",
      "Explicit activation retains captured target",
    );
    const before = calls.length;
    flushSync(() => setBusy(false));
    check(
      !initialSteer.classList.contains("Mui-selected"),
      "An expired Steer loses its selected appearance",
    );
    key("Enter");
    check(
      calls.length === before,
      "Expired focused mode does not fall through",
    );
    key("ArrowDown");
    key("Enter");
    check(
      calls.at(-1) === "next",
      "User can explicitly choose next turn after expiration",
    );
    const front = document.querySelector<HTMLElement>(
      '[data-delivery-command="front"]',
    )!;
    check(
      front.getAttribute("aria-disabled") === "true",
      "Empty queue cannot be jumped",
    );
    flushSync(() => {
      setQueued(2);
      setPaused(true);
    });
    front.focus();
    key("Enter");
    check(
      calls.at(-1) === "front",
      "Keyboard chooses queue first without an active turn",
    );
    check(
      front.textContent?.includes("Queue stays paused"),
      "Queue first preserves Pause",
    );
    flushSync(() => setQueued(0));
    const beforeEmptyFront = calls.length;
    key("Enter");
    check(
      calls.length === beforeEmptyFront,
      "A drained queue invalidates focused queue first",
    );
    key("Escape");
    check(calls.at(-1) === "close", "Escape closes only picker");
    // Reopen only after the exit transition unmounted the list, as a person
    // does: the previous opening's options must not consume initial focus.
    await new Promise((resolve) => setTimeout(resolve, 500));
    check(
      !document.querySelector("[data-delivery-picker]"),
      "The closed picker unmounts its list",
    );
    flushSync(() => {
      setBusy(true);
      host.querySelector("button")!.click();
    });
    for (let attempt = 0; attempt < 50 && !ready(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    check(ready(), "A reopened picker focuses its default row");
    key("Enter", { altKey: true });
    check(
      !calls.some((call) => call.startsWith("interrupt")),
      "Alt Enter cannot interrupt",
    );
    // FOCUS.md "Menus": the Vim list grammar, by physical key.
    const focusedCommand = () =>
      document.activeElement?.getAttribute("data-delivery-command");
    key("j", { code: "KeyJ" });
    check(focusedCommand() === "next", "j moves to the next delivery");
    key("Process", { code: "KeyJ", keyCode: 229 } as KeyboardEventInit);
    check(
      focusedCommand() === "front",
      "A CJK input source still moves by physical j",
    );
    key("k", { code: "KeyK" });
    check(focusedCommand() === "next", "k moves to the previous delivery");
    key("G", { code: "KeyG", shiftKey: true });
    check(focusedCommand() === "pause", "G jumps to the last delivery");
    key("g", { code: "KeyG" });
    key("g", { code: "KeyG" });
    check(focusedCommand() === "steer", "gg jumps to the first delivery");
    // MenuItem animates its fill.
    await new Promise((resolve) => setTimeout(resolve, 250));
    check(
      getComputedStyle(document.activeElement!).backgroundColor !==
        "rgba(0, 0, 0, 0)",
      "The Desktop picker paints its cursor row",
    );
    check(
      document.querySelector("[data-delivery-picker-hints]")?.textContent
        ?.includes("Move"),
      "The Desktop picker names its keys",
    );
    const paper = document.querySelector<HTMLElement>("[data-delivery-picker]")!
      .closest<HTMLElement>(".MuiPaper-root")!;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const beforeAnchorLoss = paper.getBoundingClientRect();
    const send = host.querySelector<HTMLButtonElement>("button")!;
    send.style.display = "none";
    window.visualViewport?.dispatchEvent(new Event("resize"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const afterAnchorLoss = paper.getBoundingClientRect();
    check(
      Math.abs(beforeAnchorLoss.top - afterAnchorLoss.top) < 2 &&
        Math.abs(beforeAnchorLoss.left - afterAnchorLoss.left) < 2,
      "Hiding the send anchor does not move the popup to the screen corner",
    );
    const pause = document.querySelector<HTMLElement>(
      '[data-delivery-command="pause"]',
    )!;
    pause.focus();
    key("l", { code: "KeyL" });
    check(calls.at(-1) === "pause", "l activates the focused delivery");
    await checkMenuGrammar(root, check, key);
    await checkLiveSteer(root, check, key);
    await checkQueuedAntigravityWrapUp(root, check, key);
    await checkIdleDeliveryMenu(root, check, key);
    return "Delivery picker preserves exact target, IME/repeat exclusion, disabled focus, Desktop Vim menu grammar, instant idle Send focus and existing Mobile modes";
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    globalThis.fetch = originalFetch;
  }
}
