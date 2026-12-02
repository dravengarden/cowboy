import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { navigationHaptic } from "../../haptic";
import {
  type CodeHover,
  type CodeLocation,
  type CodeNavigationKind,
  fetchCodeHover,
  fetchCodeNavigation,
} from "../../review/codeApi";
import type { ReviewBufferMode } from "../../review/ownedReviewBuffer";
import type { useOwnedReviewBuffer } from "../../review/useOwnedReviewBuffer";
import type { useOwnedReviewDiff } from "../../review/useOwnedReviewDiff";
import type { CodeInspectCandidate } from "./CodeViewer";
import {
  checkingSymbolNavigation,
  SYMBOL_NAVIGATION_KINDS,
  type ReviewTarget,
  type SymbolNavigationAvailability,
  type SymbolPoint,
} from "./DocumentView";

function useSymbolNavigationQueries({
  sessionId,
  target,
  usingOwned,
  hoverOpen,
  inspectTarget,
  onNavigate,
  setHoverOpen,
  setNavigation,
}: {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  usingOwned: boolean;
  hoverOpen: boolean;
  inspectTarget: SymbolPoint | undefined;
  onNavigate: (location: CodeLocation, origin: SymbolPoint) => void;
  setHoverOpen: (open: boolean) => void;
  setNavigation: (locations: CodeLocation[]) => void;
}) {
  const [navigationAvailability, setNavigationAvailability] = useState<
    SymbolNavigationAvailability
  >(checkingSymbolNavigation);
  const [navigationResults, setNavigationResults] = useState<
    Partial<Record<CodeNavigationKind, CodeLocation[]>>
  >({});
  const navigationController = useRef<AbortController | null>(null);

  useEffect(() => {
    navigationController.current?.abort();
    setNavigationResults({});
    setNavigationAvailability(
      usingOwned
        ? {
          definition: "unavailable",
          declaration: "unavailable",
          typeDefinition: "unavailable",
          implementation: "unavailable",
          references: "unavailable",
        }
        : checkingSymbolNavigation(),
    );
    if (
      usingOwned || !hoverOpen || !inspectTarget ||
      (target.kind === "diff" && target.scope !== "unstaged")
    ) return undefined;
    const controller = new AbortController();
    navigationController.current = controller;
    for (const kind of SYMBOL_NAVIGATION_KINDS) {
      void fetchCodeNavigation(
        sessionId,
        target.path,
        inspectTarget.row,
        inspectTarget.column,
        kind,
        controller.signal,
      ).then((result) => {
        if (controller.signal.aborted) return;
        setNavigationResults((current) => ({
          ...current,
          [kind]: result.locations,
        }));
        setNavigationAvailability((current) => ({
          ...current,
          [kind]: result.locations.length > 0 ? "available" : "unavailable",
        }));
      }).catch(() => {
        if (controller.signal.aborted) return;
        setNavigationAvailability((current) => ({
          ...current,
          [kind]: "unavailable",
        }));
      });
    }
    return () => controller.abort();
  }, [
    hoverOpen,
    inspectTarget?.column,
    inspectTarget?.row,
    sessionId,
    target.kind,
    target.path,
    target.kind === "diff" ? target.scope : undefined,
    usingOwned,
  ]);

  const navigate = useCallback((kind: CodeNavigationKind): void => {
    if (
      !inspectTarget ||
      (target.kind === "diff" && target.scope !== "unstaged") ||
      navigationAvailability[kind] !== "available"
    ) return;
    const locations = navigationResults[kind];
    if (!locations?.length) return;
    setNavigation([]);
    const onlyLocation = locations.length === 1 ? locations[0] : undefined;
    if (onlyLocation) {
      setHoverOpen(false);
      onNavigate(onlyLocation, inspectTarget);
    } else {
      setNavigation(locations);
    }
  }, [
    inspectTarget,
    navigationAvailability,
    navigationResults,
    onNavigate,
    target,
  ]);

  const abortNavigation = useCallback(() => {
    navigationController.current?.abort();
  }, []);

  return { navigationAvailability, navigate, abortNavigation };
}

