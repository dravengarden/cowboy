import { useEffect, useMemo, useState } from "react";
import { fetchPaletteDraft, fetchPaletteSessionBootstrap } from "../../api/desktopPaletteApi";
import { fetchPinnedDoc } from "../../api/pinnedDocsApi";
import { fetchSpecFile } from "../../api/specReviewApi";
import { draftRepository } from "../../documents/store";
import type { Envelope, SessionMeta } from "../../protocol";
import { productSessionSignal } from "../../productSessionEnd";
import { fetchGitRepository } from "../../review/codeApi";
import { sessionExecution } from "../../sessionExecution";
import { useStoreSelector } from "../../store";
import type { DesktopPaletteItem, PaletteDocumentSource } from "./desktopPaletteItems";
import {
  paletteBootstrapReading,
  type PaletteBootstrapReading,
  paletteConversationExcerpt,
  paletteExcerpt,
  paletteSessionOptions,
} from "./desktopPaletteMetadata";

const PREVIEW_DWELL_MS = 240;
const PREVIEW_TIMEOUT_MS = 6000;
const EMPTY_EVENTS: Envelope[] = [];

function previewReadSignal(controller: AbortController): AbortSignal {
  return AbortSignal.any([
    controller.signal,
    productSessionSignal(),
    AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
  ]);
}

type BranchCache = ReadonlyMap<string, string | null>;
function worktreeKey(machine: string | undefined, cwd: string): string {
  return JSON.stringify([machine ?? "local", cwd]);
}
function sessionWorktreeKey(session: SessionMeta): string | undefined {
  const target = sessionExecution(session);
  return target.state === "unavailable" || target.state === "preparing"
    ? undefined
    : worktreeKey(target.machineId, target.cwd);
}

export function paletteBranch(cache: BranchCache, session: SessionMeta): string | null | undefined {
  const key = sessionWorktreeKey(session);
  return key ? cache.get(key) : null;
}

/** One debounced read of the highlighted worktree's repository, never a
 * request per result row. The same response names sibling worktrees, so
 * known branches fill their rows too. Do not call the Code manifest route:
 * it may prepare the Zed language adapter, which a palette must not start. */
export function usePaletteBranches(selected: SessionMeta | undefined): BranchCache {
  const [cache, setCache] = useState<BranchCache>(() => new Map());
  const connected = useStoreSelector((state) => state.connected);
  const id = selected?.id;
  const target = selected ? sessionExecution(selected) : undefined;
  const key = selected ? sessionWorktreeKey(selected) : undefined;
  const machine = target?.machineId;
  const known = key ? cache.has(key) : true;
  useEffect(() => {
    if (!id || !key || known || !connected) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchGitRepository(id, previewReadSignal(controller)).then(
        (repository) => {
          if (controller.signal.aborted || productSessionSignal().aborted) return;
          setCache((previous) => {
            const next = new Map(previous);
            for (const worktree of repository.worktrees ?? []) {
              if (worktree.path && !worktree.bare)
                next.set(worktreeKey(machine, worktree.path), worktree.branch ?? null);
            }
            next.set(
              key,
              repository.target?.branch ??
                repository.worktrees?.find((tree) => tree.current)?.branch ??
                null,
            );
            return next;
          });
        },
        () => {
          if (!controller.signal.aborted && !productSessionSignal().aborted)
            setCache((previous) => new Map(previous).set(key, null));
        },
      );
    }, PREVIEW_DWELL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, key, machine, known, connected]);
  return cache;
}

function useSessionBootstrapPreview(id: string, enabled: boolean) {
  const [result, setResult] = useState<PaletteBootstrapReading | null>();
  useEffect(() => {
    if (!enabled) return;
    setResult(undefined);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchPaletteSessionBootstrap(id, previewReadSignal(controller))
        .then((payload) => {
          if (!controller.signal.aborted && !productSessionSignal().aborted)
            setResult(paletteBootstrapReading(payload, id));
        })
        .catch(() => {
          if (!controller.signal.aborted && !productSessionSignal().aborted) setResult(null);
        });
    }, PREVIEW_DWELL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, enabled]);
  return result;
}

export function usePaletteSessionPreview(session: SessionMeta) {
  const id = session.id;
  const liveTimeline = useStoreSelector((state) => state.timelines.get(id));
  const hydrated = useStoreSelector((state) => state.hydrated.has(id));
  const connected = useStoreSelector((state) => state.connected);
  const liveOptions = useStoreSelector((state) => state.configOptions.get(id));
  const liveQueue = useStoreSelector((state) => state.queues.get(id)?.length);
  const liveDrafts = useStoreSelector((state) => state.drafts.get(id)?.length);
  const read = connected && !hydrated;
  const bootstrap = useSessionBootstrapPreview(id, read);
  const timeline = hydrated ? liveTimeline : (bootstrap?.timeline ?? liveTimeline);
  const excerpts = useMemo(() => paletteConversationExcerpt(timeline ?? EMPTY_EVENTS), [timeline]);
  return {
    excerpts,
    options: paletteSessionOptions(session, liveOptions ?? bootstrap?.options),
    queued: hydrated ? (liveQueue ?? 0) : (liveQueue ?? bootstrap?.queued),
    drafts: hydrated ? (liveDrafts ?? 0) : (liveDrafts ?? bootstrap?.drafts),
    loading: read && bootstrap === undefined,
    historyKnown: hydrated || timeline !== undefined,
  };
}

function documentKey(source: PaletteDocumentSource): string {
  if (source.type === "spec") return JSON.stringify([source.type, source.sessionId, source.path]);
  return JSON.stringify([source.type, source.id, source.revision]);
}

async function readDocumentExcerpt(
  source: PaletteDocumentSource,
  signal: AbortSignal,
): Promise<string> {
  if (source.type === "pinned") {
    const detail = await fetchPinnedDoc(source.id, signal);
    if (detail.doc.snapshot_sha !== source.revision || detail.doc.trashed_at_ms != null)
      throw new Error("Document changed");
    return paletteExcerpt(detail.text, 900);
  }
  if (source.type === "draft") {
    const local = draftRepository().peekDocument(source.id);
    if (local && !local.deleted && local.kind === "document")
      return paletteExcerpt(local.body, 900);
    return paletteExcerpt((await fetchPaletteDraft(source.id, signal)).body, 900);
  }
  if (!source.path) throw new Error("Spec path unavailable");
  return paletteExcerpt((await fetchSpecFile(source.sessionId, source.path, signal)).text, 900);
}

export function usePaletteDocumentPreview(item: DesktopPaletteItem) {
  const source = item.document;
  const key = source ? documentKey(source) : undefined;
  const [result, setResult] = useState<{ key: string; text: string | null }>();
  useEffect(() => {
    if (!source || !key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readDocumentExcerpt(source, previewReadSignal(controller)).then(
        (text) => {
          if (!controller.signal.aborted && !productSessionSignal().aborted)
            setResult({ key, text });
        },
        () => {
          if (!controller.signal.aborted && !productSessionSignal().aborted)
            setResult({ key, text: null });
        },
      );
    }, PREVIEW_DWELL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]); // Revision/identity is the read key; changing hover aborts the read.
  return result?.key === key ? result?.text : undefined;
}
