import { useEffect } from "react";
import type { PinnedDocCard } from "../api/pinnedDocsApi";
import { refreshPinnedDocs } from "./library";

const seen = new Map<string, string>();
export function useDocCardRefresh(card: PinnedDocCard, readOnly: boolean) {
  useEffect(() => {
    if (readOnly) return;
    const revision = card.revision_label + ":" + (card.spec_digest ?? "");
    if (seen.get(card.doc_id) === revision) return;
    seen.set(card.doc_id, revision);
    if (seen.size > 256) seen.delete(seen.keys().next().value!);
    refreshPinnedDocs(card.session_id);
  }, [card.doc_id, card.session_id, card.revision_label, card.spec_digest, readOnly]);
}
