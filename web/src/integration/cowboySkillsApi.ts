import type { SkillDirectory, SkillWrite } from "./cowboySkillsModel";

export async function readCowboySkills(signal: AbortSignal): Promise<SkillDirectory> {
  const response = await fetch("/api/cowboy-integration/skills", { cache: "no-store", signal });
  if (!response.ok) throw new Error("Could not load Matrix Skills");
  return response.json() as Promise<SkillDirectory>;
}

export class SkillWriteError extends Error {
  constructor(
    code: string,
    readonly uncertain: boolean,
  ) {
    super(code);
  }
}

export async function writeCowboySkills(input: SkillWrite, signal: AbortSignal): Promise<void> {
  const response = await fetch("/api/preferences", {
    method: "PUT",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const result = (await response.json()) as { error?: { code: string } };
  if (!response.ok)
    throw new SkillWriteError(result.error?.code ?? "Save failed", response.status >= 500);
}
