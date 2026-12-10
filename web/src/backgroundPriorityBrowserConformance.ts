import { mountBackgroundDockDensityFixture } from "./backgroundDockDensityBrowserConformance";
import { closeBackgroundTasks, inspectorState } from "./backgroundTaskInspectorState";

function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}

async function waitFor(test: () => unknown, message: string) {
  for (let i = 0; i < 200; i++) {
    if (test()) return;
    await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }
  throw Error(message);
}

async function press(node: HTMLElement, key: string) {
  node.focus({ preventScroll: true });
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  node.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code: "Key" + key.toUpperCase(),
      bubbles: true,
      cancelable: true,
    }),
  );
}

export async function runBackgroundPriorityConformance() {
  const font = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "10.4px";
  const fixture = await mountBackgroundDockDensityFixture();
  const find = (selector: string) => fixture.container.querySelector<HTMLElement>(selector);
  const rows = () => [
    ...fixture.container.querySelectorAll<HTMLElement>("[data-background-work-row]"),
  ];
  const summary = () => find('[data-background-dock-summary="commands"]')!;
  const chip = () => find("[data-background-work-chip-slot] button");
  try {
    fixture.render(true, 1220);
    fixture.setPriorityScenario("sync");
    await waitFor(
      () => !find("[data-background-work-dock]") && !chip(),
      "two synchronous failures never create a Background dock or recovery chip",
    );
    check(
      fixture.container.querySelectorAll('[data-tool-status="failed"]').length === 2,
      "both foreground failures remain transcript rows",
    );

    fixture.setPriorityScenario("mixed");
    await waitFor(
      () => summary() && rows().length === 3,
      "two delegates and one review are full rows; commands initially one summary",
    );
    check(rows()[0]?.dataset.backgroundWorkRow === "priority-delegate-2", "newest delegate first");
    check(
      rows()[1]?.dataset.backgroundWorkRow?.startsWith("watch:"),
      "second delegate before review",
    );
    check(
      rows()[2]?.dataset.backgroundWorkRow === "call:priority-review",
      "review before commands",
    );
    check(
      rows()[2]?.querySelector("[data-work-activity]")?.textContent === "approve · 2 findings",
      "review verdict + findings occupy activity",
    );
    check(
      find('[aria-label="2 agents"]') &&
        find('[aria-label="2 cmds"]') &&
        find('[aria-label="1 failed"]'),
      "tier-specific header counts avoid double counting",
    );
    check(summary().getAttribute("aria-expanded") === "false", "command group initially collapsed");
    check(
      summary().textContent?.includes("2 commands") &&
        summary().textContent?.includes("git show --stat") &&
        summary().textContent?.includes("1m 12s"),
      "summary names longest-running semantic command and clock",
    );
    check(
      summary().textContent?.includes("1 command exit 1 · 3m ago"),
      "actual background failure remains visible",
    );
    await waitFor(
      () => summary().textContent?.includes("Verifying 18 files"),
      "longest command renders last output line while collapsed",
    );
    await waitFor(() => !chip(), "visible tiers suppress floating duplicate chip");
    check(Math.abs(summary().getBoundingClientRect().height - 26) <= 1, "one dense summary line");
    summary().focus();
    await press(summary(), "l");
    await waitFor(
      () => rows().length === 6 && summary().getAttribute("aria-expanded") === "true",
      "l expands inline",
    );
    check(
      inspectorState().sessionId !== "density-parent",
      "inline expansion never opens inspector",
    );
    check(
      rows()
        .slice(3)
        .every((row) => row.dataset.backgroundWorkRow?.startsWith("priority-command-")),
      "command rows are all in trailing group",
    );
    const oldest = find('[data-background-work-row="priority-command-oldest"]')!;
    check(
      oldest.querySelector("[data-work-title]")?.textContent?.startsWith("git show --stat"),
      "expanded command label is semantic",
    );
    check(
      oldest
        .getAttribute("aria-label")
        ?.includes("cd '/work/matrix' && MODE=fixture git -C /work/matrix"),
      "full command remains accessible",
    );
    oldest.click();
    await waitFor(
      () => find("[data-background-tool-details]")?.textContent?.includes("cd '/work/matrix'"),
      "individual details retain the full command",
    );
    await press(oldest, "h");
    await waitFor(
      () => !find("[data-background-tool-details]"),
      "h closes individual inline details first",
    );
    await press(oldest, "h");
    await waitFor(
      () => rows().length === 3 && document.activeElement === summary(),
      "h from a command row collapses its group and restores focus",
    );
    summary().click();
    await waitFor(() => rows().length === 6, "click expands command group inline");

    fixture.setBarSession("density-other");
    await waitFor(
      () => rows().length === 3,
      "another session retains independent collapsed preference",
    );
    fixture.setBarSession("density-parent");
    await waitFor(() => rows().length === 6, "original session restores its expansion");
    fixture.setPriorityScenario("sync");
    await waitFor(() => !summary(), "group unmounts when absent");
    fixture.setPriorityScenario("mixed");
    await waitFor(() => rows().length === 6, "expansion persists across group unmount");
    summary().focus();
    await press(summary(), "h");
    await waitFor(() => rows().length === 3, "h on group collapses");
    fixture.render(true, 500);
    check(summary().scrollWidth <= summary().clientWidth + 1, "summary fits narrow Desktop pane");

    document.documentElement.style.fontSize = "16px";
    fixture.render(false, 390);
    const rail = find("[data-background-dock-rows=rail]")!;
    const commands = find('[data-background-dock-summary="commands-mobile"]')!;
    check(
      rail.children.length === 4 && rail.lastElementChild === commands,
      "mobile rail has two delegates, one review and exactly one trailing command card",
    );
    check(
      rows().length === 3 && commands.getBoundingClientRect().height >= 44,
      "mobile never shows individual commands, card is touch-sized",
    );
    check(
      commands.textContent?.includes("2 commands") &&
        commands.textContent?.includes("1 failed command"),
      "mobile summary distinguishes running and failed commands",
    );
    check(
      rail.scrollWidth > rail.clientWidth && getComputedStyle(rail).scrollSnapType.includes("x"),
      "command card stays in horizontal snap rail",
    );
    commands.click();
    check(
      inspectorState().sessionId === "density-parent" && inspectorState().key === null,
      "mobile trailing summary opens the existing Tasks sheet",
    );
    closeBackgroundTasks();

    document.documentElement.style.fontSize = "10.4px";
    fixture.render(true, 1220);
    fixture.setPriorityScenario("quiet");
    check(
      find("[data-background-work-dock]") && !find("[data-background-dock-rows]"),
      "recent quiet work retains header only, no empty body",
    );
    return "admission, agent/review priority, command summary/output and inline keys, per-session expansion, mobile trailing summary, quiet header";
  } finally {
    fixture.close();
    document.documentElement.style.fontSize = font;
  }
}
