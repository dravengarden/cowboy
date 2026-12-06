export type ApprovalRisk = "read" | "write" | "production";

const PRODUCTION =
  /\b(?:prod|production|deploy|migrat\w*|sys-activate)\b|--remote\b|\bterraform\s+apply\b|\bkubectl\s+(?:apply|delete)\b/i;
const READ =
  /^(?:cat|ls|rg|grep|head|tail|wc|find|journalctl|git\s+(?:status|diff|log|show))(?:\s|$)/;
const MUTATING_FLAGS =
  /(?:^|\s)(?:-delete|-exec(?:dir)?|-ok(?:dir)?|-fprint\w*|-fls|-i|--in-place|-o|--output|--pre(?:-glob)?|--ext-diff|--textconv|--vacuum\S*|--rotate|--flush|--sync|--update-catalog|--setup-keys|--relinquish-var|--smart-relinquish-var)(?:\s|=|$)/;

/** Presentation only, not a permission policy. A short allowlist is safe to
 * compact: ambiguous shell syntax, wrappers and unknown tools stay expanded.
 * Never classify a command from an allow-looking substring or truncated prefix. */
export function classifyApprovalRisk(subject: string): ApprovalRisk {
  if (PRODUCTION.test(subject)) return "production";
  const command = subject.trim();
  if (!command || /[<>`$\\\r]/.test(command)) return "write";
  if (/^delegate\s.+--tools read-only(?:\s|$)/.test(command) && !/[;&|\n]/.test(command))
    return "read";
  const segments = command.split(/&&|\|\||[;&|\n]/);
  return segments.every((part) => READ.test(part.trim()) && !MUTATING_FLAGS.test(part))
    ? "read"
    : "write";
}

function explicitRisk(value: unknown): ApprovalRisk | undefined {
  switch (typeof value === "string" ? value.toLowerCase().replace(/[_ ]/g, "-") : "") {
    case "read":
    case "read-only":
      return "read";
    case "write":
    case "writes":
      return "write";
    case "production":
    case "prod":
      return "production";
    default:
      return undefined;
  }
}

export function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Prefer the request's own risk tag. When unavailable use the full subject;
 * production evidence never gets hidden in a read-only row. */
export function permissionRisk(subject: string, toolCall: unknown): ApprovalRisk {
  const tool = objectOf(toolCall);
  const declared = tool?.risk ?? objectOf(tool?._cowboy)?.risk ?? objectOf(tool?._meta)?.risk;
  const inferred = classifyApprovalRisk(subject);
  if (inferred === "production") return inferred;
  if (declared !== undefined) return explicitRisk(declared) ?? "write";
  return inferred;
}

/** ACP titles may be prose or shortened descriptions. The actual command, if
 * supplied by the Provider, is the evidence shown and classified in the dock. */
export function permissionSubject(title: string, toolCall: unknown): string {
  const raw = objectOf(objectOf(toolCall)?.rawInput);
  const command = raw?.command ?? raw?.cmd;
  if (typeof command === "string" && command.trim()) return command;
  // Argv has no shell quoting. Do not reinterpret it as a shell command.
  if (Array.isArray(command) && command.length && command.every((part) => typeof part === "string"))
    return JSON.stringify(command);
  return title;
}
