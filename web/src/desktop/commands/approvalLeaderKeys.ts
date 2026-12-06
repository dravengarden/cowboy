import type { DesktopCommand } from "./desktopCommandHelpers";
import {
  DESKTOP_APPROVAL_KEYS,
  desktopLeaderGroupKey,
  desktopLeaderSequence,
  DESKTOP_WORKSPACE_PREFIX,
} from "./workspaceShortcuts";

type ApprovalKind = keyof typeof DESKTOP_APPROVAL_KEYS;
const SEMANTIC_LETTERS = new Set<string>(Object.values(DESKTOP_APPROVAL_KEYS));

export interface ApprovalKeyOption {
  readonly kind?: string;
  readonly label: string;
}

/** L64: known kinds always keep their semantic letter. Custom options get
 * a label mnemonic, without taking another semantic answer's letter. */
export function approvalLeaderPath(
  option: ApprovalKeyOption,
  used: ReadonlySet<string> = new Set(),
): string | null {
  const kind = option.kind;
  const semantic =
    kind && Object.hasOwn(DESKTOP_APPROVAL_KEYS, kind)
      ? DESKTOP_APPROVAL_KEYS[kind as ApprovalKind]
      : undefined;
  if (semantic && !used.has(semantic)) return `A${semantic}`;
  const mnemonic = [...option.label.toUpperCase(), ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find(
    (letter) => /^[A-Z]$/.test(letter) && !SEMANTIC_LETTERS.has(letter) && !used.has(letter),
  );
  return mnemonic ? `A${mnemonic}` : null;
}

/** Temporary adapter for the pre-v4 dock, whose public registration
 * carries only Provider wording, not kind. Never infer a semantic answer
 * from an arbitrary label; Wave 2 supplies actual ACP kinds. */
function legacyKind(label: string): ApprovalKind | undefined {
  const normalized = label.trim().toLowerCase();
  if (/^(yes|allow|allow once|allow these calls)$/.test(normalized)) return "allow_once";
  if (
    /^(always|always allow( in this session)?|allow for this session|yes,? and don.t ask again(?: for .+)?)$/.test(
      normalized,
    )
  )
    return "allow_always";
  if (/^(no|reject|deny|decline|reject once)$/.test(normalized)) return "reject_once";
  if (/^(never|reject always|always reject)$/.test(normalized)) return "reject_always";
  if (normalized === "change course") return "change_course";
  if (normalized === "expand") return "expand";
  return undefined;
}

/** Compatibility lives at the command ingress, not in a second keyboard
 * router. The old dock remains type-compatible while digits always open tabs. */
export function normalizeApprovalCommand(
  command: DesktopCommand,
  registered: Iterable<DesktopCommand>,
): DesktopCommand {
  if (
    !/^approval\.choice\.[1-9]$/.test(command.id) ||
    command.sequence?.length !== 2 ||
    command.sequence[0] !== DESKTOP_WORKSPACE_PREFIX ||
    !/^[1-9]$/.test(command.sequence[1] ?? "")
  )
    return command;
  const used = new Set<string>();
  for (const other of registered) {
    if (other.id === command.id) continue;
    const path = desktopLeaderGroupKey(other);
    if (path?.group === "a") used.add(path.key.toUpperCase());
  }
  const kind = legacyKind(command.title);
  const path = approvalLeaderPath({ label: command.title, ...(kind ? { kind } : {}) }, used);
  const { sequence: _old, ...withoutDigit } = command;
  return {
    ...withoutDigit,
    ...(path ? { sequence: desktopLeaderSequence(path) } : {}),
  };
}
