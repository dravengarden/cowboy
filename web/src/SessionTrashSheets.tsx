import { useCallback } from "react";
import { fetchTrashPreferencesRaw, savePreferencesRaw } from "./api/sessionApi";
import { productSessionSignal } from "./productSessionEnd";
// Sessions Trash chrome (docs/sessions-folders.md#trash), shared by the Mobile
// drawer and the Desktop rail. The Trash is one container pinned after the
// whole Sessions tree. It starts collapsed and only a direct toggle opens it:
// reveal, Focus and Expand all never do. Inside, deleted folders keep their
// structure and every entry shows how long it has left.

import { DeleteForeverOutlined, History, RestoreFromTrashOutlined } from "@mui/icons-material";
import { Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { documentNotice } from "./documents/DocumentNotifications";
import type { PurgeDraftTarget } from "./documents/repositoryPurge";
import {
  purgeTrashPlanOnController,
  restoreSessionDraftFromTrash,
} from "./documents/sessionDraftTrash";
import { draftRepository } from "./documents/store";
import { Kbd, useConfirmEnter } from "./Kbd";
import { ENTER_LABEL, MOD_LABEL } from "./platform";
import {
  folderIsWithin,
  sessionFolderById,
  sessionFolderLocation,
  type SessionFoldersValue,
} from "./sessionFolders";
import { InAppRoot } from "./SessionFolderUi";
import { ConfirmSheet } from "./Sheet";
import { restoreItems, useStoreSelector } from "./store";
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  TRASH_RETENTION_CHOICES,
  trashDeadline,
  type TrashRow,
  type TrashTree,
} from "./trashModel";
import { openUndoHistory } from "./UndoHistorySheet";

import { dayLabel, rowTitle, TrashItemDetails } from "./TrashItemDetails";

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

function nearestLiveFolder(value: SessionFoldersValue, id: string | null): string | null {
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

async function purgeTrashRow(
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

function trashDeleteConfirmationCopy(row: TrashRow): string {
  if (row.kind === "trash-folder") {
    return `The folder, its subfolders and the ${String(row.itemCount)} items inside are deleted now. This cannot be undone.`;
  }
  if (row.kind === "trash-draft") {
    return "The draft and its recovery history are deleted now. This cannot be undone.";
  }
  return "Its transcript, worktree and agent history are deleted now. This cannot be undone.";
}

function TrashItemSheetBody({
  row,
  confirming,
  deadline,
  now,
  parentTrashed,
  alone,
  liveSourceSession,
  busy,
  onOpenSession,
  onOpenDraft,
  onRestoreAsDraft,
  onConfirmDelete,
}: {
  row: TrashRow;
  confirming: boolean;
  deadline: number | null;
  now: number;
  parentTrashed: boolean;
  alone: string | null;
  liveSourceSession: boolean;
  busy: boolean;
  onOpenSession: () => void;
  onOpenDraft: (() => void) | undefined;
  onRestoreAsDraft: () => void;
  onConfirmDelete: () => void;
}): React.JSX.Element {
  if (confirming) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ pb: 1 }}>
        {trashDeleteConfirmationCopy(row)}
      </Typography>
    );
  }
  return (
    <TrashItemDetails
      row={row}
      deadline={deadline}
      now={now}
      parentTrashed={parentTrashed}
      alone={alone}
      liveSourceSession={liveSourceSession}
      busy={busy}
      onOpenSession={onOpenSession}
      onOpenDraft={onOpenDraft}
      onRestoreAsDraft={onRestoreAsDraft}
      onConfirmDelete={onConfirmDelete}
    />
  );
}

function TrashItemSheetActions({
  confirming,
  busy,
  liveSourceSession,
  onClose,
  onCancelConfirm,
  onPurge,
  onRestore,
}: {
  confirming: boolean;
  busy: boolean;
  liveSourceSession: boolean;
  onClose: () => void;
  onCancelConfirm: () => void;
  onPurge: () => void;
  onRestore: () => void;
}): React.JSX.Element {
  if (confirming) {
    return (
      <>
        <Button onClick={onCancelConfirm} color="inherit" disabled={busy}>
          Back
          <Kbd keys="Esc" />
        </Button>
        <Button
          onClick={onPurge}
          color="error"
          variant="contained"
          disabled={busy}
          startIcon={<DeleteForeverOutlined />}
        >
          Delete permanently
          <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
        </Button>
      </>
    );
  }
  return (
    <>
      <Button onClick={onClose} color="inherit" disabled={busy}>
        Close
        <Kbd keys="Esc" />
      </Button>
      <Button
        onClick={onRestore}
        variant="contained"
        disabled={busy}
        startIcon={<RestoreFromTrashOutlined />}
      >
        {liveSourceSession ? "Restore to session" : "Restore"}
        <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
      </Button>
    </>
  );
}

