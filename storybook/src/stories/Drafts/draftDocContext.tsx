import { createContext, useContext } from "react";
import type { DraftProperty } from "@cowboy/web/ui";

/** The standalone Draft currently open in the work stage (editor surface `draft`). */
export interface OpenDraftDoc {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly status: string;
  readonly breadcrumb: readonly string[];
  readonly properties: readonly DraftProperty[];
  readonly onTitleChange: (title: string) => void;
  readonly onBodyChange: (body: string) => void;
}

export const OpenDraftContext = createContext<OpenDraftDoc | null>(null);

export function useOpenDraft(): OpenDraftDoc | null {
  return useContext(OpenDraftContext);
}
