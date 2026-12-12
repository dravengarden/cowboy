import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { translateDocBlocks } from "../../api/docTranslationApi";
import type { ReadingMode } from "./annotations";
import type { DocumentBlock } from "./blockSegmenter";
import type { useDocViewport } from "./useDocViewport";
import {
  allVerified,
  TranslationQueue,
  translationUnits,
  type TranslationView,
} from "./translationModel";

const EMPTY: TranslationView = {
  results: new Map(),
  degradedReason: null,
  degradedMessage: null,
  providerModel: null,
};

export function useDocTranslation(
  blocks: readonly DocumentBlock[],
  mode: ReadingMode,
  viewport: ReturnType<typeof useDocViewport>,
) {
  const units = useMemo(() => translationUnits(blocks), [blocks]);
  const [state, setState] = useState<{ units: typeof units; view: TranslationView }>();
  const queue = useRef<TranslationQueue | null>(null);
  const view = state?.units === units ? state.view : EMPTY;
  useEffect(() => {
    const owner = new TranslationQueue(units, translateDocBlocks, (next) => {
      viewport.capture();
      setState({ units, view: next });
    });
    queue.current = owner;
    return () => {
      owner.dispose();
      if (queue.current === owner) queue.current = null;
    };
  }, [units, viewport.capture]);
  useEffect(() => {
    queue.current?.update(viewport.visible, mode !== "en", viewport.tableRows);
  }, [units, viewport.visible, viewport.tableRows, mode]);
  useLayoutEffect(() => viewport.restore(), [view, viewport.restore]);
  return {
    ...view,
    allVerified: allVerified(units, view.results),
    retry: (index: number) => queue.current?.retry(index),
  };
}
