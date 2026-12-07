import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert } from "../../tools/test-assert.ts";
import { readAppSource , readStoreSource } from "./appSource.test.ts";

const appSource = await readAppSource();
const storeSource = await readStoreSource();

test("Machines can be deleted only through the current Service API", () => {
  assert(appSource.includes("function MachinesContent"));
  assert(appSource.includes("/revoke`"));
  assert(appSource.includes("Delete from this Matrix Service"));
  assert(appSource.includes("Other Matrix Services"));
  assert(appSource.includes("snapshot.machines"));
  assert(!/setMachines\(\(current\) =>\s*current\.filter/u.test(appSource));
});

test("deleting the last Machine waits for the authoritative pushed snapshot", async () => {
  const gateSource = (await readFile(new URL("./setup/MachineSetupGate.tsx", import.meta.url), "utf8")) + "\n" + (await readFile(new URL("./app/useAppChromeStore.ts", import.meta.url), "utf8"));
  assert(appSource.includes("deletingLastMachine"));
  assert(appSource.includes("This is the last registered computer."));
  assert(!appSource.includes("MACHINE_SETUP_REFRESH_EVENT"));
  assert(gateSource.includes("snapshot.machinesLoaded"));
  assert(!gateSource.includes("setInterval"));
  assert(storeSource.includes('case "machines"'));
  assert(gateSource.includes("startViewTransition"));
  assert(gateSource.includes("machine-setup-enter"));
});
