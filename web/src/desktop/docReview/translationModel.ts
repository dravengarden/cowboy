import type {
  TranslationBlock,
  TranslationResponse,
  TranslationResult,
} from "../../api/docTranslationApi";
import type { DocumentBlock } from "./blockSegmenter";
import { estimatedTokens } from "./blockSegmenter";

export type TranslationState = { status: "pending" } | TranslationResult;
export type TranslationResults = ReadonlyMap<string, TranslationResult>;

export interface TranslationUnit extends TranslationBlock {
  rowIndex: number;
  /** A logical table row has a smaller viewport priority than its whole table. */
  tableRow?: number;
}
export type VisibleTranslationRows = readonly number[];
export type VisibleTableRows = ReadonlySet<string>;
export const tableRowKey = (block: number, row: number) => `${block}:${row}`;
export const cellId = (block: number, row: number, cell: number) => `b${block}:${row}:${cell}`;
export const blockId = (block: number) => `b${block}`;

export function translationUnits(blocks: readonly DocumentBlock[]): TranslationUnit[] {
  return blocks.flatMap((block) => {
    if (!block.translatable) return [];
    if (block.table) {
      return block.table.flatMap((row, r) =>
        row.cells.flatMap((cell, c) =>
          cell.translatable
            ? [
                {
                  id: cellId(block.index, r, c),
                  block_hash: cell.blockHash,
                  en_markdown: cell.enMarkdown,
                  rowIndex: block.index,
                  tableRow: r,
                },
              ]
            : [],
        ),
      );
    }
    return [
      {
        id: blockId(block.index),
        block_hash: block.blockHash,
        en_markdown: block.enMarkdown,
        rowIndex: block.index,
      },
    ];
  });
}

export function blockTranslation(results: TranslationResults, id: string): TranslationState {
  return results.get(id) ?? { status: "pending" };
}

export function allVerified(
  units: readonly TranslationUnit[],
  results: TranslationResults,
): boolean {
  return units.every((unit) => results.get(unit.id)?.status === "verified");
}

export function blockTranslatedQuote(
  block: DocumentBlock,
  results: TranslationResults,
): string | undefined {
  if (!block.table) return results.get(blockId(block.index))?.translated_md;
  const rows = block.table.map((row, r) =>
    row.cells
      .map((cell, c) => results.get(cellId(block.index, r, c))?.translated_md ?? cell.enMarkdown)
      .join(" | "),
  );
  const anyTranslated = block.table.some((row, r) =>
    row.cells.some((_cell, c) => Boolean(results.get(cellId(block.index, r, c))?.translated_md)),
  );
  return anyTranslated ? rows.join("\n") : undefined;
}

export interface TranslationView {
  results: TranslationResults;
  degradedReason: string | null;
  /** The server's message for the degraded reason, when it sent one. */
  degradedMessage: string | null;
  providerModel: string | null;
}

const failed = (unit: TranslationUnit, reason: string, code?: string): TranslationResult => ({
  id: unit.id,
  block_hash: unit.block_hash,
  status: "failed",
  unverified_reason: reason,
  ...(code ? { failure_code: code } : {}),
});

function verifiedResponse(
  unit: TranslationUnit,
  result: TranslationResult | undefined,
): TranslationResult {
  if (
    !result ||
    result.block_hash !== unit.block_hash ||
    (result.status === "verified" && !result.translated_md?.trim())
  ) {
    return failed(unit, "Missing or mismatched translation");
  }
  return result;
}

/** One active batch per reader. Replace the queued viewport on every scroll;
 * dispatched work is never aborted, even when dispose() drops its UI owner. */
