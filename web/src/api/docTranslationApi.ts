import { apiFetch } from "./httpClient";

export interface TranslationBlock {
  id: string;
  block_hash: string;
  en_markdown: string;
}

export interface TranslationResult {
  id: string;
  block_hash: string;
  status: "verified" | "unverified" | "failed";
  translated_md?: string;
  unverified_reason?: string;
}

export interface TranslationResponse {
  provider_model: string;
  degraded_reason?: string;
  results: TranslationResult[];
}

/** No AbortSignal: dispatched batches finish and populate the Controller cache,
 * even if the reader scrolls away or switches documents. */
export async function translateDocBlocks(
  blocks: readonly TranslationBlock[],
  target_lang = "zh-CN",
): Promise<TranslationResponse> {
  const response = await apiFetch("/api/doc-translation/blocks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_lang, blocks }),
  });
  if (!response.ok) throw new Error(`Translation unavailable (${response.status})`);
  return response.json() as Promise<TranslationResponse>;
}

export interface TranslationCacheClearResult {
  deleted_rows: number;
  stats: { total_rows: number; total_bytes: number } | null;
}

export async function clearDocTranslationCache(
  routeHash?: string,
): Promise<TranslationCacheClearResult> {
  const suffix =
    routeHash === undefined ? "" : `?${new URLSearchParams({ route_hash: routeHash })}`;
  const response = await apiFetch(`/api/doc-translation/cache${suffix}`, { method: "DELETE" });
  if (!response.ok) throw new Error(`Translation cache unavailable (${response.status})`);
  return response.json() as Promise<TranslationCacheClearResult>;
}
