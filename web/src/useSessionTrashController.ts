import { useCallback, useEffect, useState } from "react";
import { fetchTrashPreferencesRaw, savePreferencesRaw } from "./api/sessionApi";
import type { PurgeDraftTarget } from "./documents/repositoryPurge";
import { purgeTrashPlanOnController } from "./documents/sessionDraftTrash";
import { draftRepository } from "./documents/store";
import { productSessionSignal } from "./productSessionEnd";
import { folderIsWithin, type SessionFoldersValue, sessionFolderById } from "./sessionFolders";
import { restoreItems, useStoreSelector } from "./store";
import { DEFAULT_TRASH_RETENTION_DAYS, type TrashRow, type TrashTree } from "./trashModel";

interface TrashPreferences {
  readonly preferences: {
    readonly revision: number;
    readonly values: { readonly retention_days?: number };
  };
  readonly dataset: { readonly dataset_id: string };
}

/** The owner's Trash retention (`preferences.trash`), stored on the Controller
 *  so every device and the Cowboy MCP agree. */
export function useTrashRetention(connected: boolean): {
  readonly days: number;
  readonly saving: boolean;
  readonly save: (days: number) => Promise<void>;
} {
  const [data, setData] = useState<TrashPreferences>();
  const [saving, setSaving] = useState(false);
  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetchTrashPreferencesRaw(productSessionSignal());
      if (!response.ok) return;
      setData((await response.json()) as TrashPreferences);
    } catch {
      // Offline: the default deadline is shown until the Controller answers.
    }
  }, []);
  useEffect(() => {
    if (!connected) return undefined;
    void load();
    const refresh = (event: Event): void => {
      const scopes = (event as CustomEvent<Record<string, number> | undefined>).detail;
      if (scopes && scopes.trash === undefined) return;
      void load();
    };
    globalThis.addEventListener("cowboy:preferences-changed", refresh);
    return () => globalThis.removeEventListener("cowboy:preferences-changed", refresh);
  }, [connected, load]);
  const save = async (days: number): Promise<void> => {
    if (!data) throw new Error("Trash settings are still loading. Try again.");
    setSaving(true);
    try {
      const response = await savePreferencesRaw(
        data.dataset.dataset_id,
        JSON.stringify({
          operation: crypto.randomUUID(),
          scope: "trash",
          expected_revision: data.preferences.revision,
          changes: { retention_days: days },
        }),
        productSessionSignal(),
      );
      if (!response.ok) {
        await load();
        throw new Error(
          response.status === 409
            ? "Trash settings changed elsewhere. Try again."
            : "Could not save the Trash setting.",
        );
      }
      const result = (await response.json()) as { preferences: TrashPreferences["preferences"] };
      setData({ ...data, preferences: result.preferences });
    } finally {
      setSaving(false);
    }
  };
  return {
    days: data?.preferences.values.retention_days ?? DEFAULT_TRASH_RETENTION_DAYS,
    saving,
    save,
  };
}

/** Trash rows for the current store snapshot and Draft library. */

export function nearestLiveFolder(value: SessionFoldersValue, id: string | null): string | null {
  let cursor = id;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = sessionFolderById(value, cursor);
    if (!folder) return null;
    if (folder.trashed_at_ms === undefined) return folder.id;
    cursor = folder.parent;
  }
  return null;
}

/** Restore one Trash row. Resolves once the Controller (or Draft store) agrees. */
export async function restoreTrashRow(row: TrashRow, folders: SessionFoldersValue): Promise<void> {
  if (row.kind === "trash-folder") return restoreItems({ folders: [row.folder.id] });
  if (row.kind === "trash-session") return restoreItems({ sessions: [row.session.id] });
  const owner = draftRepository().document(row.draft.id);
  await owner.hydrate();
  if (row.draft.deleted) {
    await owner.change({ type: "restore" });
    // Session-archived drafts may contain session-only ACP blocks refused by the server (R3-22).
    if (row.draft.source_session_id) await owner.whenSynced();
  }
  const parent = row.draft.parent_id ?? null;
  const target = nearestLiveFolder(folders, parent);
  if (target !== parent) await owner.change({ type: "move", parent_id: target });
}

