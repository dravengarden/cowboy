import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { resolveProductSignalDataset } from "./uiSignalLifecycle";

test("diagnostic spool borrows adopted dataset without initiating product HTTP discovery", async () => {
  const lifetime = new AbortController().signal;
  let discoveries = 0;
  let adopted: { user_id: string; dataset_id: string } | undefined;
  const ports = {
    principal: () => "owner",
    lifetime,
    database: async () => ({
      signal: lifetime,
      ready: async () => {
        discoveries++;
        return { user_id: "owner", dataset_id: "dataset-fixture" };
      },
      adoptedDataset: () => adopted,
    }),
  };
  assertEquals(await resolveProductSignalDataset(ports), null);
  assertEquals(discoveries, 0);
  adopted = { user_id: "owner", dataset_id: "dataset-fixture" };
  assertEquals((await resolveProductSignalDataset(ports))?.id, "dataset-fixture");
  assertEquals(discoveries, 0);
});
