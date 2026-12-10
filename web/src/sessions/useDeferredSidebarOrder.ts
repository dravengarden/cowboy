import { useLayoutEffect, useRef, useState } from "react";
import type { SessionTreeRow } from "../sessionTree";

/** Only defer a permutation of the same tree. Structural changes (fold,
 * insert/delete, reparent) must remain canonical and cannot be painted as an
 * invalid flat tree. Row facts always come from the newest snapshot. */
export function deferSidebarOrder(
  previous: string[],
  incoming: string[],
  interacting: boolean,
): string[] {
  if (!interacting || previous.length !== incoming.length) return incoming;
  const keys = new Set(incoming);
  return previous.every((key) => keys.has(key)) ? previous : incoming;
}

function parent(row: SessionTreeRow): string | null {
  if (row.kind === "folder") return row.folder.parent;
  if (row.kind === "session-child" || row.kind === "session-child-overflow") return row.parentId;
  return row.folder;
}

function sameTopology(a: SessionTreeRow | undefined, b: SessionTreeRow | undefined): boolean {
  return !!a && !!b && a.kind === b.kind && a.depth === b.depth && parent(a) === parent(b);
}

/** No row state, geometry reads or work on pointermove. Only release a
 * pending permutation when all interaction owners have left the list. */
export function useDeferredSidebarOrder(
  incoming: string[],
  rows: ReadonlyMap<string, SessionTreeRow>,
  listRef: React.RefObject<HTMLUListElement | null>,
) {
  const committed = useRef({ order: incoming, rows });
  const deferred = useRef(false);
  const explicit = useRef<string[] | null>(null);
  const interaction = useRef({ hovered: false, pressed: false, scrolling: false, focused: false });
  const [, retry] = useState(0);
  const engaged = () => Object.values(interaction.current).some(Boolean);
  const previous = committed.current;
  const changed =
    incoming.length !== previous.order.length ||
    incoming.some((key, index) => key !== previous.order[index]);
  const interacting = changed && engaged();
  const sameTree =
    interacting && incoming.every((key) => sameTopology(rows.get(key), previous.rows.get(key)));
  const requested = explicit.current;
  const explicitMatch =
    requested?.length === incoming.length &&
    requested.every((key, index) => incoming[index] === key);
  const order = !changed
    ? previous.order
    : deferSidebarOrder(previous.order, incoming, sameTree && !explicitMatch);

  useLayoutEffect(() => {
    committed.current = { order, rows };
    deferred.current = changed && order === previous.order;
    if (changed) explicit.current = null;
  });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const release = () => {
      if (deferred.current && !engaged()) retry((n) => n + 1);
    };
    const enter = () => {
      interaction.current.hovered = true;
    };
    const leave = () => {
      interaction.current.hovered = false;
      release();
    };
    const down = () => {
      interaction.current.pressed = true;
    };
    const up = () => {
      interaction.current.pressed = false;
      // The sortable's pointerup handler commits the explicit drop first.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(release);
    };
    const scroll = () => {
      interaction.current.scrolling = true;
      clearTimeout(timer);
      timer = setTimeout(() => {
        interaction.current.scrolling = false;
        release();
      }, 120);
    };
    const focus = () => {
      interaction.current.focused = true;
    };
    const blur = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) return;
      interaction.current.focused = false;
      release();
    };
    interaction.current.focused = list.contains(document.activeElement);
    list.addEventListener("pointerenter", enter);
    list.addEventListener("pointerleave", leave);
    list.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    list.addEventListener("wheel", scroll, { passive: true });
    list.addEventListener("scroll", scroll, { passive: true });
    list.addEventListener("focusin", focus);
    list.addEventListener("focusout", blur);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      list.removeEventListener("pointerenter", enter);
      list.removeEventListener("pointerleave", leave);
      list.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      list.removeEventListener("wheel", scroll);
      list.removeEventListener("scroll", scroll);
      list.removeEventListener("focusin", focus);
      list.removeEventListener("focusout", blur);
    };
  }, [listRef]);
  return {
    order,
    allowExplicitOrder: (requested: string[]) => {
      explicit.current = requested.some((key, index) => order[index] !== key) ? requested : null;
    },
  };
}
