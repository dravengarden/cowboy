import { parseShortcut } from "./shortcut";

export interface RegisteredShortcut {
  id: string;
  shortcut?: string;
  sequence?: readonly string[];
  vimSequence?: readonly string[];
  contexts?: readonly string[];
  regions?: readonly string[];
  /** Session and Draft pages are never mounted together. */
  surface?: "session" | "document";
  /** A leader key's resting meaning. It may share its sequence with one
   *  ordinary command, which takes the key whenever it can run. */
  fallback?: boolean;
}

function canonicalShortcut(shortcut: string): string {
  const stroke = parseShortcut(shortcut);
  return [
    stroke.ctrl ? "ctrl" : null,
    stroke.alt ? "alt" : null,
    stroke.shift ? "shift" : null,
    stroke.mod ? "mod" : null,
    stroke.key === "esc" ? "escape" : stroke.key,
  ]
    .filter(Boolean)
    .join("+");
}

function hasIntersection(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (!left || !right) return true;
  return left.some((value) => right.includes(value));
}

/** Match DesktopWorkspaceController's region ownership. The top bar is
 * a workspace region outside the panes, not the last focused pane. Unknown
 * regions remain conservative until their ownership is defined. */
function regionContext(region: string): string | undefined {
  if (region.startsWith("sessions.")) return "sessions";
  if (region.startsWith("prompt.")) return "prompt";
  if (/^(conversation|review|tasks)\./.test(region)) return "conversation";
  if (region === "topbar.controls") return "topbar";
  return undefined;
}

function effectiveContexts(command: RegisteredShortcut): readonly string[] | undefined {
  if (command.contexts || !command.regions) return command.contexts;
  const contexts = command.regions.map(regionContext);
  return contexts.every((context): context is string => context !== undefined)
    ? contexts
    : undefined;
}

function scopesOverlap(left: RegisteredShortcut, right: RegisteredShortcut): boolean {
  if (left.surface && right.surface && left.surface !== right.surface) {
    return false;
  }
  return (
    hasIntersection(effectiveContexts(left), effectiveContexts(right)) &&
    hasIntersection(left.regions, right.regions)
  );
}

function isGlobal(command: RegisteredShortcut): boolean {
  return !command.contexts && !command.regions;
}

function isBareProductLetter(shortcut: string): boolean {
  const stroke = parseShortcut(shortcut);
  return !stroke.mod && !stroke.ctrl && !stroke.alt && !stroke.shift && /^[a-z]$/i.test(stroke.key);
}

/**
 * Enforce the product-level shortcut rules that browser/OS inventories cannot:
 * global letters need a prefix, overlapping direct chords cannot shadow one
 * another, and a leader continuation runs exactly one command in any scope.
 */
function overlapsVimPrefix(vim: RegisteredShortcut, direct: RegisteredShortcut): boolean {
  const key = vim.vimSequence?.[0];
  if (!key || !direct.shortcut) return false;
  const stroke = parseShortcut(direct.shortcut);
  return !stroke.ctrl && !stroke.mod && !stroke.alt &&
    key.toLowerCase() === stroke.key &&
    (!stroke.shift || key === key.toUpperCase());
}

export function shortcutRegistrationConflict(
  command: RegisteredShortcut,
  registered: Iterable<RegisteredShortcut>,
): string | null {
  if (command.shortcut && isGlobal(command) && isBareProductLetter(command.shortcut)) {
    return `${command.shortcut} is a forbidden global bare product letter`;
  }

  if (command.vimSequence && (
    !command.regions?.length ||
    !command.regions.every(
      (region) =>
        region === "cockpit.doc" ||
        region === "cockpit.artifact" ||
        // Sessions shares its existing gg/gs prefix owner.
        (region === "sessions.list" &&
          command.vimSequence?.join("") === "gh"),
    ) ||
    !command.vimSequence.length ||
    !command.vimSequence.every((key) => /^[a-zA-Z[\]-]$/.test(key))
  )) {
    return "Vim sequences require bare, case-sensitive keys in a cockpit review region or an admitted Sessions list continuation";
  }

  for (const existing of registered) {
    if (existing.id === command.id) continue;
    if (scopesOverlap(command, existing) &&
        (overlapsVimPrefix(command, existing) || overlapsVimPrefix(existing, command))) {
      return `Vim prefix overlaps ${existing.id}`;
    }
    if (command.vimSequence && existing.vimSequence && scopesOverlap(command, existing)) {
      const length = Math.min(command.vimSequence.length, existing.vimSequence.length);
      if (command.vimSequence.slice(0, length).every((key, i) => key === existing.vimSequence![i])) {
        return `Vim sequence ${command.vimSequence.join("")} overlaps ${existing.id}`;
      }
    }
    if (
      command.shortcut &&
      existing.shortcut &&
      canonicalShortcut(command.shortcut) === canonicalShortcut(existing.shortcut) &&
      scopesOverlap(command, existing)
    ) {
      return `${command.shortcut} overlaps ${existing.id}`;
    }
    if (
      command.sequence &&
      existing.sequence &&
      command.sequence.length === existing.sequence.length &&
      command.sequence.every(
        (stroke, index) =>
          canonicalShortcut(stroke) === canonicalShortcut(existing.sequence?.[index] ?? ""),
      ) &&
      // A fallback and the command it yields to share the key by design.
      (command.fallback === true) === (existing.fallback === true) &&
      scopesOverlap(command, existing)
    ) {
      return `${command.sequence.join(" then ")} already belongs to ${existing.id}`;
    }
  }
  return null;
}

export function assertShortcutRegistrationAllowed(
  command: RegisteredShortcut,
  registered: Iterable<RegisteredShortcut>,
): void {
  const conflict = shortcutRegistrationConflict(command, registered);
  if (conflict) {
    throw new Error(`Unsafe Desktop shortcut for ${command.id}: ${conflict}`);
  }
}
