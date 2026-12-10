import { approvalLeaderPath } from "../commands/approvalLeaderKeys";

export const ATTENTION_PATHS = {
  go: "AG",
  next: "AJ",
  previous: "AK",
  snooze: "AZ",
  more: "AM",
  expand: "AE",
  form: "AF",
} as const;

// The Answer group has a shared vocabulary, even when the current request
// doesn't expose one of these operations.
const NAVIGATION_LETTERS = new Set(["E", "F", "G", "H", "I", "J", "K", "L", "M", "Z"]);

export interface ApprovalKeyChoice {
  readonly label: string;
  readonly kind?: string | undefined;
}

/** Legacy Composer overlays don't receive the wire kind. Keep them working
 * until the stage owns their presentation; do not use label inference for
 * actual ACP options (including unknown kinds). */
function legacyKind(label: string): string | undefined {
  const value = label.trim().toLowerCase();
  if (/^(yes|allow|allow once|allow these calls|approve once|submit|done)$/.test(value))
    return "allow_once";
  if (
    /^(always|always allow(?: in this session)?|allow for this (?:session|task)|yes,? and don.t ask again(?: for .+)?)$/.test(
      value,
    )
  )
    return "allow_always";
  if (/^(no|deny|reject|decline|reject once)$/.test(value)) return "reject_once";
  if (/^(never|reject always|always reject)$/.test(value)) return "reject_always";
  if (value === "change course") return "change_course";
  return undefined;
}

/** One allocation for the registration and its visible keycaps. Known ACP
 * kinds always get their semantic path; unknown options cannot take a
 * decision or navigation key, even if that key isn't used on this request. */
export function approvalChoicePaths(choices: readonly ApprovalKeyChoice[]): (string | null)[] {
  const used = new Set(NAVIGATION_LETTERS);
  return choices.map((choice) => {
    const kind = choice.kind ?? legacyKind(choice.label);
    const path = approvalLeaderPath({ label: choice.label, ...(kind ? { kind } : {}) }, used);
    if (path !== null) used.add(path.slice(1));
    return path;
  });
}

/** Context questions advertise the wire-choice ordinal in their own card.
 * The existing letter aliases remain local to that question; digits never
 * become global Answer or tab shortcuts. */
export function localApprovalChoiceIndex(
  paths: readonly (string | null)[],
  key: string,
  formFields = false,
): number {
  if (/^[1-9]$/.test(key)) {
    if (formFields) return -1;
    const index = Number(key) - 1;
    return index < paths.length ? index : -1;
  }
  return paths.findIndex((path) => path?.slice(1) === key.toUpperCase());
}
