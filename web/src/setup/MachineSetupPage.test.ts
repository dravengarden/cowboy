import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";

test("setup page never asks for a machine id", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("../api/machineApi.ts", import.meta.url), "utf8"));
  assertEquals(source.includes("Machine id"), false);
  assertEquals(source.includes("machine_id: id"), false);
  assertEquals(source.includes("slugMachineId"), false);
  assert(source.includes("cowboy register ${issued.origin}"));
  assert(source.includes("`${command} --background`"));
  assert(source.includes("Cowboy assigns the machine id"));
  assert(source.includes("JSON.stringify(name ? { display_name: name } : {})"));
});

test("setup page explains foreground and background registration", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("../api/machineApi.ts", import.meta.url), "utf8"));
  assert(source.includes("Runs in this terminal. Keep it open"));
  assert(source.includes("per-user background service"));
  assert(source.includes("MACHINE_SETUP_DOCS_URL"));
  assert(source.includes("MACHINE_SETUP_SKILL_URL"));
  assert(source.includes('label="Setup guide"'));
  assert(source.includes('label="Setup skill"'));
  assert(source.includes("{label} · Coming soon"));
});

test("setup page centers against the dynamic viewport", async () => {
  const page =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8"));
  const gate = await readFile(new URL("MachineSetupGate.tsx", import.meta.url), "utf8");
  assert(page.includes('minHeight: "100dvh"'));
  assert(page.includes('justifyContent: "center"'));
  assert(gate.includes('minHeight: "100dvh"'));
});

test("setup settings include theme, typeface, size, passkeys, and sign out", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8"));
  assert(source.includes("FONT_PRESETS"));
  assert(source.includes("FONT_SCALE_PRESETS"));
  assert(source.includes("setFontVariant"));
  assert(source.includes("setFontScale"));
  assert(source.includes("<ProductAccountSecurity />"));
  assertEquals(source.includes('pluginId="passkey"'), false);
  assert(source.includes("ProductAccountMenu"));
  assert(source.includes("Typeface"));
  assertEquals(source.includes("<Drawer"), false);
});

test("product sign out keeps destructive action styling", async () => {
  const source = await readFile(new URL("../auth/ProductAccountMenu.tsx", import.meta.url), "utf8");
  assert(source.includes('color="error"'));
  assert(source.includes('variant="outlined"'));
  assert(source.includes("Sign out on this device"));
  assertEquals(source.includes('color="inherit"'), false);
});

test("enrollment expiry is live and offers a fresh code", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8"));
  assert(source.includes("expires_at_ms"));
  assert(source.includes("remainingSeconds"));
  assert(source.includes("This one-time token has expired."));
  assert(source.includes("Create a new code"));
  assert(source.includes("setNowMs(Date.now())"));
  assertEquals(source.includes("fetchSetupMachines"), false);
});

test("issued enrollment can be discarded before returning to details", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("../api/machineApi.ts", import.meta.url), "utf8"));
  assert(source.includes('method: "DELETE"'));
  assert(source.includes("body: JSON.stringify({ token })"));
  assert(source.includes("setIssued(null)"));
  assert(source.includes("Discard this code and edit the computer name."));
});

test("enrollment token is masked by default with an explicit reveal control", async () => {
  const source =
    (await readFile(new URL("MachineSetupPage.tsx", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("useMachineSetupController.ts", import.meta.url), "utf8")) +
    "\n" +
    (await readFile(new URL("MachineSetupPrimitives.tsx", import.meta.url), "utf8"));
  assert(source.includes("maskSecret(value)"));
  assert(source.includes('"*".repeat(value.length - visible)'));
  assert(
    /aria-label=\{revealed\s*\?\s*"Hide enrollment token"\s*:\s*"Show enrollment token"\}/u.test(
      source,
    ),
  );
  assert(source.includes("<VisibilityOutlined"));
  assert(source.includes("<VisibilityOffOutlined"));
  assert(source.includes("navigator.clipboard.writeText(value)"));
  assert(/secret\s+\/>/.test(source));
});
