import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import { DesktopCommandContext } from "../commands/commandRegistryStore";
import type { DesktopCommand } from "../commands/desktopCommandHelpers";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";

export interface ApprovalRegistrationGuard {
  identity: string;
  seen: boolean;
}

export function approvalRegistrationGuard(
  previous: ApprovalRegistrationGuard | null,
  identity: string,
  armed: boolean,
): ApprovalRegistrationGuard {
  if (!previous || previous.identity !== identity) return { identity, seen: !armed };
  return !armed && !previous.seen ? { identity, seen: true } : previous;
}

export interface ApprovalBinding {
  id: string;
  title: string;
  path?: string | undefined;
  shortcut?: string | undefined;
  available: boolean;
  disabledReason?: string | undefined;
  allowInEditor?: DesktopCommand["allowInEditor"] | undefined;
  run: () => void;
}

/** Register actual, reachable Answer commands with the single Workspace hub.
 * There is no component-level leader keydown listener. The prompt/choice
 * identity fences late arrivals, stale palette rows and delayed key-ups. */
export function useApprovalCommands(
  promptKey: string,
  bindings: readonly ApprovalBinding[],
  active: boolean,
  deferred = false,
): boolean {
  const register = useContext(DesktopCommandContext)?.register;
  const armed = useDesktopLeaderOptional()?.armed === true;
  const identity = JSON.stringify([
    promptKey,
    active,
    bindings.map(({ id, title, path, shortcut }) => [id, title, path, shortcut]),
  ]);
  const signature = JSON.stringify([
    identity,
    bindings.map(({ available, disabledReason }) => [available, disabledReason]),
  ]);
  const latest = useRef({ identity, signature, bindings });
  latest.current = { identity, signature, bindings };
  const guard = useRef(approvalRegistrationGuard(null, identity, armed));
  guard.current = approvalRegistrationGuard(guard.current, identity, armed);

  const install = () => {
    if (!active || !register || latest.current.signature !== signature) return;
    const releases = latest.current.bindings.map((binding, index) => {
      const current = () => {
        if (
          latest.current.signature !== signature ||
          guard.current.identity !== identity ||
          !guard.current.seen
        )
          return undefined;
        const item = latest.current.bindings[index];
        return item?.available ? item : undefined;
      };
      return register({
        id: binding.id,
        title: binding.title,
        description: "Answer the presented request",
        group: "Approval",
        ...(binding.path ? { sequence: desktopLeaderSequence(binding.path) } : {}),
        ...(binding.shortcut ? { shortcut: binding.shortcut } : {}),
        ...(binding.allowInEditor !== undefined ? { allowInEditor: binding.allowInEditor } : {}),
        contextual: true,
        leaderAnywhere: true,
        when: () => current() !== undefined,
        disabledReason: binding.disabledReason ?? "This request is not available to answer",
        run: () => current()?.run(),
      });
    });
    return () => {
      for (const release of releases) release();
    };
  };
  useLayoutEffect(
    () => (deferred ? undefined : install()),
    [active, identity, register, signature, deferred],
  );
  useEffect(
    () => (deferred ? install() : undefined),
    [active, identity, register, signature, deferred],
  );
  return active && guard.current.seen;
}
