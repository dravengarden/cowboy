import { readdir, readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals, assertStringIncludes } from "../../../../tools/test-assert.ts";
import {
  type RegisteredShortcut,
  shortcutRegistrationConflict,
} from "./shortcutRegistrationPolicy.ts";

function stringList(block: string, field: string): string[] | undefined {
  const match = new RegExp("\\b" + field + ": \\[([^\\]]*)\\]").exec(block);
  return match?.[1]
    ? [...match[1].matchAll(/"([^"]+)"/g)].map((entry) => entry[1] as string)
    : undefined;
}

/** Expand the pending-list helper for both mounted list kinds. Read the
 * helper's scope and literal call-site shortcuts instead of duplicating them. */
function pendingRowShortcuts(source: string): RegisteredShortcut[] {
  const helper = /id: `pending\.\$\{kind\}\.\$\{id\}`,([\s\S]*?)\brun:/.exec(source)?.[1];
  assert(helper, "pending row helper not scanned");
  assert(/\bshortcut,/.test(helper), "pending row shortcut parameter not scanned");
  assert(/const region = `prompt\.\$\{kind\}`/.test(source), "pending region not scanned");
  assert(/regions: \[region\]/.test(helper), "pending helper region not scanned");
  const contexts = stringList(helper, "contexts");
  return [
    ...source.matchAll(
      /rowCommand\(\s*"([^"]+)",\s*(?:kind === "queued" \? "[^"]+" : )?"[^"]+",\s*"([^"]+)",\s*"[^"]+"\s*,?\s*\)/g,
    ),
  ].flatMap(([, id, shortcut]) => {
    const queuedOnly = new RegExp('kind === "queued" \\? \\[rowCommand\\("' + id + '"').test(
      source,
    );
    const kinds = queuedOnly ? ["queued"] : ["queued", "draft"];
    return kinds.map((kind) => ({
      id: `pending.${kind}.${id}`,
      shortcut: shortcut!,
      regions: [`prompt.${kind}`],
      ...(contexts ? { contexts } : {}),
    }));
  });
}

/** Literal dotted-id commands and helper-built direct shortcuts in web/src. */
async function declaredDirectShortcuts(): Promise<RegisteredShortcut[]> {
  const root = new URL("../../", import.meta.url);
  const declared: RegisteredShortcut[] = [];
  for (const entry of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
    const source = await readFile(new URL(entry, root), "utf8");
    if (entry.endsWith("/usePendingListController.ts")) {
      declared.push(...pendingRowShortcuts(source));
    }
    // A declaration runs from its command id to its handler.
    for (const part of source.split(/\bid: (?="[a-z]+\.[A-Za-z.]+",)/).slice(1)) {
      const id = /^"([^"]+)"/.exec(part)?.[1];
      const end = part.search(/\brun: /);
      const block = end < 0 ? part.slice(0, 1200) : part.slice(0, end);
      const shortcut = /\bshortcut: "([^"]+)"/.exec(block)?.[1];
      if (!id || !shortcut) continue;
      const surface = /\bsurface: "(session|document)"/.exec(block)?.[1] as
        | RegisteredShortcut["surface"]
        | undefined;
      const contexts = stringList(block, "contexts");
      const regions = stringList(block, "regions");
      declared.push({
        id,
        shortcut,
        ...(contexts ? { contexts } : {}),
        ...(regions ? { regions } : {}),
        ...(surface ? { surface } : {}),
      });
    }
  }
  return declared;
}

test("declared direct shortcuts never overlap once mounted together", async () => {
  // Registration throws during render, so a clash between two commands that
  // only meet on one surface (a Top Bar letter and the Page view's P) takes
  // the whole Desktop down the first time both mount.
  const declared = await declaredDirectShortcuts();
  for (const id of [
    "topbar.providerUpdate",
    "conversation.toggleQuestionDirectory",
    "conversation.toggleFollow",
    "pending.queued.hold",
    "pending.queued.enqueue",
    "pending.queued.retry",
    "pending.draft.enqueue",
    "pending.draft.retry",
  ]) {
    assert(
      declared.some((command) => command.id === id),
      id + " not scanned",
    );
  }
  const conflicts = declared.flatMap((command) => {
    const conflict = shortcutRegistrationConflict(command, declared);
    return conflict ? [command.id + ": " + conflict] : [];
  });
  assertEquals(conflicts, []);
});

test("Page Index and pending row hold can mount together", () => {
  const directory = {
    id: "conversation.toggleQuestionDirectory",
    shortcut: "P",
    contexts: ["conversation"],
  };
  const hold = { id: "pending.queued.hold", shortcut: "P", regions: ["prompt.queued"] };
  for (const command of [hold, { ...hold, contexts: ["prompt"] }]) {
    assertEquals(shortcutRegistrationConflict(directory, [command]), null);
    assertEquals(shortcutRegistrationConflict(command, [directory]), null);
  }
});

test("implicit region ownership distinguishes panes and preserves real overlaps", () => {
  const conversation = { id: "conversation.page", shortcut: "P", contexts: ["conversation"] };
  for (const region of ["prompt.queued", "prompt.draft", "sessions.list", "topbar.controls"]) {
    assertEquals(
      shortcutRegistrationConflict(conversation, [
        { id: "other", shortcut: "P", regions: [region] },
      ]),
      null,
    );
  }
  for (const region of ["conversation.transcript", "review.files", "tasks.reader", "unknown"]) {
    assertStringIncludes(
      shortcutRegistrationConflict(conversation, [
        { id: "other", shortcut: "P", regions: [region] },
      ]) ?? "",
      "overlaps other",
    );
  }
  assertStringIncludes(
    shortcutRegistrationConflict({ id: "other", shortcut: "P", regions: ["prompt.queued"] }, [
      { id: "hold", shortcut: "P", regions: ["prompt.queued"] },
    ]) ?? "",
    "overlaps hold",
  );
});

