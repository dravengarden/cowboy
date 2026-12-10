import type { FocusEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { isMac } from "../../platform";
import { desktopImeOwnsKey, shortcutKey } from "../commands/imeShortcut";
import { physicalCommandKey } from "../commands/keyIntent";
import { isBareKey, isEditableTarget, isKeyOwnedElsewhere } from "../commands/desktopKeyOwnership";
import { keepWidgetFieldInOwnRegion } from "../commands/widgetFormKeys";
import type { DesktopApprovalDockChoice } from "../DesktopApprovalDockView";
import { approvalChoicePaths, ATTENTION_PATHS, localApprovalChoiceIndex } from "./approvalKeys";
import type { ApprovalRisk } from "./approvalRisk";
import { type ApprovalBinding, useApprovalCommands } from "./useApprovalCommands";

export interface ApprovalCardControls {
  promptKey: string;
  choices: readonly DesktopApprovalDockChoice[];
  risk: ApprovalRisk;
  busy: boolean;
  hidden: boolean;
  full: boolean;
  commandsActive: boolean;
  localLetters: boolean;
  canCompact: boolean;
  formFields: boolean;
  focusForm: () => void;
  courseIndex?: number | undefined;
  onSendCourse?: ((text: string) => void) | undefined;
}

interface Disclosure {
  expanded: boolean;
  courseOpen: boolean;
}

/** Keyboard/field state is local to the presented incarnation. The actual
 * answer and its receipt live above this view, not in the disclosure state. */
export function useApprovalCardController(options: ApprovalCardControls) {
  const [disclosure, setDisclosure] = useState<Disclosure>({ expanded: false, courseOpen: false });
  const [focused, setFocused] = useState(false);
  const {
    choices,
    busy,
    risk,
    full,
    hidden,
    canCompact,
    formFields,
    focusForm,
    localLetters,
    commandsActive,
    onSendCourse,
  } = options;
  const rowCanExpand = risk === "read" && canCompact && !full;
  const toggle = () => setDisclosure((previous) => ({ ...previous, expanded: !previous.expanded }));
  const closeCourse = () => setDisclosure((previous) => ({ ...previous, courseOpen: false }));
  const choiceRows = [...choices];
  if (onSendCourse)
    choiceRows.splice(options.courseIndex ?? choiceRows.length, 0, {
      id: "change-course",
      label: "Change course",
      kind: "change_course",
      reject: true,
      primary: false,
      run: () => setDisclosure({ expanded: true, courseOpen: true }),
    });
  const paths = approvalChoicePaths(choiceRows);
  const enabled = !busy && !disclosure.courseOpen && !hidden;
  const bindings: ApprovalBinding[] = choiceRows.flatMap((choice, index) => {
    const path = paths[index];
    return path
      ? [
          {
            id: `approval.choice.${path}`,
            title: choice.label,
            path,
            available: enabled && !choice.disabled,
            run: choice.run,
          },
        ]
      : [];
  });
  if (rowCanExpand)
    bindings.push({
      id: "approval.expand",
      title: disclosure.expanded ? "Collapse request" : "Show full request",
      path: ATTENTION_PATHS.expand,
      available: !hidden && !busy && !disclosure.courseOpen,
      run: toggle,
    });
  if (formFields && commandsActive && !localLetters)
    bindings.push({
      id: "approval.form",
      title: "Answer in the form",
      path: ATTENTION_PATHS.form,
      available: enabled,
      run: focusForm,
    });
  const keysLive = useApprovalCommands(
    options.promptKey,
    bindings,
    commandsActive && !localLetters,
  );
  const onLocalKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (
      !localLetters ||
      !enabled ||
      event.defaultPrevented ||
      event.repeat ||
      !isBareKey(event.nativeEvent) ||
      isKeyOwnedElsewhere(event.nativeEvent, { owner: event.currentTarget })
    )
      return;
    const key = physicalCommandKey(event.nativeEvent).toUpperCase();
    const index = localApprovalChoiceIndex(paths, key, formFields);
    const choice = choiceRows[index];
    if (!choice || choice.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    choice.run();
  };
  return {
    choiceRows,
    paths,
    keysLive: localLetters ? focused : keysLive,
    canExpand: rowCanExpand && !disclosure.courseOpen,
    expanded: disclosure.expanded || disclosure.courseOpen,
    courseOpen: disclosure.courseOpen,
    closeCourse,
    toggle,
    onLocalKeyDown,
    focusProps: localLetters
      ? {
          onFocus: (event: FocusEvent<HTMLElement>) => {
            if (event.target instanceof HTMLElement) keepWidgetFieldInOwnRegion(event.target);
            setFocused(!isEditableTarget(event.target));
          },
          onBlur: (event: FocusEvent<HTMLElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
            else setFocused(!isEditableTarget(event.relatedTarget));
          },
        }
      : {},
  };
}

/** A long Provider option may not squeeze the subject or clip an answer.
 * Re-test on width/scale changes and present the full card instead. */
export function useCompactApprovalRow(candidate: boolean, signature: string) {
  const frame = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const subject = useRef<HTMLSpanElement>(null);
  const [tooTight, setTooTight] = useState<{ width: number; signature: string } | null>(null);
  const compact = candidate && tooTight?.signature !== signature;
  useLayoutEffect(() => {
    if (!candidate || !frame.current || typeof ResizeObserver === "undefined") return;
    const element = frame.current;
    const measure = () => {
      if (!row.current) {
        if (tooTight && element.clientWidth > tooTight.width + 24) setTooTight(null);
        return;
      }
      const textEm = Number.parseFloat(getComputedStyle(row.current).fontSize);
      if (
        row.current.scrollWidth > row.current.clientWidth + 1 ||
        (subject.current && subject.current.clientWidth < textEm * 8)
      )
        setTooTight({ width: element.clientWidth, signature });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (row.current) observer.observe(row.current);
    const scale = new MutationObserver(() => {
      setTooTight(null);
      measure();
    });
    scale.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-font-scale"],
    });
    return () => {
      observer.disconnect();
      scale.disconnect();
    };
  }, [candidate, compact, signature, tooTight]);
  return { frame, row, subject, compact };
}

export function courseFieldAction(event: KeyboardEvent): "back" | "send" | null {
  if (desktopImeOwnsKey(event)) return null;
  const key = shortcutKey(event);
  if (
    key === "Escape" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.repeat
  )
    return "back";
  const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return key === "Enter" && modifier && !event.altKey && !event.shiftKey && !event.repeat
    ? "send"
    : null;
}
