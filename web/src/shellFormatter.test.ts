import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  addRegexSoftBreaks,
  addShellPathBreaks,
  stripStructuralMarkerReference,
} from "./shellFormatter.ts";

test("shell path wrapping prefers separators without changing visible text", () => {
  const source = "BRIDGE=/home/draven/chrome-debug-bridge/helpers/bridge.sh";
  const display = addShellPathBreaks(source);

  assertEquals(display.replaceAll("\u200b", ""), source);
  assertEquals(display, "BRIDGE=/\u200bhome/\u200bdraven/\u200bchrome-debug-bridge/\u200bhelpers/\u200bbridge.sh");
});

test("nested structural markers stay outside highlighted command text", () => {
  assertEquals(stripStructuralMarkerReference("bash \\\n  -lc '🍊'", "🍊"), "bash");
  assertEquals(stripStructuralMarkerReference("ssh macbook-air '🌸'", "🌸"), "ssh macbook-air");
  assertEquals(stripStructuralMarkerReference("echo '🍊' later", "🍊"), "echo '🍊' later");
});

test("regex soft wrapping preserves escaped pipes and character classes", () => {
  const source = String.raw`alpha|beta\|literal|[a|b]`;
  const display = addRegexSoftBreaks(source);
  if (display !== `alpha|\u200bbeta\\|literal|\u200b[a|b]`) {
    throw new Error(`unexpected regex display: ${JSON.stringify(display)}`);
  }
  if (display.replaceAll("\u200b", "") !== source) {
    throw new Error("display-only regex breaks changed source bytes");
  }
});

test("complex embedded JSON is formatted while invalid JSON falls back intact", async () => {
  const { formatEmbeddedFrame } = await import("./shellFormatter.ts");
  assertEquals(
    (await formatEmbeddedFrame({ launcher: "json", language: "json", text: '{"name":"cowboy","items":[1,2]}' }, 46)).text,
    '{\n  "name": "cowboy",\n  "items": [\n    1,\n    2\n  ]\n}',
  );
  assertEquals(
    (await formatEmbeddedFrame({ launcher: "json", language: "json", text: "{broken" }, 46)).text,
    "{broken",
  );
});

test("shell display memo releases cold commands while preserving the hot promise", async () => {
  const { formatShellForDisplay } = await import("./shellFormatter.ts");
  const cold = formatShellForDisplay("echo display-memo-cold");
  const hot = formatShellForDisplay("echo display-memo-hot");
  for (let index = 0; index < 160; index++) {
    formatShellForDisplay(`echo display-memo-${index}`);
    // Touching the hot command must not re-run the formatter.
    if (formatShellForDisplay("echo display-memo-hot") !== hot) throw new Error("hot display was evicted");
  }
  if (formatShellForDisplay("echo display-memo-cold") === cold) {
    throw new Error("cold formatted command retained indefinitely");
  }
  await cold;
});

test("shell display memo releases raw text by byte weight before its entry cap", async () => {
  const { formatShellForDisplay } = await import("./shellFormatter.ts");
  const raw = "echo display-cold-" + "a".repeat(63 * 1024);
  const cold = formatShellForDisplay(raw);
  for (let index = 0; index < 40; index++) {
    await formatShellForDisplay(`echo display-${index}-` + "b".repeat(63 * 1024));
  }
  if (formatShellForDisplay(raw) === cold) throw new Error("formatted source-text byte budget was not enforced");
});
