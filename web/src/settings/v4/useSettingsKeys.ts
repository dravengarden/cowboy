import { useEffect, type RefObject } from "react";
import { modalHandlerShouldSkip, isModalEditableTarget } from "../../desktop/commands/modalGuard";
import { matchingSettingsSections, nextSettingsMatch } from "./settingsSearch";

const CONTROL =
  "button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex='0']";

export function useSettingsKeys({
  root,
  scroll,
  search,
  help,
  setHelp,
  query,
  setQuery,
  section,
  setSection,
  onClose,
}: {
  root: RefObject<HTMLDivElement | null>;
  scroll: RefObject<HTMLDivElement | null>;
  search: RefObject<HTMLInputElement | null>;
  help: boolean;
  setHelp: (value: boolean) => void;
  query: string;
  setQuery: (value: string) => void;
  section: number;
  setSection: (value: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        !root.current ||
        event.defaultPrevented ||
        modalHandlerShouldSkip(event, root.current, { allowEditable: true })
      )
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const active = document.activeElement as HTMLElement | null;
      const row = active?.closest<HTMLElement>("[data-settings-row]");
      const body = scroll.current;
      if (key === "escape") {
        if (isModalEditableTarget(active)) {
          active?.blur();
          root.current?.focus();
        } else if (help) setHelp(false);
        else if (query) setQuery("");
        else {
          const toggle = active
            ?.closest("[data-settings-card]")
            ?.querySelector<HTMLElement>("[data-settings-card-toggle][aria-expanded='true']");
          if (toggle) {
            toggle.click();
            toggle.focus();
          } else onClose();
        }
      } else if (isModalEditableTarget(active)) return;
      else if (/^[1-8]$/.test(key)) {
        setQuery("");
        setSection(Number(key) - 1);
        root.current?.focus();
      } else if (key === "/") search.current?.focus();
      else if (key === "n" && query)
        setSection(
          nextSettingsMatch(matchingSettingsSections(query), section, event.shiftKey ? -1 : 1),
        );
      else if (key === "?") setHelp(!help);
      else if (key === "u" && row) row.querySelector<HTMLElement>("[data-settings-reset]")?.click();
      else if (
        key === "h" &&
        !row &&
        active?.hasAttribute("data-settings-card-toggle") &&
        active.getAttribute("aria-expanded") === "true"
      )
        active.click();
      else if (body && ["j", "k", "h", "l"].includes(key)) {
        if ((key === "j" || key === "k") && row) {
          const rows = [...body.querySelectorAll<HTMLElement>("[data-settings-row]")];
          const next =
            rows[
              Math.max(0, Math.min(rows.length - 1, rows.indexOf(row) + (key === "j" ? 1 : -1)))
            ];
          next
            ?.querySelector<HTMLElement>("[aria-pressed='true'], [data-settings-choice]")
            ?.focus();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const scope = (key === "h" || key === "l") && row ? row : body;
        const nodes = [...scope.querySelectorAll<HTMLElement>(CONTROL)].filter(
          (n) => n.getClientRects().length && !n.hasAttribute("data-settings-reset"),
        );
        const delta = key === "j" || key === "l" ? 1 : -1;
        const next = nodes[Math.max(0, Math.min(nodes.length - 1, nodes.indexOf(active!) + delta))];
        next?.focus();
        if (row && (key === "h" || key === "l") && next?.hasAttribute("aria-pressed")) next.click();
      } else if (body && /^[a-z]$/.test(key)) {
        const target = body.querySelector<HTMLElement>(`[data-settings-shortcut="${key}"]`);
        if (!target) return;
        if (target.hasAttribute("data-settings-card-toggle")) {
          target.click();
          target.focus();
        } else target.querySelector<HTMLElement>("[data-settings-choice]")?.focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [help, query, section, onClose, root, scroll, search, setHelp, setQuery, setSection]);
}
