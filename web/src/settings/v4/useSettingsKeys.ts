import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { layerAbove } from "../../desktop/commands/desktopKeyOwnership";
import { modalHandlerShouldSkip, isModalEditableTarget } from "../../desktop/commands/modalGuard";
import { isBareEscape } from "../../ui/primitives";
import {
  matchingSettingsSections,
  nextSettingsMatch,
  nextSettingsValueIndex,
} from "./settingsSearch";

const ROW = "[data-settings-row]";
const CONTROL =
  "button, a[href], input:not([type='hidden']), textarea, select, [role='combobox'], [tabindex='0']";
const CHOICE = "[data-settings-choice], [data-settings-select-trigger]";

/** Hidden/collapsed menu options and disabled controls never receive the cursor. */
function reachable(node: HTMLElement): boolean {
  return (
    Boolean(node.getClientRects().length) &&
    !node.matches(":disabled, [aria-disabled='true']") &&
    !node.closest("[hidden], [inert], [aria-hidden='true']")
  );
}

function rowControls(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>(CHOICE)].filter(reachable);
}

/**
 * A settings row is one motion stop, even when it has several choices.
 * Existing embedded production panels also contribute their native controls
 * (and their existing data-settings-row groups) in DOM order.
 */
function navigationRows(body: HTMLElement): HTMLElement[] {
  return [...body.querySelectorAll<HTMLElement>(`${ROW}, ${CONTROL}`)].filter((node) => {
    if (!reachable(node) || node.hasAttribute("data-settings-reset")) return false;
    return node.matches(ROW) || !node.closest(ROW);
  });
}

function focusRow(row: HTMLElement | undefined | null) {
  if (!row) return;
  if (row.matches(ROW) && !row.matches(CONTROL) && !row.hasAttribute("tabindex")) row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function searchRows(body: HTMLElement): HTMLElement[] {
  return [...body.querySelectorAll<HTMLElement>("[data-settings-shortcut]")].filter(reachable);
}

function currentRow(body: HTMLElement, active: HTMLElement | null): HTMLElement | null {
  if (!active || !body.contains(active)) return null;
  return active.closest<HTMLElement>(ROW) ?? (active.matches(CONTROL) ? active : null);
}

function moveRow(
  body: HTMLElement,
  active: HTMLElement | null,
  direction: -1 | 1 | "first" | "last",
) {
  const rows = navigationRows(body);
  const index = rows.indexOf(currentRow(body, active)!);
  const next =
    direction === "first"
      ? 0
      : direction === "last"
        ? rows.length - 1
        : index < 0
          ? direction === 1
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, index + direction));
  focusRow(rows[next]);
}

/** Step the *selected* value, never a stale DOM-focus position. Menu choices
 * use the same click callbacks as the pointer; a native select uses change. */
