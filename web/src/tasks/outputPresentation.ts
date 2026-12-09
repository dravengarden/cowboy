/** Coalesce source updates without dropping any bytes from the accumulated
 * output. The clock is injected so paint-rate and cancellation are testable. */
export function createOutputPublisher<T, Timer>(
  initial: T,
  publish: (value: T) => void,
  interval: number,
  timing: {
    start: (callback: () => void, delay: number) => Timer;
    cancel: (timer: Timer) => void;
  },
) {
  let latest = initial;
  let timer: Timer | undefined;
  let closed = false;
  return {
    update(change: (value: T) => T): void {
      if (closed) return;
      latest = change(latest);
      if (!interval) publish(latest);
      else if (timer === undefined) {
        timer = timing.start(() => {
          timer = undefined;
          if (!closed) publish(latest);
        }, interval);
      }
    },
    close(): void {
      closed = true;
      if (timer !== undefined) timing.cancel(timer);
      timer = undefined;
    },
  };
}

export function outputAtTail(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= 4;
}
