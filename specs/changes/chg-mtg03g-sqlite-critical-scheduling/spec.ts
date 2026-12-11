import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-mtg03g",
  title: "Keep SQLite write-lock lifetimes off the Controller request scheduler",
  kind: "bug",
  areas: ["state", "execution", "accounts", "platform"],
  targets: ["specs/domains/durable-store.md"],
  created: "2026-12-11T10:40:12.673Z",
});
