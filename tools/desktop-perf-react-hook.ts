/** Lab-only React 19 Fiber diagnostics. Install before importing the fixture.
 * Counts committed work, not speculative/aborted renders. Never enable during
 * timing or CPU sampling: walking the tree itself is nontrivial work.
 */
export const reactHookScript = `
(() => {
  let enabled = false, previous = new WeakSet(), counts;
  const bump = (map, key) => map[key] = (map[key] || 0) + 1;
  const reset = () => ({ commits: 0, renders: {}, contextConsumers: {}, changedProviders: {} });
  globalThis.__reactCounts = {
    start() { counts = reset(); enabled = true; },
    reset() { if (enabled) counts = reset(); },
    stop() { enabled = false; return counts; },
  };
  const nameOf = fiber => {
    const t = fiber.type;
    return t?.displayName || t?.name || t?.render?.displayName || t?.render?.name || t?.type?.name || "anonymous";
  };
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject() { return 1; },
    onCommitFiberRoot(_id, root) {
      if (!enabled) return;
      counts.commits++;
      const visited = new WeakSet(), stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        visited.add(f);
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
        if (previous.has(f)) continue;
        if (f.tag === 10 && f.alternate && !Object.is(f.memoizedProps?.value, f.alternate.memoizedProps?.value))
          bump(counts.changedProviders, nameOf(f));
        if (![0,1,11,14,15,16].includes(f.tag) || !(f.flags & 1)) continue;
        const name = nameOf(f);
        bump(counts.renders, name);
        let dep = f.dependencies?.firstContext, old = f.alternate?.dependencies?.firstContext;
        while (dep && old) {
          if (dep.context === old.context && !Object.is(dep.memoizedValue, old.memoizedValue)) {
            bump(counts.contextConsumers, name);
            break;
          }
          dep = dep.next; old = old.next;
        }
      }
      previous = visited;
    },
    onCommitFiberUnmount() {},
  };
})()
`;
