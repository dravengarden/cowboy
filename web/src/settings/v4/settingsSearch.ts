import { SETTINGS_V4_SECTIONS } from "../../desktop/controlCenterTabs";

const keywords = [
  "theme icon reading font scale padding code web update leader panel",
  "vim insert source debug review return keys code diff",
  "notification sound test vibration session permission categories",
  "skills agents review delegation routing context rollover superagent",
  "provider account oauth subscriptions authentication",
  "machine placement projects rollout inventory components plugins intelligence",
  "usage quota cache logs reset gemini claude gpt",
  "security account passkey device experiments diagnostics telemetry buffer maintenance runtime about capacity sign out",
];

export function matchingSettingsSections(query: string): number[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  return SETTINGS_V4_SECTIONS.flatMap((label, index) => {
    const haystack = (label + " " + keywords[index]).toLowerCase();
    return words.every((word) => haystack.includes(word)) ? [index] : [];
  });
}
export function nextSettingsMatch(matches: number[], current: number, direction: -1 | 1): number {
  if (matches.length === 0) return current;
  const index = matches.indexOf(current);
  if (index < 0) return direction === 1 ? matches[0]! : matches.at(-1)!;
  return matches[(index + direction + matches.length) % matches.length]!;
}
