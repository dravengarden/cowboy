import { useEffect, useState } from "react";
import { documentNotice } from "../documents/DocumentNotifications";
import { useStoreSelector } from "../store";
import { usePinnedDocLibrary, updatePinnedDoc } from "./library";
import { pinnedDocKey } from "./model";

const EVENT = "cowboy:pinned-doc-actions";
export function requestPinnedDocActions(id: string) {
  globalThis.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
}
export function useSidebarPinnedDocActions(onPick: (id: string) => void) {
  const all = usePinnedDocLibrary();
  const folders = useStoreSelector((state) => state.sessionFolders);
  const [id, setId] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const open = (event: Event) => {
      setMoving(false);
      setId((event as CustomEvent<string>).detail);
    };
    globalThis.addEventListener(EVENT, open);
    return () => globalThis.removeEventListener(EVENT, open);
  }, []);
  const doc = all.find((entry) => entry.id === id);
  const close = () => {
    setId(null);
    setMoving(false);
  };
  const mutate = (patch: Parameters<typeof updatePinnedDoc>[1]) => {
    if (!doc || busy) return;
    setBusy(true);
    void updatePinnedDoc(doc.id, patch)
      .then(close)
      .catch((error: Error) => documentNotice(error.message))
      .finally(() => setBusy(false));
  };
  return {
    doc,
    folders,
    moving,
    setMoving,
    close,
    busy,
    mutate,
    open: () => {
      if (doc) {
        close();
        onPick(pinnedDocKey(doc.id));
      }
    },
  };
}
