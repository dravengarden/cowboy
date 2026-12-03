type Row = Record<string, unknown>;

interface Snapshot {
  sequence: number;
  begun: number;
  begunBefore: number;
  ended: number;
  droppedActive: number;
  droppedActiveBefore: number;
  droppedBuffer: number;
  droppedBufferBefore: number;
  pending: number;
  pendingBefore: number;
}

interface Batch {
  snapshot: Snapshot;
  points: Map<string, string>;
  received: number;
}

export interface Coverage {
  observed: number;
  delivered: number;
  droppedActive: number;
  droppedBuffer: number;
  missing: number;
  pending: number;
  gaps: number;
}

export function readDelivery(attrs: Row): { page: string; snapshot: Snapshot } | null {
  if (typeof attrs.page !== "string" || !/^[0-9a-f]{32}$/.test(attrs.page)) return null;
  const snapshot = {
    sequence: Number(attrs.sequence),
    begun: Number(attrs.begun),
    begunBefore: Number(attrs.begun_before),
    ended: Number(attrs.ended),
    droppedActive: Number(attrs.dropped_active),
    droppedActiveBefore: Number(attrs.dropped_active_before),
    droppedBuffer: Number(attrs.dropped_buffer),
    droppedBufferBefore: Number(attrs.dropped_buffer_before),
    pending: Number(attrs.pending),
    pendingBefore: Number(attrs.pending_before),
  };
  if (
    !Object.values(snapshot).every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e6) ||
    snapshot.sequence === 0 ||
    snapshot.begun < snapshot.begunBefore ||
    snapshot.ended + snapshot.droppedActive > snapshot.begun ||
    snapshot.droppedBuffer > snapshot.ended ||
    snapshot.droppedActiveBefore > snapshot.droppedActive ||
    snapshot.droppedBufferBefore > snapshot.droppedBuffer ||
    snapshot.pending > 64 ||
    snapshot.pendingBefore > 64
  )
    return null;
  return { page: attrs.page, snapshot };
}

export class DeliveryCoverage {
  readonly pages = new Map<string, Map<number, Batch>>();
  invalid = false;

  /** A retry after a Controller restart can appear twice in retained evidence.
   * Count it once and suppress percentiles if a sequence has conflicting data. */
  add(
    delivery: NonNullable<ReturnType<typeof readDelivery>>,
    point: string,
    counts: number[],
    end: boolean,
  ): boolean {
    const { page, snapshot } = delivery;
    const sequences = this.pages.get(page) ?? new Map<number, Batch>();
    if (!this.pages.has(page)) this.pages.set(page, sequences);
    let batch = sequences.get(snapshot.sequence);
    if (!batch) {
      batch = { snapshot, points: new Map(), received: 0 };
      sequences.set(snapshot.sequence, batch);
    } else if (JSON.stringify(batch.snapshot) !== JSON.stringify(snapshot)) {
      this.invalid = true;
      return false;
    }
    const encoded = counts.join(",");
    const previous = batch.points.get(point);
    if (previous !== undefined) {
      if (previous !== encoded) this.invalid = true;
      return false;
    }
    batch.points.set(point, encoded);
    if (end) batch.received += counts.reduce((sum, count) => sum + count, 0);
    return true;
  }

  summarize(): Coverage | undefined {
    if (this.pages.size === 0 || this.invalid) return undefined;
    const total: Coverage = {
      observed: 0,
      delivered: 0,
      droppedActive: 0,
      droppedBuffer: 0,
      missing: 0,
      pending: 0,
      gaps: 0,
    };
    for (const sequences of this.pages.values()) {
      const batches = [...sequences.values()].sort(
        (a, b) => a.snapshot.sequence - b.snapshot.sequence,
      );
      const first = batches[0]!.snapshot;
      const last = batches.at(-1)!.snapshot;
      const observed = last.begun - first.begunBefore + first.pendingBefore;
      const delivered = batches.reduce((sum, batch) => sum + batch.received, 0);
      const active = last.droppedActive - first.droppedActiveBefore;
      const buffer = last.droppedBuffer - first.droppedBufferBefore;
      const missing = observed - delivered - active - buffer - last.pending;
      if (active < 0 || buffer < 0 || missing < 0) return undefined;
      total.observed += observed;
      total.delivered += delivered;
      total.droppedActive += active;
      total.droppedBuffer += buffer;
      total.pending += last.pending;
      total.missing += missing;
      total.gaps += last.sequence - first.sequence + 1 - batches.length;
    }
    return total;
  }
}
