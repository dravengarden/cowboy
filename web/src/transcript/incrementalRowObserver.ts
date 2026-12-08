/** Keep existing observations alive when history mounts or recycles rows. */
export function createIncrementalRowObserver(observer: ResizeObserver, options?: ResizeObserverOptions) {
  const nodes = new Set<Element>();
  return {
    sync(next: Iterable<Element>) {
      const current = new Set(next);
      for (const node of nodes) {
        if (!current.has(node)) {
          observer.unobserve(node);
          nodes.delete(node);
        }
      }
      for (const node of current) {
        if (!nodes.has(node)) {
          observer.observe(node, options);
          nodes.add(node);
        }
      }
    },
    disconnect() {
      observer.disconnect();
      nodes.clear();
    },
  };
}