test("global bare product letters are forbidden", () => {
  assertStringIncludes(
    shortcutRegistrationConflict({ id: "global", shortcut: "S" }, []) ?? "",
    "global bare product letter",
  );
  assertEquals(
    shortcutRegistrationConflict(
      {
        id: "scoped",
        shortcut: "S",
        regions: ["sessions"],
      },
      [],
    ),
    null,
  );
});

test("overlapping direct shortcuts cannot shadow each other", () => {
  const global = { id: "global", shortcut: "Mod+." };
  assertStringIncludes(
    shortcutRegistrationConflict({ id: "scoped", shortcut: "Mod+.", regions: ["prompt"] }, [
      global,
    ]) ?? "",
    "overlaps global",
  );
  assertEquals(
    shortcutRegistrationConflict({ id: "conversation", shortcut: "R", regions: ["conversation"] }, [
      { id: "topbar", shortcut: "R", regions: ["topbar"] },
    ]),
    null,
  );
});

test("a prefix continuation has only one command meaning", () => {
  const existing = { id: "sessions", sequence: ["Mod+K", "S"] };
  assertStringIncludes(
    shortcutRegistrationConflict({ id: "other", sequence: ["Mod+K", "s"] }, [existing]) ?? "",
    "already belongs to sessions",
  );
  assertEquals(
    shortcutRegistrationConflict({ id: "prompt", sequence: ["Mod+K", "P"] }, [existing]),
    null,
  );
});

test("scoped editors may share one leader meaning in disjoint regions", () => {
  assertEquals(
    shortcutRegistrationConflict(
      { id: "queued.slash", sequence: ["Mod+K", "/"], regions: ["prompt.queued"] },
      [{ id: "composer.slash", sequence: ["Mod+K", "/"], regions: ["prompt.composer"] }],
    ),
    null,
  );
  assertStringIncludes(
    shortcutRegistrationConflict({ id: "global.slash", sequence: ["Mod+K", "/"] }, [
      { id: "composer.slash", sequence: ["Mod+K", "/"], regions: ["prompt.composer"] },
    ]) ?? "",
    "already belongs to composer.slash",
  );
});

test("Session and Draft surfaces may reuse a leader key", () => {
  const schedule = {
    id: "composer.schedule",
    sequence: ["Mod+K", "H"],
    contexts: ["prompt"],
    regions: ["prompt.composer"],
    surface: "session" as const,
  };
  const history = {
    id: "document.history",
    sequence: ["Mod+K", "H"],
    surface: "document" as const,
  };
  assertEquals(shortcutRegistrationConflict(history, [schedule]), null);
  assertStringIncludes(
    shortcutRegistrationConflict({ ...history, surface: "session" }, [schedule]) ?? "",
    "already belongs to composer.schedule",
  );
});

test("a fallback shares its leader key with exactly one ordinary command", () => {
  const tab = { id: "tabs.open.1", sequence: ["Mod+K", "1"], fallback: true };
  const approval = { id: "approval.choice.1", sequence: ["Mod+K", "1"] };
  assertEquals(shortcutRegistrationConflict(approval, [tab]), null);
  assertEquals(shortcutRegistrationConflict(tab, [approval]), null);
  // Two ordinary commands, or two fallbacks, still collide.
  assertStringIncludes(
    shortcutRegistrationConflict({ ...approval, id: "other" }, [tab, approval]) ?? "",
    "already belongs to approval.choice.1",
  );
  assertStringIncludes(
    shortcutRegistrationConflict({ ...tab, id: "tabs.other" }, [tab]) ?? "",
    "already belongs to tabs.open.1",
  );
});

test("pending header and buffer menu shortcuts are scoped and distinct", async () => {
  const header = await readFile(new URL("../prompt/PromptPendingList.tsx", import.meta.url), "utf8");
  const controller = await readFile(new URL("../prompt/usePendingListController.ts", import.meta.url), "utf8");
  const buffer = await readFile(new URL("../DesktopPromptBufferBar.tsx", import.meta.url), "utf8");
  const commands: RegisteredShortcut[] = [];
  for (const [id, path, region] of [
    ["clear-all", "TC", "prompt.queued"],
    ["clear-all", "TC", "prompt.draft"],
    ["send-all", "TS", "prompt.draft"],
    ["queue-settings", "TD", "prompt.queued"],
    ["release-hold", "TH", "prompt.queued"],
    ["buffer-transfer", "TM", "prompt.composer"],
  ] as const) {
    const command = { id: region + id, sequence: ["Mod+K", ...path], regions: [region] };
    assertEquals(shortcutRegistrationConflict(command, commands), null);
    commands.push(command);
    const source = region === "prompt.composer" ? buffer : header;
    assertStringIncludes(source, `id: "${id}"`);
    assertStringIncludes(source, `path: "${path}"`);
    assertStringIncludes(region === "prompt.composer" ? buffer : controller, `"${path}"`);
  }
  assertStringIncludes(buffer, 'dropdown: anchor !== null ? "open" : true');
});