export function TrashItemSheet({
  row,
  tree,
  retentionDays,
  now,
  onClose,
  onOpenSession,
  onOpenDraft,
}: {
  row: TrashRow;
  tree: TrashTree;
  retentionDays: number;
  now: number;
  onClose: () => void;
  onOpenSession: (id: string) => void;
  onOpenDraft?: ((id: string) => void) | undefined;
}): React.JSX.Element {
  const folders = useStoreSelector((state) => state.trashFolders);
  const liveSourceSession = useStoreSelector((state) =>
    row.kind === "trash-draft" && row.draft.source_session_id
      ? (state.sessionsById.get(row.draft.source_session_id) ?? null)
      : null,
  );
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>, done?: () => void): void => {
    setBusy(true);
    void action()
      .then(() => {
        onClose();
        done?.();
      })
      .catch((error: unknown) => {
        documentNotice(error instanceof Error ? error.message : "Could not finish. Try again.");
      })
      .finally(() => setBusy(false));
  };
  const restoreToSession = (): void => {
    if (row.kind !== "trash-draft" || !liveSourceSession) return;
    const trashedAt = row.draft.trashed_at_ms ?? row.trashedAt;
    if (typeof trashedAt !== "number") return;
    run(
      () =>
        restoreSessionDraftFromTrash(
          row.draft.id,
          liveSourceSession.id,
          row.draft.revision,
          trashedAt,
        ),
      () =>
        documentNotice(`Restored "${rowTitle(row)}" to "${liveSourceSession.title || "Session"}"`),
    );
  };
  const restore = (): void =>
    row.kind === "trash-draft" && liveSourceSession
      ? restoreToSession()
      : run(
          () => restoreTrashRow(row, folders),
          () => documentNotice(`Restored "${rowTitle(row)}"`),
        );
  const purge = (): void =>
    run(
      () => purgeTrashRow(row, tree, folders),
      () => documentNotice(`Deleted "${rowTitle(row)}" permanently`),
    );
  useConfirmEnter(!busy, confirming ? purge : restore);
  const deadline = row.trashedAt === null ? null : trashDeadline(row.trashedAt, retentionDays);
  // An item inside a trashed folder restores alone to the nearest live folder.
  const parentTrashed = row.origin === null;
  const alone = parentTrashed
    ? sessionFolderLocation(
        folders,
        nearestLiveFolder(
          folders,
          row.kind === "trash-folder"
            ? row.folder.parent
            : row.kind === "trash-draft"
              ? (row.draft.parent_id ?? null)
              : (folders.placement[row.session.id] ?? null),
        ),
      )
    : null;
  return (
    <InAppRoot>
      <ConfirmSheet
        portal={false}
        open
        onClose={onClose}
        title={confirming ? `Delete "${rowTitle(row)}" permanently?` : rowTitle(row)}
        actions={
          <TrashItemSheetActions
            confirming={confirming}
            busy={busy}
            liveSourceSession={Boolean(liveSourceSession)}
            onClose={onClose}
            onCancelConfirm={(): void => setConfirming(false)}
            onPurge={purge}
            onRestore={restore}
          />
        }
      >
        <TrashItemSheetBody
          row={row}
          confirming={confirming}
          deadline={deadline}
          now={now}
          parentTrashed={parentTrashed}
          alone={alone}
          liveSourceSession={Boolean(liveSourceSession)}
          busy={busy}
          onOpenSession={(): void => {
            if (row.kind === "trash-session")
              run(
                () => restoreTrashRow(row, folders),
                () => onOpenSession(row.session.id),
              );
          }}
          onOpenDraft={
            row.kind === "trash-draft" && onOpenDraft
              ? (): void =>
                  run(
                    () => restoreTrashRow(row, folders),
                    () => onOpenDraft(row.draft.id),
                  )
              : undefined
          }
          onRestoreAsDraft={(): void =>
            run(
              () => restoreTrashRow(row, folders),
              () => documentNotice(`Restored "${rowTitle(row)}" as draft`),
            )
          }
          onConfirmDelete={(): void => setConfirming(true)}
        />
      </ConfirmSheet>
    </InAppRoot>
  );
}

