import { readComposerTextareaSource , readComposerEditorSource } from "../appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";

const textareaSource = await readComposerTextareaSource();
const editorSource = await readComposerEditorSource();
const platformSource = await readFile(
  new URL("./PlatformComposerEditor.tsx", import.meta.url), "utf8",
);

test("native textarea keeps React rerenders from replacing iOS selection", () => {
  assertEquals(textareaSource.includes('<TextField'), false);
  assertEquals(textareaSource.includes('component="textarea"'), true);
  assertEquals(textareaSource.includes('rows={1}'), true);
  assertEquals(textareaSource.includes("defaultValue={value}"), true);
  assertEquals(textareaSource.includes("        value={value}\n"), false);
  assertEquals(
    textareaSource.includes("lastNativeValueRef.current === ta.value"),
    true,
  );
  assertEquals(
    textareaSource.includes("mapNativeSelectionThroughValueChange"),
    true,
  );
  assertEquals(textareaSource.includes("if (nativeImeOwns())"), true);
  assertEquals(textareaSource.includes("imeOwnsEditable"), true);
  assertEquals(textareaSource.includes("onCompositionUpdate"), true);
  assertEquals(
    textareaSource.includes("compositionEndedAtRef.current = Date.now()"),
    true,
  );
  assertEquals(
    textareaSource.includes(
      "if ((e.nativeEvent as InputEvent).isComposing === true)",
    ),
    true,
  );
  assertEquals(
    textareaSource.includes(
      "composingRef.current =\n            (e.nativeEvent as InputEvent).isComposing === true",
    ),
    false,
  );
});

test("touch host swap waits out the iOS compositionend hold", () => {
  assertEquals(platformSource.includes("IME_COMPOSITION_END_HOLD_MS"), true);
  assertEquals(platformSource.includes("imeOwnsEditable"), true);
  assertEquals(
    platformSource.includes("compositionEndedAtRef.current = Date.now()"),
    true,
  );
});

test("CM6 backspace is keymap-only and never steals IME composition deletes", () => {
  // CM6 replays a parked iOS soft-keyboard key into the keymap itself. A
  // beforeinput delete channel made that replay a second Backspace (#12).
  assertEquals(editorSource.includes('"deleteContentBackward"'), false);
  assertEquals(editorSource.includes("beforeinput:"), false);
  assertEquals(
    editorSource.includes("view.composing ? false : backspaceChain(view)"),
    true,
  );
});

test("ordinary native input bypasses MUI trailing-newline selection rewrites", () => {
  const inputStart = textareaSource.indexOf('defaultValue={value}');
  const inputEnd = textareaSource.indexOf('onSelect=', inputStart);
  const ordinaryInput = textareaSource.slice(inputStart, inputEnd);
  assertEquals(inputStart >= 0, true);
  assertEquals(inputEnd > inputStart, true);
  assertEquals(ordinaryInput.includes("setSelectionRange"), false);
  assertEquals(ordinaryInput.includes("TextareaAutosize"), false);
});

test("native textarea and CM6 expose the same logical selection handoff", () => {
  assertEquals(textareaSource.includes("getValue: (): string =>"), true);
  assertEquals(textareaSource.includes("getSelection: ()"), true);
  assertEquals(
    textareaSource.includes('selectionDirection === "backward"'),
    true,
  );
  assertEquals(textareaSource.includes("focusSelection: (selection"), true);
  assertEquals(editorSource.includes("getValue: (): string =>"), true);
  assertEquals(editorSource.includes("getSelection: ()"), true);
  assertEquals(editorSource.includes("focusSelection: (selection"), true);
  assertEquals(editorSource.includes("scrollIntoView: true"), true);
  assertEquals(textareaSource.includes("insertText: ("), true);
  assertEquals(editorSource.includes("insertText: ("), true);
  assertEquals(textareaSource.includes("replaceNativeSelection"), true);
  assertEquals(textareaSource.includes("lastSelectionRef"), true);
  assertEquals(textareaSource.includes("rememberedSelection(ta)"), true);
});
