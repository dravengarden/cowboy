/** Disposable display data, never an owner of authored or durable bytes.
 * Bound both entry count and retained text (UTF-16 bytes, not a heap estimate).
 * A fresh calculation is always valid even when it is too large to memoize. */
export class BoundedTextMemo<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private bytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxTextBytes: number,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, valueTextBytes = 0): void {
    this.delete(key);
    const bytes = key.length * 2 + valueTextBytes;
    if (bytes > this.maxTextBytes) return;
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    this.trim();
  }

  /** Async calculation finished. Only reweight its own still-resident entry;
   * never restore an evicted value or disturb a replacement. Completion is
   * not a new user visit and does not change recency. */
  reweight(key: string, value: T, valueTextBytes: number): void {
    const entry = this.entries.get(key);
    if (!entry || entry.value !== value) return;
    const bytes = key.length * 2 + valueTextBytes;
    if (bytes > this.maxTextBytes) {
      this.delete(key);
      return;
    }
    this.bytes += bytes - entry.bytes;
    entry.bytes = bytes;
    this.trim();
  }

  private delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.bytes -= entry.bytes;
    this.entries.delete(key);
  }

  private trim(): void {
    while (this.entries.size > this.maxEntries || this.bytes > this.maxTextBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }
}
