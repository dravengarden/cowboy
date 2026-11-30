// Review hosts render scenes in `sandbox="allow-scripts"` srcdoc frames, an
// opaque origin where reading `localStorage` or `sessionStorage` throws.
// Several app modules read settings at import (draftStore, vim and theme
// settings). Import this module first in a scene: it installs in-memory
// storage when the real one is unavailable, so the same build runs
// standalone and framed.

class MemoryStorage implements Storage {
  readonly #items = new Map<string, string>();
  get length(): number {
    return this.#items.size;
  }
  clear(): void {
    this.#items.clear();
  }
  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.#items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.#items.delete(key);
  }
  setItem(key: string, value: string): void {
    this.#items.set(key, String(value));
  }
}

for (const name of ["localStorage", "sessionStorage"] as const) {
  let usable = false;
  try {
    usable = globalThis[name] !== undefined;
  } catch {
    usable = false;
  }
  if (!usable) {
    Object.defineProperty(globalThis, name, { value: new MemoryStorage(), configurable: true });
  }
}

export {};
