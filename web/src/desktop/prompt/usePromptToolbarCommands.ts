import { useEffect, useRef } from "react";
import { COMPOSER_COMMANDS } from "../../composerCommands";
import { toggleComposerSourceMode } from "../../composerSourceMode";
import { useDesktopCommandActions, type DesktopCommand } from "../commands/DesktopCommandProvider";
import { formatChord } from "../commands/formatChord";
import { desktopLeaderSequence, DESKTOP_SHORTCUTS } from "../commands/workspaceShortcuts";
import { desktopCompositionActive } from "../commands/keyIntent";

export interface ToolbarCommands {
  ready: boolean;
  opensDelivery: boolean;
  saveReady: boolean;
  saveTitle: string;
  hasSave: boolean;
  canInsert: boolean;
  canJumpFront: boolean;
  canForce: boolean;
  canSteer: boolean;
  canFork: boolean;
  submit: () => void;
  steer: () => void;
  save: () => void;
  slash: () => void;
  reference: () => void;
  file: () => void;
  attach: () => void;
  front: () => void;
  delivery: () => void;
  fork: () => void;
  more: () => void;
  formatMenu: () => void;
  format: (id: string) => void;
}

/** Build the registered semantics independently of React so Save/Deliver's
 * readiness, scope and IME fence are covered by the command tests. */
export function buildPromptToolbarCommands(
  props: ToolbarCommands,
  current: () => ToolbarCommands = () => props,
): DesktopCommand[] {
  const command = (
    id: string,
    title: string,
    key: { shortcut?: string; path?: string },
    action: keyof {
      [K in keyof ToolbarCommands as ToolbarCommands[K] extends () => void ? K : never]: true;
    },
    enabled?: keyof {
      [K in keyof ToolbarCommands as ToolbarCommands[K] extends boolean ? K : never]: true;
    },
  ): DesktopCommand => ({
    id: `composer.${id}`,
    title,
    group: "Prompt actions",
    surface: "session",
    allowInEditor: true,
    contexts: ["prompt"],
    regions: ["prompt.composer"],
    ...(key.shortcut ? { shortcut: key.shortcut, consumeWhenDisabled: true } : {}),
    ...(key.path ? { sequence: desktopLeaderSequence(key.path) } : {}),
    when: () => !desktopCompositionActive() && (!enabled || current()[enabled]),
    run: () => current()[action](),
  });
  const commands: DesktopCommand[] = [
    command(
      "submit",
      props.opensDelivery ? "Choose delivery mode" : "Save recovered draft",
      { shortcut: "Mod+Enter" },
      "submit",
      "ready",
    ),
    command(
      "currentTurn",
      "Steer into current turn",
      { shortcut: "Mod+Shift+Enter" },
      "steer",
      "canSteer",
    ),
    command("slash", "Insert slash command / skill", { path: "/" }, "slash", "canInsert"),
    command("reference", "Reference a file", {}, "reference", "canInsert"),
    command("attach", "Reference or attach file", { path: "F" }, "file", "canInsert"),
    command("attachLocal", "Attach local file", {}, "attach", "canInsert"),
    command("jumpFront", "Queue first", { path: "J" }, "front", "canJumpFront"),
    command("forcePush", "Choose delivery mode", { shortcut: "Alt+Enter" }, "delivery", "canForce"),
    command("fork", "Fork session", { path: "TF" }, "fork", "canFork"),
    command("more", "More formatting", { path: "M" }, "formatMenu"),
    command("overflow", "More prompt actions", { path: "E" }, "more"),
    {
      id: "composer.toggleSourceMode",
      title: "Toggle Source mode",
      group: "Prompt",
      sequence: desktopLeaderSequence("UE"),
      allowInEditor: true,
      contexts: ["prompt"],
      when: () => !desktopCompositionActive(),
      run: toggleComposerSourceMode,
    },
    ...COMPOSER_COMMANDS.filter(
      ({ id }) => !["slash", "mention", "attach", "sourceMode"].includes(id),
    ).map(
      (format): DesktopCommand => ({
        id: `composer.format.${format.id}`,
        title: format.label,
        group: "Prompt formatting",
        contexts: ["prompt"],
        regions: ["prompt.composer"],
        allowInEditor: true,
        ...formatChord(format.id),
        when: () => !desktopCompositionActive(),
        run: () => current().format(format.id),
      }),
    ),
  ];
  if (props.hasSave)
    commands.push(
      command(
        "savePending",
        props.saveTitle,
        { shortcut: DESKTOP_SHORTCUTS.saveDraft },
        "save",
        "saveReady",
      ),
    );
  return commands;
}

export function usePromptToolbarCommands(props: ToolbarCommands): void {
  const state = useRef(props);
  state.current = props;
  const { register } = useDesktopCommandActions();
  useEffect(() => {
    const commands = buildPromptToolbarCommands(props, () => state.current);
    const cleanup = commands.map(register);
    return () => cleanup.forEach((remove) => remove());
  }, [register, props.hasSave, props.opensDelivery, props.saveTitle]);
}