function useSymbolLifecycleEffects({
  hoverOpen,
  inspectTarget,
  closeSymbolRequest,
  restoreSymbol,
  targetPath,
  loadedPath,
  hoverController,
  inspectPoint,
  setHoverOpen,
  setHoverError,
  setInspectCandidatesExpanded,
  onSymbolOpenChange,
  onRestoreSymbolConsumed,
}: {
  hoverOpen: boolean;
  inspectTarget: SymbolPoint | undefined;
  closeSymbolRequest: number;
  restoreSymbol: (SymbolPoint & { path: string; id: number }) | undefined;
  targetPath: string;
  loadedPath: string | undefined;
  hoverController: React.MutableRefObject<AbortController | null>;
  inspectPoint: (point: SymbolPoint, candidates?: CodeInspectCandidate[], autoFallback?: boolean) => void;
  setHoverOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setHoverError: React.Dispatch<React.SetStateAction<boolean>>;
  setInspectCandidatesExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  onSymbolOpenChange: (symbol: SymbolPoint | undefined) => void;
  onRestoreSymbolConsumed: (id: number) => void;
}): void {
  useEffect(() => {
    onSymbolOpenChange(hoverOpen ? inspectTarget : undefined);
  }, [hoverOpen, inspectTarget, onSymbolOpenChange]);

  useEffect(() => {
    if (!hoverOpen) setInspectCandidatesExpanded(false);
  }, [hoverOpen]);

  useEffect(() => {
    setHoverOpen(false);
    setHoverError(false);
    hoverController.current?.abort();
  }, [closeSymbolRequest]);

  useEffect(() => {
    if (
      !restoreSymbol ||
      targetPath !== restoreSymbol.path ||
      loadedPath !== restoreSymbol.path
    ) return;
    inspectPoint(restoreSymbol);
    onRestoreSymbolConsumed(restoreSymbol.id);
  }, [
    inspectPoint,
    loadedPath,
    onRestoreSymbolConsumed,
    restoreSymbol,
    targetPath,
  ]);



}

function runSymbolHoverLookup({
  ordered,
  usingOwned,
  owned,
  sessionId,
  targetPath,
  controller,
  setInspectTarget,
  setHover,
  setHoverError,
  setHoverLoading,
  onBufferUnavailable,
}: {
  ordered: SymbolPoint[];
  usingOwned: boolean;
  owned: ReturnType<typeof useOwnedReviewBuffer>;
  sessionId: string;
  targetPath: string;
  controller: AbortController;
  setInspectTarget: React.Dispatch<React.SetStateAction<SymbolPoint | undefined>>;
  setHover: React.Dispatch<React.SetStateAction<CodeHover | undefined>>;
  setHoverError: React.Dispatch<React.SetStateAction<boolean>>;
  setHoverLoading: React.Dispatch<React.SetStateAction<boolean>>;
  onBufferUnavailable: () => void;
}): void {
    void (async () => {
      for (const [index, candidate] of ordered.entries()) {
        const value = usingOwned
          ? await owned.hover(
            candidate.row,
            candidate.column,
            controller.signal,
          )
          : await fetchCodeHover(
            sessionId,
            targetPath,
            candidate.row,
            candidate.column,
            controller.signal,
          );
        if (controller.signal.aborted) return;
        if (value.contents.length > 0 || index === ordered.length - 1) {
          setInspectTarget(candidate);
          setHover(value);
          setHoverError(false);
          return;
        }
      }
    })().catch(() => {
      if (!controller.signal.aborted) {
        setHover({ apiVersion: 1, path: targetPath, contents: [] });
        setHoverError(true);
        if (!usingOwned) onBufferUnavailable();
      }
    }).finally(() => {
      if (!controller.signal.aborted) setHoverLoading(false);
    });

}

