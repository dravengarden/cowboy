import budgets from "../../../contracts/client-resource-budgets.json";
import type { SurfaceKind } from "../surface/profile";

export const MIB = 1024 * 1024;

/** Logical retained weight for immutable JSON-like product payloads. Account
 * for aliases conservatively and stop on a cycle or an excessively deep tree. */
export function retainedPayloadBytes(value: unknown, maxBytes: number, depth = 0): number {
  if (typeof value === "string") return value.length * 2;
  if (typeof value !== "object" || value === null) return 8;
  if (value instanceof Blob) return value.size;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (depth >= 32) return Number.POSITIVE_INFINITY;
  let bytes = 32;
  // Each key and slot is charged, even for small values.
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    bytes += 16 + key.length * 2;
    if (bytes > maxBytes) return Number.POSITIVE_INFINITY;
    bytes += retainedPayloadBytes((value as Record<string, unknown>)[key], maxBytes - bytes, depth + 1);
    if (bytes > maxBytes) return Number.POSITIVE_INFINITY;
  }
  return bytes;
}

interface RetainedEntry {
  readonly bytes: number;
  evict(): void;
}

const inactiveEntries = new Set<RetainedEntry>();
let inactiveBytes = 0;
let inactiveLimit = budgets.retention.mobile.inactiveMiB * MIB;

function remove(entry: RetainedEntry): void {
  if (inactiveEntries.delete(entry)) inactiveBytes -= entry.bytes;
}

function trimInactive(limit: number): void {
  for (const entry of inactiveEntries) {
    if (inactiveBytes <= limit) break;
    entry.evict();
  }
}

/** The product surface owner supplies the applicable limit before paint. */
export function configureInactivePayloadBudget(surface: SurfaceKind): void {
  const budget = surface === "desktop" ? budgets.retention.desktop : budgets.retention.mobile;
  inactiveLimit = budget.inactiveMiB * MIB;
  trimInactive(inactiveLimit);
}

/** Only put recoverable copies here. Active consumers hold their own owners;
 * evicting this reference does not change a mounted view or any authored data. */
export class RecoverablePayloadCache<T> {
  private readonly entries = new Map<string, RetainedEntry & { value: T }>();

  constructor(private readonly maxEntries: number) {}

  get size(): number {
    return this.entries.size;
  }

  peek(key: string): T | undefined {
    return this.entries.get(key)?.value;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    inactiveEntries.delete(entry);
    inactiveEntries.add(entry);
    return entry.value;
  }

  set(key: string, value: T, payloadBytes?: number): void {
    this.delete(key);
    const overhead = 32 + key.length * 2;
    const bytes = overhead + (payloadBytes ?? retainedPayloadBytes(value, inactiveLimit - overhead));
    if (!Number.isFinite(bytes) || bytes > inactiveLimit) return;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size < this.maxEntries) break;
      this.delete(oldest);
    }
    trimInactive(inactiveLimit - bytes);
    const entry = { bytes, value, evict: () => this.delete(key) };
    this.entries.set(key, entry);
    inactiveEntries.add(entry);
    inactiveBytes += bytes;
  }

  delete(key: string): void {
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    remove(entry);
    this.entries.delete(key);
  }

  keys(): IterableIterator<string> {
    return this.entries.keys();
  }

  clear(): void {
    for (const key of this.entries.keys()) this.delete(key);
  }
}