function stepValue(row: HTMLElement, direction: -1 | 1): boolean {
  if (row.hasAttribute("data-settings-card-toggle")) {
    const expanded = row.getAttribute("aria-expanded") === "true";
    if (expanded !== (direction === 1)) row.click();
    else if (expanded && direction === 1) {
      const body = row
        .closest("[data-settings-card]")
        ?.querySelector<HTMLElement>("[data-settings-card-body]");
      if (body) focusRow(navigationRows(body)[0]);
    }
    return true;
  }
  const select = row.querySelector<HTMLSelectElement>("select[data-settings-choice]");
  if (select && !select.disabled && select.options.length) {
    const index = nextSettingsValueIndex(select.selectedIndex, select.options.length, direction);
    if (index !== select.selectedIndex) {
      select.selectedIndex = index;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  }
  const trigger = row.querySelector<HTMLElement>("[data-settings-select-trigger]");
  const menu = trigger && document.getElementById(trigger.getAttribute("aria-controls") ?? "");
  const options = (
    menu ? [...menu.querySelectorAll<HTMLElement>("[data-settings-choice]")] : rowControls(row)
  ).filter(
    (node) =>
      node.hasAttribute("aria-pressed") && !node.matches(":disabled, [aria-disabled='true']"),
  );
  if (options.length) {
    const current = options.findIndex((node) => node.getAttribute("aria-pressed") === "true");
    const cyclic = !!row.querySelector("[data-settings-segments]");
    const next = nextSettingsValueIndex(current, options.length, direction, cyclic);
    if (next !== current || options.length === 1) options[next]?.click();
    return true;
  }
  if (row.matches("input[type='checkbox'], [role='switch'], [role='checkbox']") && reachable(row)) {
    row.click();
    return true;
  }
  const choices = row.matches(ROW)
    ? [...row.querySelectorAll<HTMLElement>(CONTROL)].filter(
        (node) => reachable(node) && !node.hasAttribute("data-settings-reset"),
      )
    : [];
  if (choices.length > 1) {
    const current = choices.indexOf(document.activeElement as HTMLElement);
    focusRow(choices[Math.max(0, Math.min(choices.length - 1, current + direction))]);
    return true;
  }
  return false;
}

function activateRow(row: HTMLElement): boolean {
  if (row.matches(CONTROL) && !row.hasAttribute("data-settings-value")) {
    if (isModalEditableTarget(row)) row.focus();
    else row.click();
    return true;
  }
  const controls = rowControls(row);
  const options = controls.filter((node) => node.hasAttribute("aria-pressed"));
  if (options.length) return stepValue(row, 1);
  const target =
    controls[0] ??
    [...row.querySelectorAll<HTMLElement>(CONTROL)].find(
      (node) => reachable(node) && !node.hasAttribute("data-settings-reset"),
    );
  if (!target) return false;
  target.focus();
  if (target instanceof HTMLSelectElement) {
    // Native select pickers need a trusted gesture. Focus is still the
    // correct fallback on engines that do not expose showPicker().
    try {
      target.showPicker?.();
    } catch {
      /* the engine owns its picker */
    }
  } else if (!isModalEditableTarget(target)) target.click();
  return true;
}

/** Escape and h return to the closest expanded disclosure from its body. */
function closeDisclosure(active: HTMLElement | null): boolean {
  const card = active?.closest("[data-settings-card]");
  const toggle = card?.querySelector<HTMLElement>(
    "[data-settings-card-toggle][aria-expanded='true']",
  );
  if (!toggle) return false;
  toggle.click();
  focusRow(toggle);
  return true;
}

type SettingsKeys = {
  root: RefObject<HTMLDivElement | null>;
  scroll: RefObject<HTMLDivElement | null>;
  search: RefObject<HTMLInputElement | null>;
  help: boolean;
  setHelp: (value: boolean) => void;
  query: string;
  setQuery: (value: string) => void;
  section: number;
  setSection: (value: number) => void;
  localOwner: boolean;
  onClose: () => void;
};

/** One component-owned keyboard scope; it always yields to a dialog or menu above Settings. */
export function useSettingsKeys(props: SettingsKeys) {
  const latest = useRef(props);
  latest.current = props;
  const pendingFocus = useRef<"first" | "last" | null>(null);
  const pendingG = useRef(0);

  useLayoutEffect(() => {
    const edge = pendingFocus.current;
    pendingFocus.current = null;
    if (edge && props.scroll.current) {
      const matches = searchRows(props.scroll.current);
      focusRow(edge === "first" ? matches[0] : matches.at(-1));
    }
  }, [props.section, props.query, props.scroll]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const {
        root,
        scroll,
        search,
        help,
        setHelp,
        query,
        setQuery,
        section,
        setSection,
        localOwner,
        onClose,
      } = latest.current;
      const own = root.current;
      const body = scroll.current;
      if (
        !own ||
        !body ||
        event.defaultPrevented ||
        // ModalLayer itself counts as a popup in the legacy guard. Permit our
        // own layer but not any exclusive descendant or a sibling above it.
        modalHandlerShouldSkip(event, own, { allowEditable: true, allowPopup: true }) ||
        layerAbove(own)
      )
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const row = currentRow(body, active);
      const lower = event.key.toLowerCase();
      const wasG = pendingG.current;
      pendingG.current = 0;
      let handled = true;

      if (lower === "escape") {
        if (!isBareEscape(event)) return;
        if (help) {
          setHelp(false);
          own.focus({ preventScroll: true });
        } else if (active === search.current) {
          setQuery("");
          own.focus({ preventScroll: true });
        } else if (isModalEditableTarget(active)) {
          if (row && row !== active && row.matches(ROW)) focusRow(row);
          else own.focus({ preventScroll: true });
        } else if (query) setQuery("");
        else if (!closeDisclosure(active)) onClose();
      } else if (help) {
        if (lower === "?") setHelp(false);
        else return;
      } else if (isModalEditableTarget(active)) {
        if (event.key !== "Enter" || active !== search.current || event.repeat) return;
        moveRow(body, null, "first");
        if (document.activeElement === active) own.focus({ preventScroll: true });
      } else if (/^[1-8]$/.test(lower) || lower === "[" || lower === "]") {
        setQuery("");
        const next = /^[1-8]$/.test(lower)
          ? Number(lower) - 1
          : (section + (lower === "]" ? 1 : 7)) % 8;
        setSection(next);
        own.focus({ preventScroll: true });
      } else if (lower === "/") {
        search.current?.focus();
        search.current?.select();
      } else if (lower === "?") setHelp(true);
      else if (lower === "j" || lower === "k" || lower === "arrowdown" || lower === "arrowup") {
        moveRow(body, active, lower === "j" || lower === "arrowdown" ? 1 : -1);
      } else if (event.key === "G" || lower === "end") moveRow(body, active, "last");
      else if (lower === "g" || lower === "home") {
        if (lower === "home" || (wasG && event.timeStamp - wasG < 1000))
          moveRow(body, active, "first");
        else if (!event.repeat) pendingG.current = event.timeStamp;
      } else if (lower === "n" && query) {
        const direction = event.shiftKey ? -1 : 1;
        const rows = searchRows(body);
        const index = rows.indexOf(row!);
        const next = rows[index + direction];
        if (next) focusRow(next);
        else if (index < 0) focusRow(direction === 1 ? rows[0] : rows.at(-1));
        else {
          const nextSection = nextSettingsMatch(
            matchingSettingsSections(query, localOwner),
            section,
            direction,
          );
          if (nextSection === section) focusRow(direction === 1 ? rows[0] : rows.at(-1));
          else {
            pendingFocus.current = direction === 1 ? "first" : "last";
            setSection(nextSection);
          }
        }
      } else if (
        (lower === "h" || lower === "l" || lower === "arrowleft" || lower === "arrowright") &&
        row
      ) {
        if (event.repeat && row.hasAttribute("data-settings-card-toggle")) return;
        const direction = lower === "h" || lower === "arrowleft" ? -1 : 1;
        handled = stepValue(row, direction) || (direction === -1 && closeDisclosure(active));
      } else if (
        lower === "enter" &&
        row &&
        active === row &&
        row.matches(`${ROW},input[type='checkbox'],[role='switch'],[role='checkbox']`)
      ) {
        if (!event.repeat) handled = activateRow(row);
      } else if (lower === "u" && row) {
        if (!event.repeat) row.querySelector<HTMLElement>("[data-settings-reset]")?.click();
      } else if (/^[a-z]$/.test(lower)) {
        const target = body.querySelector<HTMLElement>(`[data-settings-shortcut="${lower}"]`);
        if (!target || !reachable(target)) return;
        focusRow(target);
        if (!event.repeat && target.hasAttribute("data-settings-card-toggle")) target.click();
      } else handled = false;

      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, []);
}
