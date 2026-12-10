/** A small promise receipt for an already-admitted durable operation. Keep
 * the resolver private to the owner that observes its acknowledgement. */
export interface DeferredReceipt {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

export function deferredReceipt(): DeferredReceipt {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
