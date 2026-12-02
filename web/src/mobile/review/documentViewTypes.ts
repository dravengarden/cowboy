import { lazy, useEffect, useState } from "react";
import type { CodeDiffScope, CodeNavigationKind, fetchCodeFile } from "../../review/codeApi";
import type { loadCodeDiff } from "../../review/diffCache";
import type { GitReviewEntry } from "../../review/gitReviewModel";
import type { CodeRevealRange } from "./CodeViewer";

export const SYMBOL_NAVIGATION_KINDS = [
  "definition",
  "declaration",
  "typeDefinition",
  "implementation",
  "references",
] as const satisfies readonly CodeNavigationKind[];

export type SymbolNavigationAvailability = Record<
  CodeNavigationKind,
  "checking" | "available" | "unavailable"
>;

export function checkingSymbolNavigation(): SymbolNavigationAvailability {
  return Object.fromEntries(
    SYMBOL_NAVIGATION_KINDS.map((kind) => [kind, "checking"]),
  ) as SymbolNavigationAvailability;
}

export const CodeViewer = lazy(() => import("./CheckedCodeViewer"));

export type ReviewTarget =
  | { kind: "changes" }
  | {
    kind: "diff";
    path: string;
    scope: CodeDiffScope;
    comparison?: string;
    queue: GitReviewEntry[];
  }
  | {
    kind: "source";
    path: string;
    revealLine?: number;
    revealRange?: CodeRevealRange;
    revealRequestId?: number;
  };

export type SymbolPoint = { row: number; column: number };

export type LoadedReviewDocument =
  | Awaited<ReturnType<typeof fetchCodeFile>>
  | Awaited<ReturnType<typeof loadCodeDiff>>;

export type PendingDocumentUpdate =
  | { kind: "content"; result: LoadedReviewDocument }
  | { kind: "removed" };

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => document.visibilityState === "visible",
  );
  useEffect(() => {
    const update = (): void =>
      setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

export type SymbolRestoreRequest = SymbolPoint & { path: string; id: number };

// Exported for the synthetic-HTTP browser conformance fixture only.