export function useDocumentSymbolInspect({
  sessionId,
  target,
  bufferMode,
  usingOwned,
  owned,
  diff,
  displayText,
  loadedPath,
  closeSymbolRequest,
  restoreSymbol,
  onRestoreSymbolConsumed,
  onSymbolOpenChange,
  onBufferUnavailable,
  onNavigate,
}: {
  sessionId: string;
  target: Exclude<ReviewTarget, { kind: "changes" }>;
  bufferMode: ReviewBufferMode | undefined;
  usingOwned: boolean;
  owned: ReturnType<typeof useOwnedReviewBuffer>;
  diff: ReturnType<typeof useOwnedReviewDiff>;
  displayText: string;
  loadedPath: string | undefined;
  closeSymbolRequest: number;
  restoreSymbol?: (SymbolPoint & { path: string; id: number }) | undefined;
  onRestoreSymbolConsumed: (id: number) => void;
  onSymbolOpenChange: (symbol: SymbolPoint | undefined) => void;
  onBufferUnavailable: () => void;
  onNavigate: (location: CodeLocation, origin: SymbolPoint) => void;
}) {
  const [hover, setHover] = useState<CodeHover>();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [hoverLoading, setHoverLoading] = useState(false);
  const [hoverError, setHoverError] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<SymbolPoint>();
  const [navigation, setNavigation] = useState<CodeLocation[]>([]);
  const [inspectCandidates, setInspectCandidates] = useState<CodeInspectCandidate[]>([]);
  const [inspectCandidatesExpanded, setInspectCandidatesExpanded] = useState(false);
  const [inspectAnchor, setInspectAnchor] = useState<{ top: number; left: number }>();
  const hoverController = useRef<AbortController | null>(null);

  const { navigationAvailability, navigate, abortNavigation } = useSymbolNavigationQueries({
    sessionId,
    target,
    usingOwned,
    hoverOpen,
    inspectTarget,
    onNavigate,
    setHoverOpen,
    setNavigation,
  });

  const inspectPoint = useCallback((
    point: {
      row: number;
      column: number;
    },
    candidates: CodeInspectCandidate[] = [],
    autoFallback = true,
  ): void => {
    if (!bufferMode || bufferMode === "unavailable") return;
    if (
      target.kind === "diff" &&
      (usingOwned ? !diff.projection : target.scope !== "unstaged")
    ) return;
    setInspectTarget(point);
    setInspectCandidates(candidates);
    setNavigation([]);
    hoverController.current?.abort();
    const controller = new AbortController();
    hoverController.current = controller;
    setHover(undefined);
    setHoverError(false);
    setHoverLoading(true);
    setHoverOpen(true);
    const ordered = [
      point,
      ...(autoFallback
        ? candidates.filter((candidate) =>
          candidate.row !== point.row || candidate.column !== point.column
        )
        : []),
    ];
    runSymbolHoverLookup({
      ordered,
      usingOwned,
      owned,
      sessionId,
      targetPath: target.path,
      controller,
      setInspectTarget,
      setHover,
      setHoverError,
      setHoverLoading,
      onBufferUnavailable,
    });
  }, [
    onBufferUnavailable,
    sessionId,
    target,
    usingOwned,
    owned.hover,
    bufferMode,
    diff.projection,
  ]);

  useLayoutEffect(() => {
    // Positional popovers are observations of ONE displayed snapshot.
    hoverController.current?.abort();
    abortNavigation();
    setHoverOpen(false);
    setHover(undefined);
    setNavigation([]);
  }, [sessionId, target.path, displayText, usingOwned, diff.projection]);

  const inspectCandidatesOrPoint = useCallback((
    candidates: CodeInspectCandidate[],
    anchor: { top: number; left: number },
  ): void => {
    setInspectAnchor(anchor);
    navigationHaptic();
    inspectPoint(candidates[0]!, candidates);
  }, [inspectPoint]);

  useSymbolLifecycleEffects({
    hoverOpen,
    inspectTarget,
    closeSymbolRequest,
    restoreSymbol,
    targetPath: target.path,
    loadedPath,
    hoverController,
    inspectPoint,
    setHoverOpen,
    setHoverError,
    setInspectCandidatesExpanded,
    onSymbolOpenChange,
    onRestoreSymbolConsumed,
  });

  const resetHover = useCallback(() => {
    setHoverOpen(false);
    hoverController.current?.abort();
  }, []);

  return {
    hover,
    hoverOpen,
    setHoverOpen,
    hoverLoading,
    hoverError,
    inspectTarget,
    navigation,
    navigationAvailability,
    inspectCandidates,
    inspectCandidatesExpanded,
    setInspectCandidatesExpanded,
    inspectAnchor,
    inspectPoint,
    inspectCandidatesOrPoint,
    navigate,
    resetHover,
  };
}