export class TranslationQueue {
  private results = new Map<string, TranslationResult>();
  private queued: TranslationUnit[] = [];
  private inFlight: TranslationUnit[] = [];
  private retries = new Set<string>();
  private visible: VisibleTranslationRows = [];
  private tableRows: VisibleTableRows | undefined;
  private enabled = false;
  private disposed = false;
  private degradedReason: string | null = null;
  private degradedMessage: string | null = null;
  private providerModel: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly units: readonly TranslationUnit[],
    private readonly dispatch: (
      blocks: readonly TranslationBlock[],
    ) => Promise<TranslationResponse>,
    private readonly publish: (view: TranslationView) => void,
  ) {}

  private emit() {
    if (!this.disposed)
      this.publish({
        results: new Map(this.results),
        degradedReason: this.degradedReason,
        degradedMessage: this.degradedMessage,
        providerModel: this.providerModel,
      });
  }

  update(visible: VisibleTranslationRows, enabled: boolean, tableRows?: VisibleTableRows) {
    this.visible = visible;
    this.tableRows = tableRows;
    this.enabled = enabled;
    if (!enabled) this.retries.clear();
    const wanted = new Set(visible);
    const inFlight = new Set(this.inFlight.map((unit) => unit.id));
    this.queued =
      enabled && !this.degradedReason
        ? this.units.filter(
            (unit) =>
              (this.retries.has(unit.id) ||
                (wanted.has(unit.rowIndex) &&
                  (unit.tableRow === undefined ||
                    tableRows === undefined ||
                    tableRows.has(tableRowKey(unit.rowIndex, unit.tableRow))))) &&
              !this.results.has(unit.id) &&
              !inFlight.has(unit.id),
          )
        : [];
    this.queued.sort((a, b) => Number(this.retries.has(b.id)) - Number(this.retries.has(a.id)));
    this.schedule();
  }

  retry(index: number) {
    if (!this.enabled || this.disposed) return;
    this.degradedReason = null;
    this.degradedMessage = null;
    const active = new Set(this.inFlight.map((unit) => unit.id));
    const selected = this.units.filter((unit) => unit.rowIndex === index && !active.has(unit.id));
    for (const unit of selected) {
      this.results.delete(unit.id);
      this.retries.add(unit.id);
    }
    this.update([index, ...this.visible], true, this.tableRows);
    // Explicit retry takes priority over the viewport.
    const ids = new Set(selected.map((unit) => unit.id));
    this.queued = [...selected, ...this.queued.filter((unit) => !ids.has(unit.id))];
    this.emit();
    this.schedule();
  }

  private schedule() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed || this.inFlight.length || !this.queued.length || !this.enabled) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.pump();
    }, 40);
  }

  private takeBatch() {
    const batch: TranslationUnit[] = [];
    let tokens = 0;
    for (const unit of this.queued) {
      const size = Math.max(1, estimatedTokens(unit.en_markdown));
      if (batch.length && (tokens + size > 1500 || batch.length >= 32)) break;
      batch.push(unit);
      tokens += size;
    }
    this.queued.splice(0, batch.length);
    return batch;
  }

  private async pump() {
    if (this.disposed || this.inFlight.length || !this.enabled || this.degradedReason) return;
    const batch = this.takeBatch();
    if (!batch.length) return;
    this.inFlight = batch;
    for (const unit of batch) this.retries.delete(unit.id);
    try {
      const reply = await this.dispatch(
        batch.map(({ rowIndex: _row, tableRow: _tableRow, ...unit }) => unit),
      );
      if (this.disposed) return;
      this.providerModel = reply.provider_model;
      this.degradedReason = reply.degraded_reason || null;
      this.degradedMessage = (this.degradedReason && reply.degraded_message) || null;
      const byId = new Map(reply.results.map((result) => [result.id, result]));
      for (const unit of batch)
        this.results.set(unit.id, verifiedResponse(unit, byId.get(unit.id)));
    } catch (error) {
      if (this.disposed) return;
      const reason = error instanceof Error ? error.message : String(error);
      for (const unit of batch) this.results.set(unit.id, failed(unit, reason, "http"));
    } finally {
      this.inFlight = [];
      if (!this.disposed) {
        this.emit();
        this.update(this.visible, this.enabled, this.tableRows);
      }
    }
  }

  dispose() {
    this.disposed = true;
    this.queued = [];
    if (this.timer !== undefined) clearTimeout(this.timer);
    // In-flight HTTP work is intentionally left alone.
  }
}

/** The reader notice of a degraded route; the server's message (which names
 * the account) wins over the generic text of its closed code. */
export function translationDegradedMessage(reason: string, message?: string | null): string {
  if (message) return message.endsWith(".") ? message : `${message}.`;
  switch (reason) {
    case "sign_in_required":
      return "The Codex translation account must sign in again.";
    case "account_unavailable":
      return "The translation account is unavailable; choose a Codex account in Settings.";
    case "machine_update_required":
      return "No Machine can translate yet; update the Machine and its Codex Plugin.";
    case "machine_unavailable":
      return "The translation Machine is offline.";
    case "machine_not_allowed":
      return "Host policy does not allow Codex on the translation Machine.";
    case "missing_api_key":
      return "No API key configured for the translation provider.";
    case "invalid_api_key":
      return "The translation provider rejected its API key.";
    case "daily_budget_exceeded":
      return "Daily document translation token budget reached.";
    default:
      return reason;
  }
}

/** The short reason shown beside a failed block: the server's reason (which
 * names the account where it applies), else the closed code's text. */
export function translationFailureReason(result: TranslationResult): string {
  const reason = result.unverified_reason?.trim();
  if (reason) return reason.replace(/\.$/, "");
  const code = result.failure_code;
  if (code && code !== "upstream" && code !== "http") {
    return translationDegradedMessage(code).replace(/\.$/, "");
  }
  return "no reason reported";
}