/** Trash-wide actions: retention and Empty Trash. */
export function TrashMenuSheet({
  tree,
  retention,
  onClose,
}: {
  tree: TrashTree;
  retention: ReturnType<typeof useTrashRetention>;
  onClose: () => void;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(retention.days);
  useEffect(() => setDays(retention.days), [retention.days]);
  // Top-level trashed folders take their subtrees; every trashed session is
  // named so one outside any folder goes too.
  const rootFolders = tree.folders
    .filter((folder) => !tree.folders.some((other) => other.id === folder.parent))
    .map((folder) => folder.id);
  const trashFolders = useStoreSelector((state) => state.trashFolders);
  const empty = (): void => {
    setBusy(true);
    void (async (): Promise<void> => {
      const drafts = tree.drafts.map((draft) => draftPurgeTarget(draft, trashFolders));
      const sessions = tree.sessions.map((s) => {
        if (typeof s.trashed_at_ms !== "number") {
          throw new Error("Trash metadata is still syncing; refresh and try again.");
        }
        return { id: s.id, expected_trashed_at_ms: s.trashed_at_ms };
      });
      const folders = rootFolders.map((id) => confirmedFolderPlan(id, tree, trashFolders));
      await purgeTrashPlanOnController({ folders, sessions, drafts });
    })()
      .then(() => {
        onClose();
        documentNotice("Trash emptied");
      })
      .catch((error: unknown) =>
        documentNotice(error instanceof Error ? error.message : "Could not empty Trash."),
      )
      .finally(() => setBusy(false));
  };
  const saveDays = (value: number): void => {
    setDays(value);
    void retention.save(value).catch((error: unknown) => {
      setDays(retention.days);
      documentNotice(error instanceof Error ? error.message : "Could not save the Trash setting.");
    });
  };
  useConfirmEnter(confirming && !busy, empty);
  const count = tree.sessions.length;
  return (
    <InAppRoot>
      <ConfirmSheet
        portal={false}
        open
        onClose={onClose}
        title={confirming ? "Empty Trash?" : "Trash"}
        actions={
          confirming ? (
            <>
              <Button onClick={(): void => setConfirming(false)} color="inherit" disabled={busy}>
                Back
                <Kbd keys="Esc" />
              </Button>
              <Button
                onClick={empty}
                color="error"
                variant="contained"
                disabled={busy}
                startIcon={<DeleteForeverOutlined />}
              >
                Delete permanently
                <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
              </Button>
            </>
          ) : (
            <Button onClick={onClose} color="inherit">
              Close
              <Kbd keys="Esc" />
            </Button>
          )
        }
      >
        {confirming ? (
          <Typography variant="body2" color="text.secondary">
            {`${String(count)} sessions, ${String(tree.drafts.length)} drafts and ${String(tree.folders.length)} folders are deleted now. This cannot be undone.`}
          </Typography>
        ) : (
          <Stack spacing={2}>
            <TextField
              select
              label="Keep deleted items for"
              value={days}
              disabled={retention.saving}
              onChange={(event): void => saveDays(Number(event.target.value))}
              helperText="Applies to everything in Trash, including items already there. Every device and Cowboy agents share this setting."
              size="small"
            >
              {[...new Set([...TRASH_RETENTION_CHOICES, retention.days])]
                .sort((a, b) => a - b)
                .map((value) => (
                  <MenuItem key={value} value={value}>
                    {dayLabel(value)}
                    {value === DEFAULT_TRASH_RETENTION_DAYS ? " (default)" : ""}
                  </MenuItem>
                ))}
            </TextField>
            <Button
              color="inherit"
              startIcon={<History />}
              onClick={(): void => {
                onClose();
                openUndoHistory();
              }}
              sx={{ alignSelf: "flex-start" }}
            >
              Undo history
            </Button>
            <Button
              color="error"
              startIcon={<DeleteForeverOutlined />}
              disabled={tree.entries === 0 || busy}
              onClick={(): void => setConfirming(true)}
              sx={{ alignSelf: "flex-start" }}
            >
              Empty Trash…
            </Button>
          </Stack>
        )}
      </ConfirmSheet>
    </InAppRoot>
  );
}
