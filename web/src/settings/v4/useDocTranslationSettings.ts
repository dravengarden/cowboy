import { useCallback, useEffect, useState } from "react";
import {
  clearDocTranslationCache,
  readDocTranslationPreferences,
  readDocTranslationStats,
  updateDocTranslationPreferences,
  type DocTranslationPreferences,
  type DocTranslationStats,
} from "../../api/docTranslationApi";

export function useDocTranslationSettingsController() {
  const [prefs, setPrefs] = useState<DocTranslationPreferences | null>(null);
  const [revision, setRevision] = useState(0);
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const [stats, setStats] = useState<DocTranslationStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [prefRecord, statRecord] = await Promise.all([
        readDocTranslationPreferences(signal),
        readDocTranslationStats(signal),
      ]);
      setPrefs(prefRecord.preferences.values);
      setRevision(prefRecord.preferences.revision);
      setDatasetId(prefRecord.dataset.dataset_id);
      setStats(statRecord);
      setError(null);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(cause instanceof Error ? cause.message : "Could not load translation settings");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const patch = useCallback(
    async (changes: Partial<DocTranslationPreferences>) => {
      if (!datasetId) return;
      setBusy(true);
      setError(null);
      try {
        const res = await updateDocTranslationPreferences({
          datasetId,
          expectedRevision: revision,
          changes,
        });
        const next = res.preferences ?? res.current;
        if (next) {
          setPrefs(next.values);
          setRevision(next.revision);
        }
        if (res.error) setError(`Changed elsewhere (${res.error.code}); reloaded latest settings.`);
        setStats(await readDocTranslationStats());
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not save translation settings");
      } finally {
        setBusy(false);
      }
    },
    [datasetId, revision],
  );

  const clearCache = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await clearDocTranslationCache();
      setStats(await readDocTranslationStats());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not clear translation cache");
    } finally {
      setBusy(false);
    }
  }, []);

  return { prefs, stats, busy, error, patch, clearCache };
}
