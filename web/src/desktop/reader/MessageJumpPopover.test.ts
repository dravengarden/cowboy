import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import { derive } from "../../derive";
import type { Envelope } from "../../protocol";
import { DesktopAsleepIndicator, SessionStatusBarView } from "../../SessionStatusBarView";
import {
  filterMessageJumpEntries,
  messageJumpEntries,
  MessageJumpPopover,
} from "./MessageJumpPopover";

const messages = derive([
  {
    session_id: "s",
    seq: 1,
    kind: "update",
    update: {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "First question\nabout the dock" },
    },
  },
  {
    session_id: "s",
    seq: 2,
    kind: "update",
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Second message: History" },
    },
  },
  { session_id: "s", seq: 3, kind: "turn_end", stop_reason: "end_turn" },
  {
    session_id: "s",
    seq: 4,
    kind: "update",
    update: {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "Third message: Explore" },
    },
  },
] satisfies Envelope[]).filter((item) => item.kind === "message");

test("message jump searches real chronological messages, not tools or renumbered search results", () => {
  const entries = messageJumpEntries(messages);
  assert.deepEqual(
    entries.map(({ key, index, role }) => ({ key, index, role })),
    [
      { key: "1", index: 1, role: "user" },
      { key: "2", index: 2, role: "assistant" },
      { key: "4", index: 3, role: "user" },
    ],
  );
  assert.equal(entries[0]!.preview, "First question about the dock");
  assert.deepEqual(filterMessageJumpEntries(entries, " 3 "), [entries[2]]);
  assert.deepEqual(filterMessageJumpEntries(entries, "#3"), [entries[2]]);
  assert.deepEqual(filterMessageJumpEntries(entries, "hIsToRy"), [entries[1]]);
  assert.deepEqual(
    filterMessageJumpEntries(entries, "message").map((entry) => entry.index),
    [2, 3],
  );
  assert.deepEqual(filterMessageJumpEntries(entries, "0"), []);
  assert.deepEqual(filterMessageJumpEntries(entries, "40"), []);
  assert.deepEqual(filterMessageJumpEntries(entries, "Missing"), []);
  assert.equal(filterMessageJumpEntries(entries, ""), entries);
});

test("message jump has an exclusive, keyboard-addressable floating list with one selected entry", () => {
  const html = renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(MessageJumpPopover, {
        id: "jump",
        currentKey: "2",
        messages,
        triggerRef: createRef<HTMLButtonElement>(),
        onDismiss: () => {},
        onSelect: () => {},
      }),
    ),
  );
  assert.match(html, /data-ui-exclusive-layer=""/);
  assert.match(html, /role="combobox"/);
  assert.match(html, /aria-activedescendant="jump-message-2"/);
  assert.match(html, /id="jump-message-2" role="option" aria-selected="true"/);
  assert.equal((html.match(/role="option"/g) ?? []).length, 3);
  assert.match(html, /PersonOutlineIcon/);
  assert.match(html, /SmartToyOutlinedIcon/);
  assert.match(html, /position:absolute/);
  assert.match(html, /var\(--cowboy-pane-dock-overlay-bottom\)/);
});

test("only Desktop replaces the full-width asleep footer; failure footers remain", () => {
  const render = (status: "exited" | "crashed" | "interrupted", desktop = false) =>
    renderToStaticMarkup(
      createElement(
        BrowserProductTheme,
        null,
        createElement(SessionStatusBarView, { status, crashDetail: null, crashKey: null, desktop }),
      ),
    );
  assert.doesNotMatch(render("exited", true), /role="status"|Settings stay available/);
  assert.match(render("exited"), /Asleep · Settings stay available. Sending wakes the agent./);
  assert.match(render("crashed", true), /data-desktop-session-status-bar="crashed"/);
  assert.match(render("interrupted", true), /data-desktop-session-status-bar="interrupted"/);
  const indicator = renderToStaticMarkup(
    createElement(BrowserProductTheme, null, createElement(DesktopAsleepIndicator)),
  );
  assert.match(indicator, /data-desktop-asleep-indicator=""/);
  assert.match(indicator, /BedtimeIcon/);
  assert.match(indicator, />Asleep<\//);
  assert.match(indicator, /position:absolute/);
});

test("the floating control is placed inside the bounded Desktop viewport, before the footer sibling", async () => {
  const source = await Bun.file(new URL("../../Transcript.tsx", import.meta.url)).text();
  const frame = source.slice(
    source.indexOf("function TranscriptFrame"),
    source.indexOf("export function Transcript("),
  );
  assert.match(frame, /data-desktop-transcript-viewport=""/);
  assert.match(frame, /position: "relative",[\s\S]*flex: 1,[\s\S]*minHeight: 0/);
  assert.match(
    frame,
    /\{children\}\s*\{viewportOverlay\}\s*<\/Box>\s*\) : children\}\s*\{footer\}/,
  );
});

test("message jump trigger displays its M keycap", async () => {
  const { MessageJumpTrigger } = await import("./MessageJumpPopover");
  const html = renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(MessageJumpTrigger, {
        id: "jump",
        triggerRef: createRef<HTMLButtonElement>(),
        open: false,
        index: 2,
        total: 3,
        inScope: true,
        onClick: () => {},
      }),
    ),
  );
  assert.match(html, /<kbd[^>]*>M<\/kbd>/);
});
