import type { UiTelemetryClient, SignalDataset } from "./uiTelemetry";
import type { BoundSpool } from "./uiSignalSpool";
import { SIGNAL_SPOOL_EPOCH_KEY, type SignalPageFence } from "./uiSignalFence";
import { productSyncPrincipal } from "./productSyncIdentity";
import { productSessionSignal, ProductSessionEndEvent } from "./productSessionEnd";
import { PRODUCT_AUTH_SESSION_EVENT, PRODUCT_AUTH_VERIFIED_EVENT } from "./productAuthEvents";
import { discardSignal } from "./discardSignal";

interface SignalDatasetPort {
  readonly signal: AbortSignal;
  adoptedDataset(): { user_id: string; dataset_id: string } | undefined;
}
interface SignalDatasetRead {
  principal(): string | undefined;
  lifetime: AbortSignal;
  database(): Promise<SignalDatasetPort>;
}
export async function resolveProductSignalDataset(
  ports: SignalDatasetRead = {
    principal: productSyncPrincipal,
    lifetime: productSessionSignal(),
    database: async () => (await import("./productSyncDatabase")).productSyncDatabase,
  },
): Promise<SignalDataset | null> {
  const owner = ports.principal();
  if (!owner || ports.lifetime.aborted) return null;
  const database = await ports.database();
  const dataset = database.adoptedDataset();
  if (
    !dataset ||
    dataset.user_id !== owner ||
    ports.principal() !== owner ||
    ports.lifetime.aborted ||
    database.signal.aborted
  )
    return null;
  return { id: dataset.dataset_id, signal: database.signal };
}

export async function openProductSpool(
  expected: string | undefined,
  fence: SignalPageFence,
): Promise<BoundSpool | null> {
  if (
    !fence.epoch ||
    !fence.current() ||
    !globalThis.navigator?.locks ||
    !expected ||
    productSessionSignal().aborted
  )
    return null;
  const owner = productSyncPrincipal();
  if (!owner) return null;
  const { productSyncDatabase } = await import("./productSyncDatabase");
  const dataset = productSyncDatabase.adoptedDataset();
  if (
    !dataset ||
    dataset.dataset_id !== expected ||
    dataset.user_id !== owner ||
    productSyncPrincipal() !== owner ||
    productSessionSignal().aborted ||
    productSyncDatabase.signal.aborted ||
    !fence.current()
  )
    return null;
  return {
    key: `cowboy:signals:${expected}`,
    cache: productSyncDatabase.cache({ kind: "service", state: "signal-spool" }, { strict: true }),
  };
}

export async function clearProductSignalSpool(
  epoch: string | undefined,
  replacement: string | undefined,
): Promise<void> {
  const { productSyncDatabase } = await import("./productSyncDatabase");
  await productSyncDatabase.sealSignalSpool(epoch, replacement);
}

function verifiedPrincipal(event: Event): string | undefined {
  const detail: unknown = (event as CustomEvent).detail;
  if (!detail || typeof detail !== "object") return undefined;
  const owner = (detail as { user_id?: unknown }).user_id;
  return typeof owner === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(owner) ? owner : undefined;
}

export function installSignalLifecycle(client: UiTelemetryClient, fence: SignalPageFence): void {
  if (typeof globalThis.window === "undefined") return;
  const sealPeer = () => {
    client.sealFromPeer().catch((error) => discardSignal("shutdown", error));
  };
  if (productSessionSignal().aborted) {
    sealPeer();
    return;
  }
  let channel: BroadcastChannel | undefined;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("cowboy:signal-spool-lifetime");
      channel.addEventListener("message", (event) => {
        if (event.data === "sign-out") sealPeer();
      });
    }
  } catch (error) {
    discardSignal("expected_absence", error);
  }
  globalThis.addEventListener("storage", (event) => {
    if ((event as StorageEvent).key === SIGNAL_SPOOL_EPOCH_KEY && !fence.current()) sealPeer();
  });
  client.start();
  globalThis.addEventListener("cowboy:product-sign-out", (event) => {
    const cleanup = client.sealAndClear();
    try {
      channel?.postMessage("sign-out");
    } catch (error) {
      discardSignal("shutdown", error);
    }
    if (event instanceof ProductSessionEndEvent) event.waitUntil(cleanup);
    else cleanup.catch((error) => discardSignal("shutdown", error));
  });
  globalThis.addEventListener("online", () => client.reconnect());
  // A cookie-change notification is not an authenticated identity. Only a
  // fresh server-backed session/status observation can release a paused batch.
  const authenticated = (event: Event) => {
    client.restorePagehideLoss();
    client.resumeAuthenticated(verifiedPrincipal(event));
  };
  globalThis.addEventListener(PRODUCT_AUTH_SESSION_EVENT, authenticated);
  globalThis.addEventListener(PRODUCT_AUTH_VERIFIED_EVENT, authenticated);
  globalThis.addEventListener("pagehide", (event) => {
    const leaving = !(event as PageTransitionEvent).persisted;
    if (leaving && globalThis.navigator?.onLine === false) client.accountPagehide();
    client
      .flush(true)
      .then(() => {
        if (leaving && globalThis.navigator?.onLine === false) client.accountPagehide();
      })
      .catch(() => client.accountPagehide());
  });
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (globalThis.document.visibilityState === "hidden")
      client.flush(true).catch(() => client.accountPagehide());
  });
}
