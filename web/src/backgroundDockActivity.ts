import { isContextClear } from "./contextBoundaries";
import type { Envelope } from "./protocol";
import { oneLine } from "./backgroundWorkModel";

/** Keep this projection in step with the Controller's optional info preview.
 * Inspect only a bounded current-turn tail; do not derive/hydrate a transcript. */
export function latestSessionActivity(events: readonly Envelope[]): string {
  let text = "";
  for (let i = events.length - 1; i >= Math.max(0, events.length - 64); i--) {
    const event = events[i]!;
    if (event.kind === "turn_end" || event.kind === "lifecycle") break;
    if (event.kind !== "update") continue;
    const update = event.update;
    if (isContextClear(update.sessionUpdate)) return lastLine(text);
    switch (update.sessionUpdate) {
      case "user_message_chunk":
        return lastLine(text);
      case "tool_call":
      case "tool_call_update": {
        if (text) return lastLine(text);
        const title = oneLine(update.title?.slice(0, 640) ?? "");
        if (title) return title;
        break;
      }
      case "agent_message_chunk":
        if (update.content?.type === "text" && typeof update.content.text === "string") {
          text = (update.content.text.slice(-640) + text).slice(-640);
          if (text.length >= 640) return lastLine(text);
        }
        break;
    }
  }
  return lastLine(text);
}

function lastLine(text: string): string {
  return oneLine(text.trimEnd().split(/\r?\n/).at(-1) ?? "");
}
