import {
  type BackgroundWorkItem,
  backgroundCounts,
  oneLine,
  workDockTime,
  workFinishedAge,
} from "./backgroundWorkModel";
import { unwrapShellLauncher } from "./tools/shellPreview";

/** Display only; never change the command that is copied or executed. Keep
 * quoted words together so a literal "|" or "&&" cannot become a separator. */
export function commandDockLabel(raw: string): string {
  const source = unwrapShellLauncher(raw).trim();
  const tokens =
    source
      .slice(0, 4096)
      .match(
        /\d+>&\d+|(?:[^\s;&|<>()"'\\]+|\\.|"(?:\\.|[^"\\])*"|'[^']*')+|&&|\|\||[;&|<>()\n]/gu,
      ) ?? [];
  const end = (token: string) => /^(?:&&|\|\||[;&|<>()\n]|\d+>&\d+)$/u.test(token);
  while (tokens.length) {
    const separator = tokens.findIndex(end);
    if (separator < 0 || !["&&", ";", "\n"].includes(tokens[separator]!)) break;
    const setup = tokens[0]!;
    if (
      setup !== "cd" &&
      setup !== "export" &&
      !(setup === "set" && /^-[a-z]*[eu]/u.test(tokens[1] ?? ""))
    )
      break;
    tokens.splice(0, separator + 1);
  }
  // Environment assignments and Git's cwd are setup rather than identity.
  if (tokens[0] === "env" || tokens[0] === "/usr/bin/env") {
    tokens.shift();
    while (true) {
      const arg = tokens.at(0);
      if (!arg?.startsWith("-") || arg === "--") break;
      const takesValue = ["-u", "--unset", "-C", "--chdir"].includes(arg);
      tokens.splice(0, takesValue ? 2 : 1);
    }
  }
  while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(tokens[0] ?? "")) tokens.shift();
  if (tokens[0] === "--") tokens.shift();
  const separator = tokens.findIndex(end);
  const args = separator === -1 ? tokens : tokens.slice(0, separator);
  if (args[0]?.startsWith("/")) args[0] = args[0].split("/").at(-1)!;
  if (args[0] === "git" && args[1] === "-C" && args.length > 3) args.splice(1, 2);
  const tail = separator < 0 ? "" : tokens.slice(separator).join(" ");
  const noiseTail = /^(?:\d+>&\d+\s*)?(?:\|\s*head(?:\s+-n)?\s+\d+)?$/u.test(tail);
  const head = args.slice(0, 5).join(" ");
  if (!head) return oneLine(raw).slice(0, 64);
  const shortened = head.length > 64 || args.length > 5 || !noiseTail || source.length > 4096;
  return head.slice(0, 64).trimEnd() + (shortened ? " …" : "");
}

export function fullCommandLabel(item: BackgroundWorkItem): string {
  return item.command ?? item.title;
}

function compactCount(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

export function commandGroupSummary(commands: readonly BackgroundWorkItem[], now: number) {
  const counts = backgroundCounts(commands);
  const running = commands.filter((item) => item.status === "running");
  const lead = running.reduce<BackgroundWorkItem | undefined>(
    (oldest, item) =>
      !oldest || (item.startedAtMs ?? Infinity) < (oldest.startedAtMs ?? Infinity) ? item : oldest,
    undefined,
  );
  // Items are already ordered unseen first, then newest within that class.
  const failure = commands.find((item) => item.status === "failed");
  const runningCount = lead ? compactCount(counts.running, "command") : "";
  const leadLabel = lead ? commandDockLabel(fullCommandLabel(lead)) : "";
  const leadTime = lead ? workDockTime(lead, now) : "";
  const runningText = lead
    ? runningCount + " · " + [leadLabel, leadTime].filter(Boolean).join(" ")
    : "";
  const failureText = failure
    ? [
        counts.failed === 1 ? "1 command" : compactCount(counts.failed, "failed command"),
        failure.exit ?? (counts.failed === 1 ? "failed" : ""),
        failure.finishedAtMs === undefined ? "" : "· " + workFinishedAge(failure.finishedAtMs, now),
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const otherText = [
    counts.attention ? `${counts.attention} needs you` : "",
    counts.queued ? `${counts.queued} queued` : "",
    counts.interrupted ? `${counts.interrupted} interrupted` : "",
    counts.done ? `${counts.done} done` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const mobileTitle =
    [
      counts.running ? "▸ " + compactCount(counts.running, "command") : "",
      counts.failed ? "✕ " + compactCount(counts.failed, "failed command") : "",
    ]
      .filter(Boolean)
      .join(" · ") || compactCount(commands.length, "command");
  return {
    lead,
    runningCount,
    leadLabel,
    leadTime,
    runningText,
    failureText,
    otherText,
    mobileTitle,
    counts,
  };
}
