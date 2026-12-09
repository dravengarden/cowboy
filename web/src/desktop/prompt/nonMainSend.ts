import { createContext, useContext } from "react";
import type { SessionMeta } from "../../protocol";

export interface PromptSendIntent {
  sessionId: string;
  text: string;
  attachmentCount: number;
  mode: string;
  valid?: () => boolean;
  send: () => void;
  sendMain?: (id: string) => void;
  cancel?: () => void;
}

export interface PromptDestination {
  main: SessionMeta;
  target: SessionMeta | undefined;
  retargetMain?: () => void;
  request: (intent: PromptSendIntent) => boolean;
}

export const PromptDestinationContext = createContext<PromptDestination | null>(null);
export const usePromptDestination = () => useContext(PromptDestinationContext);

/** Legacy single-session composers and Main do not acquire a second step. */
export function requestPromptDelivery(
  destination: PromptDestination | null,
  intent: PromptSendIntent,
) {
  if (destination && intent.sessionId !== destination.main.id) return destination.request(intent);
  intent.send();
  return true;
}

export function destinationUnavailable(session: SessionMeta | undefined, writable: boolean) {
  if (!session || !writable || session.closing || session.trashed_at_ms !== undefined)
    return "This target is no longer writable.";
  if (
    session.status === "exited" ||
    session.status === "crashed" ||
    session.status === "interrupted"
  )
    return "This session has ended or needs to be resumed.";
  return undefined;
}

export const deliveryCaption = (mode: string, checkpoint = false) =>
  checkpoint
    ? "Next checkpoint"
    : ((
        {
          send: "Send / queue",
          back: "Queue at end",
          front: "Run next · queue first",
          steer: "Steer",
          tool_boundary: "Next checkpoint",
          wrap_up: "Wrap up",
          pause: "Queue & pause drain",
          send_and_pause: "Queue & pause drain",
          retry: "Retry delivery",
          step: "Send #1 now",
        } as Record<string, string>
      )[mode] ?? mode);
