import { test } from "bun:test";
import assert from "node:assert/strict";
import { growth, inventorySource, writerNames } from "./check-session-mutation-inventory.ts";

test("records legacy mutation calls, scope locks, settings and raw backend SQL but not test writes", () => {
  const source = `
    fn update_pending() {
      let mut sessions = self.inner.sessions.lock();
      db.update_pending();
      hub.set_setting(SESSION_CONTEXT_PREFIX, value);
      let stmt = "UPDATE sessions SET queue = $1";
      let alternate = "INSERT INTO session_widget_interactions ...";
      tx.send(StoreWrite::UpdatePending { session_id });
    }
    #[cfg(test)]
    mod tests {
      fn test_only() { db.update_pending(); "DELETE FROM sessions"; }
    }
  `;
  const names = writerNames("fn update_pending() {} fn set_setting() {} fn list() {}");
  const counts = inventorySource(source, names);
  assert.deepEqual(counts, {
    "call:set_setting": 1,
    "call:update_pending": 1,
    "ordering:sessions": 1,
    "setting:SESSION_CONTEXT_PREFIX": 1,
    "sql:insert_into:session_widget_interactions": 1,
    "sql:update:sessions": 1,
    "store_write:UpdatePending": 1,
  });
});

test("existing legacy edges may disappear but new or growing edges fail", () => {
  const baseline = { "src/core.rs": { "call:update_pending": 1 } };
  assert.deepEqual(growth({}, baseline), []);
  assert.equal(growth({ "src/core.rs": { "call:update_pending": 2 } }, baseline).length, 1);
  assert.equal(growth({ "src/new.rs": { "call:update_pending": 1 } }, baseline).length, 1);
});
