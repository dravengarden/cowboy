import { expect, test } from "bun:test";
import { approvalChoicePaths } from "./attention/approvalKeys";
import { approvalRegistrationGuard } from "./attention/useApprovalCommands";
import { shortcutRegistrationConflict } from "./commands/shortcutRegistrationPolicy";
import {
  DESKTOP_WORKSPACE_COMMANDS,
  desktopLeaderSequence,
  desktopTabLeaderKey,
} from "./commands/workspaceShortcuts";

test("actual ACP kinds, not wording or order, choose semantic Answer letters", () => {
  expect(
    approvalChoicePaths([
      { kind: "reject_always", label: "Do not ask again" },
      { kind: "allow_always", label: "Yes for this workspace" },
      { kind: "reject_once", label: "Not this operation" },
      { kind: "allow_once", label: "Proceed" },
      { kind: "change_course", label: "Try something else" },
    ]),
  ).toEqual(["AX", "AA", "AN", "AY", "AC"]);
});

test("unknown kinds are label mnemonics, never decision or navigation keys", () => {
  const paths = approvalChoicePaths([
    { kind: "future", label: "Go" },
    { kind: "future", label: "Never" },
    { kind: "future", label: "Expand" },
    { kind: "allow_once", label: "Proceed" },
    ...Array.from({ length: 26 }, () => ({ kind: "future", label: "Next" })),
  ]);
  expect(paths[3]).toBe("AY");
  expect(paths[0]).toBe("AO");
  const custom = paths.filter((path, i) => path !== null && i !== 3);
  expect(new Set(custom).size).toBe(custom.length);
  for (const path of custom) expect(path).not.toMatch(/^A[0-9YANCXEFGHIJKLMZ]$/);
  expect(paths.at(-1)).toBeNull();
});

test("legacy folded overlay uses the semantic letters too", () => {
  expect(
    approvalChoicePaths([{ label: "Yes" }, { label: "Allow these calls" }, { label: "Decline" }]),
  ).toEqual(["AY", "AO", "AN"]);
  expect(approvalChoicePaths([{ label: "Allow for this session" }, { label: "Never" }])).toEqual([
    "AA",
    "AX",
  ]);
});

test("tab digits remain independent of every registered answer path", () => {
  const paths = approvalChoicePaths([
    { kind: "allow_once", label: "Allow" },
    { kind: "allow_always", label: "Always" },
    { kind: "reject_once", label: "Decline" },
    { kind: "reject_always", label: "Never" },
    { kind: "change_course", label: "Change course" },
  ]);
  const tabs = Array.from({ length: 10 }, (_, i) => ({
    id: `tabs.open.${i}`,
    sequence: desktopLeaderSequence(desktopTabLeaderKey(i)!),
  }));
  for (const [index, path] of paths.entries()) {
    const command = { id: `approval.choice.${index}`, sequence: desktopLeaderSequence(path!) };
    expect(DESKTOP_WORKSPACE_COMMANDS[command.sequence[1]!.toLowerCase()]).toBe("group:a");
    expect(shortcutRegistrationConflict(command, tabs)).toBeNull();
    for (const previous of paths.slice(0, index)) expect(previous).not.toBe(path);
  }
});

test("a request replacement cannot inherit a leader already aimed elsewhere", () => {
  const atRest = approvalRegistrationGuard(null, "request:1", false);
  const armed = approvalRegistrationGuard(atRest, "request:1", true);
  expect(armed.seen).toBe(true);
  const replacement = approvalRegistrationGuard(armed, "request:2", true);
  expect(replacement.seen).toBe(false);
  expect(approvalRegistrationGuard(replacement, "request:2", true).seen).toBe(false);
  expect(approvalRegistrationGuard(replacement, "request:2", false).seen).toBe(true);
});
