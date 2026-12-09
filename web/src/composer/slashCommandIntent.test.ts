import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { LITERAL_SLASH_GUARD, prepareUserPrompt } from "./slashCommandIntent.ts";

test("explicitly selected slash commands remain executable", () => {
  assertEquals(prepareUserPrompt("/compact now", "compact"), "/compact now");
  assertEquals(prepareUserPrompt("/review", "review"), "/review");
});

test("typed leading slashes remain literal", () => {
  assertEquals(prepareUserPrompt("/", null), `${LITERAL_SLASH_GUARD}/`);
  assertEquals(prepareUserPrompt("/dir", null), `${LITERAL_SLASH_GUARD}/dir`);
  assertEquals(
    prepareUserPrompt("/home/draven/project", null),
    `${LITERAL_SLASH_GUARD}/home/draven/project`,
  );
  assertEquals(prepareUserPrompt("  /tmp/result", null), `  ${LITERAL_SLASH_GUARD}/tmp/result`);
});

test("stale completion intent cannot authorize different text", () => {
  assertEquals(prepareUserPrompt("/home", "compact"), `${LITERAL_SLASH_GUARD}/home`);
});

test("non-leading slashes and an existing guard are unchanged", () => {
  assertEquals(prepareUserPrompt("open /tmp/result", null), "open /tmp/result");
  const guarded = `${LITERAL_SLASH_GUARD}/dir`;
  assertEquals(prepareUserPrompt(guarded, null), guarded);
});

test("registered Matrix commands bypass the literal guard without selection", () => {
  for (const prefix of ["matrix", "cowboy"]) {
    for (const id of ["review", "prepare-delegation", "dispatch-plan", "perf", "upgrade"]) {
      const text = `/${prefix}:${id} now`;
      assertEquals(prepareUserPrompt(text, null), text);
    }
    const unknown = `${prefix}:unknown`;
    assertEquals(prepareUserPrompt(`/${unknown}`, null), `${LITERAL_SLASH_GUARD}/${unknown}`);
    assertEquals(prepareUserPrompt(`/${unknown}`, unknown), `${LITERAL_SLASH_GUARD}/${unknown}`);
  }
});
