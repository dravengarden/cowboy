import assert from "node:assert/strict";
import test from "node:test";
import { EXECUTOR_FLAG, executorNativeArguments, executorProfile } from "./launch.mjs";

test("only the signed executor flag makes a registry Claude launch delegate", () => {
  assert.deepEqual(executorProfile([]), { executor: false, args: [] });
  assert.deepEqual(executorProfile([EXECUTOR_FLAG, "--version"]), {
    executor: true,
    args: ["--version"],
  });
  assert.throws(() => executorProfile([EXECUTOR_FLAG, EXECUTOR_FLAG]));
  assert.throws(() => executorProfile(["--cowboy-delegation-profile=other"]));
});

test("executor native turns retain other disallowed tools and remove native questions", () => {
  assert.deepEqual(executorNativeArguments(["--version"]), ["--version"]);
  assert.deepEqual(executorNativeArguments(["--print", "--disallowedTools=Write"]), [
    "--print",
    "--disallowedTools",
    "AskUserQuestion,Write",
  ]);
});