function draftPurgeTarget(
  draft: TrashTree["drafts"][number],
  folders: SessionFoldersValue,
): PurgeDraftTarget {
  const trashedAt = draft.deleted
    ? draft.trashed_at_ms
    : sessionFolderById(folders, draft.parent_id)?.trashed_at_ms;
  if (typeof trashedAt !== "number") {
    throw new Error("Trash metadata is still syncing; refresh and try again.");
  }
  return {
    id: draft.id,
    expected_revision: draft.revision,
    expected_trashed_at_ms: trashedAt,
  };
}

function confirmedFolderPlan(folderId: string, tree: TrashTree, folders: SessionFoldersValue) {
  const folder = sessionFolderById(folders, folderId);
  if (!folder || typeof folder.trashed_at_ms !== "number") {
    throw new Error("Trash metadata is still syncing; refresh and try again.");
  }
  const expected_subfolders = tree.folders
    .filter((f) => f.id !== folderId && folderIsWithin(folders, f.id, folderId))
    .map((f) => f.id);
  const expected_sessions = tree.sessions
    .filter((s) => folderIsWithin(folders, folders.placement[s.id] || null, folderId))
    .map((s) => s.id);
  return {
    id: folderId,
    expected_trashed_at_ms: folder.trashed_at_ms,
    expected_subfolders,
    expected_sessions,
  };
}

export async function purgeTrashRow(
  row: TrashRow,
  tree: TrashTree,
  folders: SessionFoldersValue,
): Promise<void> {
  if (row.kind === "trash-folder") {
    const drafts = tree.drafts
      .filter((draft) => folderIsWithin(folders, draft.parent_id, row.folder.id))
      .map((draft) => draftPurgeTarget(draft, folders));
    const sessions = tree.sessions
      .filter(
        (s) =>
          folderIsWithin(folders, folders.placement[s.id] || null, row.folder.id) &&
          typeof s.trashed_at_ms === "number",
      )
      .map((s) => ({ id: s.id, expected_trashed_at_ms: s.trashed_at_ms! }));
    await purgeTrashPlanOnController({
      folders: [confirmedFolderPlan(row.folder.id, tree, folders)],
      sessions,
      drafts,
    });
  } else if (row.kind === "trash-session") {
    if (typeof row.session.trashed_at_ms !== "number") {
      throw new Error("Trash metadata is still syncing; refresh and try again.");
    }
    await purgeTrashPlanOnController({
      folders: [],
      sessions: [{ id: row.session.id, expected_trashed_at_ms: row.session.trashed_at_ms }],
      drafts: [],
    });
  } else {
    await draftRepository().purge([draftPurgeTarget(row.draft, folders)]);
  }
}

export function useTrashFolders(): SessionFoldersValue {
  return useStoreSelector((state) => state.trashFolders);
}

export function useTrashLiveSourceSession(row: TrashRow) {
  return useStoreSelector((state) =>
    row.kind === "trash-draft" && row.draft.source_session_id
      ? (state.sessionsById.get(row.draft.source_session_id) ?? null)
      : null,
  );
}

export async function emptyTrashTree(
  tree: TrashTree,
  rootFolders: string[],
  trashFolders: SessionFoldersValue,
): Promise<void> {
  const drafts = tree.drafts.map((draft) => draftPurgeTarget(draft, trashFolders));
  const sessions = tree.sessions.map((s) => {
    if (typeof s.trashed_at_ms !== "number") {
      throw new Error("Trash metadata is still syncing; refresh and try again.");
    }
    return { id: s.id, expected_trashed_at_ms: s.trashed_at_ms };
  });
  const folders = rootFolders.map((id) => confirmedFolderPlan(id, tree, trashFolders));
  await purgeTrashPlanOnController({ folders, sessions, drafts });
}

export function useTrashStoreInputs() {
  const sessions = useStoreSelector((state) => state.trashedSessions);
  const liveSessions = useStoreSelector((state) => state.sessions);
  const folders = useStoreSelector((state) => state.trashFolders);
  return { sessions, liveSessions, folders };
}
