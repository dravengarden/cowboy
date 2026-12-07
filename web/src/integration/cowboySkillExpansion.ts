import type { AvailableCommand } from "../protocol";

export const COWBOY_SKILL_COMMANDS: AvailableCommand[] = [
  {
    name: "cowboy:review",
    description: "Scoped code review, design review, or read-only analysis with Matrix.",
  },
  {
    name: "cowboy:prepare-delegation",
    description: "Prepare a decision-complete, orthogonal delegation plan.",
  },
  {
    name: "cowboy:dispatch-plan",
    description: "Execute an approved plan with durable isolated Matrix delegation.",
  },
];

const mergedCommands = new WeakMap<AvailableCommand[], AvailableCommand[]>();

export function mergeCowboySkillCommands(commands: AvailableCommand[]): AvailableCommand[] {
  const cached = mergedCommands.get(commands);
  if (cached) return cached;
  const merged = [
    ...commands,
    ...COWBOY_SKILL_COMMANDS.filter(
      (skill) => !commands.some((command) => command.name === skill.name),
    ),
  ];
  mergedCommands.set(commands, merged);
  return merged;
}

export function cowboySkillCommand(text: string): RegExpExecArray | null {
  const match = /^\s*\/cowboy:([\w-]+)(?=\s|$)/u.exec(text);
  return match && COWBOY_SKILL_COMMANDS.some((skill) => skill.name === `cowboy:${match[1]}`)
    ? match
    : null;
}

export function expandCowboySkillCommand(text: string): string {
  const match = cowboySkillCommand(text);
  if (!match) return text;
  const id = match[1];
  const request = text.slice(match[0].length).trimStart();
  return `Use Matrix MCP skill "${id}" (call matrix_read({code:'return await matrix.skills.load("${id}")'}) once and follow its instructions; my explicit requirements below always override defaults).${request ? `\n\n${request}` : ""}`;
}
