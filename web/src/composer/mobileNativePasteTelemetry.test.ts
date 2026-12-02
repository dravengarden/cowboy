import { readComposerTextareaSource , readComposerEditorSource } from "../appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { mobileNativePasteInventory } from "./mobileNativePasteTelemetry";

const editorSource = await readComposerEditorSource();
const textareaSource = await readComposerTextareaSource();
const telemetrySource = await readFile(
  new URL("./mobileNativePasteTelemetry.ts", import.meta.url), "utf8",
);

test("native paste inventory counts files and item-only entries", () => {
  const file = { name: "shot.png" } as File;
  const items = [
    { kind: "string" },
    { kind: "file", getAsFile: () => file },
  ] as unknown as DataTransferItemList;
  assertEquals(
    mobileNativePasteInventory({
      files: [file] as unknown as FileList,
      items,
    }),
    { listedFiles: 1, itemCount: 2, itemFiles: 1, fileCount: 1 },
  );
  assertEquals(
    mobileNativePasteInventory(null),
    { listedFiles: 0, itemCount: 0, itemFiles: 0, fileCount: 0 },
  );
});

test("native paste telemetry is content-free and wired into both editors", () => {
  assertEquals(telemetrySource.includes("mobile_native_paste_event"), true);
  assertEquals(telemetrySource.includes("listed_files:"), true);
  assertEquals(telemetrySource.includes("file.name"), false);
  assertEquals(editorSource.includes("reportMobileNativePasteEvent"), true);
  assertEquals(textareaSource.includes("reportMobileNativePasteEvent"), true);
  assertEquals(editorSource.includes('surface: "cm6"'), true);
  assertEquals(textareaSource.includes('surface: "textarea"'), true);
});
