import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-mtg03g",
  title: "Isolate measured SQLite persistence work and attribute remaining stalls",
  kind: "bug",
  areas: ["state", "execution", "accounts", "platform"],
  targets: ["specs/domains/durable-store.md"],
  created: "2026-12-11T10:40:12.673Z",
});
