import { test } from "bun:test";
import { assertEquals } from "../tools/test-assert.ts";
import htmlReadFixture from "./widget-html-read.fixture.json" with { type: "json" };
import {
  approval,
  approvalMarkdown,
  approvalTapMessage,
  comparison,
  comparisonMarkdown,
  hostileChoice,
  hostileTapMessage,
  progressMarkdown,
  progressPatch,
  progressResendMarkdown,
  statusTable,
  statusTableMarkdown,
  twoQuestions,
} from "./widget-v1.examples.ts";
import {
  type ChoiceNode,
  composeInteractionMessage,
  reduceSettlement,
  effectiveMaxSelected,
  type InputNode,
  interactionSignature,
  LABEL_PATTERN,
  type ListItem,
  type Node,
  WIDGET_HANDLE_PATTERN,
  WIDGET_ID_PATTERN,
  WIDGET_LIMITS,
  METADATA_PATTERN,
  normalizeMetadata,
  type WidgetDocument,
  worstCaseMessageBytes,
  worstCaseRecordBytes,
  worstCaseSnapshotBytes,
  type HtmlReadError,
  type HtmlSourceReadResult,
  type HtmlVersionsReadResult,
  type ReadReply,
} from "./widget-v1.ts";

const encoder = new TextEncoder();
const bytes = (value: unknown): number =>
  encoder.encode(typeof value === "string" ? value : JSON.stringify(value)).length;
/** Unicode scalar values, the unit of every `*Chars` limit. */
const chars = (value: string): number => Array.from(value).length;

function children(node: Node): Node[] {
  switch (node.type) {
    case "stack":
    case "section":
      return node.children;
    case "card":
      return [...node.children, ...(node.actions ?? [])];
    default:
      return [];
  }
}

function countListItems(items: ListItem[]): number {
  let total = 0;
  for (const item of items) total += 1 + countListItems(item.children ?? []);
  return total;
}

/** Walks a document the way both validators must: bounded nodes, depth,
 *  unique ids, one-line printable labels, unique interactive labels,
 *  identifier-shaped unique option values, valid initial values, ids on
 *  every actionable node, the per-type collection limits, the worst-case
 *  message bound and the aggregate rendering budgets. */
function check(document: WidgetDocument): { nodes: number; depth: number; inputs: InputNode[] } {
  const ids = new Set<string>();
  const labels = new Set<string>();
  const groups = new Set<string>();
  const inputs: InputNode[] = [];
  let nodes = 0;
  let deepest = 0;
  let cells = 0;
  let items = 0;
  let images = 0;
  const line = (text: string): void => {
    if (!LABEL_PATTERN.test(text) || text.trim().length === 0) {
      throw new Error("label is not one printable line");
    }
    if (chars(text) > WIDGET_LIMITS.labelChars) throw new Error("label too long");
  };
  const label = (text: string): void => {
    line(text);
    if (labels.has(text)) throw new Error(`duplicate interactive label ${text}`);
    labels.add(text);
  };
  const visit = (node: Node, depth: number): void => {
    nodes += 1;
    deepest = Math.max(deepest, depth);
    if (node.id !== undefined) {
      if (!WIDGET_ID_PATTERN.test(node.id) || ids.has(node.id))
        throw new Error(`bad id ${node.id}`);
      ids.add(node.id);
    }
    if (node.fallback !== undefined && chars(node.fallback) > WIDGET_LIMITS.fallbackChars) {
      throw new Error("fallback too long");
    }
    switch (node.type) {
      case "table":
        if (node.columns.length > WIDGET_LIMITS.tableColumns) throw new Error("too many columns");
        if (node.rows.length > WIDGET_LIMITS.tableRows) throw new Error("too many rows");
        for (const row of node.rows) {
          if (row.length !== node.columns.length) throw new Error("ragged row");
        }
        cells += node.rows.length * node.columns.length;
        break;
      case "kv":
        if (node.items.length > WIDGET_LIMITS.kvItems) throw new Error("too many kv items");
        items += node.items.length;
        break;
      case "list": {
        const count = countListItems(node.items);
        if (count > WIDGET_LIMITS.listItems) throw new Error("too many list items");
        items += count;
        break;
      }
      case "steps":
        if (node.steps.length > WIDGET_LIMITS.steps) throw new Error("too many steps");
        items += node.steps.length;
        break;
      case "text":
        if (chars(node.text) > WIDGET_LIMITS.textChars) throw new Error("text too long");
        break;
      case "choice": {
        inputs.push(node);
        if (node.options.length > WIDGET_LIMITS.options) throw new Error("too many options");
        if (
          node.max_selected !== undefined &&
          (!Number.isInteger(node.max_selected) ||
            node.max_selected < 1 ||
            node.max_selected > WIDGET_LIMITS.maxSelected)
        ) {
          throw new Error("max_selected out of range");
        }
        const limit = effectiveMaxSelected(node);
        items += node.options.length;
        const optionLabels = new Set<string>();
        const optionValues = new Set<string>();
        for (const option of node.options) {
          if (!WIDGET_ID_PATTERN.test(option.value) || optionValues.has(option.value)) {
            throw new Error(`bad option value ${option.value}`);
          }
          optionValues.add(option.value);
          line(option.label);
          if (optionLabels.has(option.label)) throw new Error("duplicate option label");
          optionLabels.add(option.label);
        }
        const initial =
          node.value === undefined ? [] : Array.isArray(node.value) ? node.value : [node.value];
        if (
          initial.length > limit ||
          new Set(initial).size !== initial.length ||
          initial.some((value) => !optionValues.has(value))
        ) {
          throw new Error("invalid initial value");
        }
        label(node.label);
        if (worstCaseMessageBytes(node) > WIDGET_LIMITS.messageBytes) {
          throw new Error("choice message too large");
        }
        if (worstCaseRecordBytes(node) > WIDGET_LIMITS.interactionRecordBytes) {
          throw new Error("choice record too large");
        }
        if (node.group !== undefined) groups.add(node.group);
        break;
      }
      case "button":
        inputs.push(node);
        label(node.label);
        if (node.action.kind === "prompt") {
          if (worstCaseMessageBytes(node) > WIDGET_LIMITS.messageBytes) {
            throw new Error("button message too large");
          }
          if (worstCaseRecordBytes(node) > WIDGET_LIMITS.interactionRecordBytes) {
            throw new Error("button record too large");
          }
        }
        if (node.group !== undefined) groups.add(node.group);
        break;
      case "image":
        images += 1;
        break;
      case "gallery":
        if (node.images.length > WIDGET_LIMITS.galleryImages) throw new Error("gallery too large");
        images += node.images.length;
        break;
      case "card":
        if ((node.actions?.length ?? 0) > WIDGET_LIMITS.cardActions) {
          throw new Error("too many card actions");
        }
        if (node.actions?.length && node.id === undefined)
          throw new Error("card with actions needs an id");
        if (node.actions?.length && node.id !== undefined) groups.add(node.id);
        break;
      default:
        break;
    }
    for (const child of children(node)) visit(child, depth + 1);
  };
  visit(document.root, 1);
  if (nodes > WIDGET_LIMITS.nodes) throw new Error("too many nodes");
  if (deepest > WIDGET_LIMITS.nodeDepth) throw new Error("too deep");
  if (cells > WIDGET_LIMITS.tableCellsPerDocument) throw new Error("too many cells");
  if (items > WIDGET_LIMITS.itemsPerDocument) throw new Error("too many items");
  if (images > WIDGET_LIMITS.imagesPerDocument) throw new Error("too many images");
  if (groups.size > WIDGET_LIMITS.groups) throw new Error("too many groups");
  line(document.title);
  if (chars(document.title) > WIDGET_LIMITS.titleChars) throw new Error("title too long");
  if (document.summary !== undefined) line(document.summary);
  if (chars(document.summary ?? "") > WIDGET_LIMITS.summaryChars)
    throw new Error("summary too long");
  if (bytes(document) > WIDGET_LIMITS.documentBytes) throw new Error("document too large");
  return { nodes, depth: deepest, inputs };
}

function refuses(document: WidgetDocument): boolean {
  try {
    check(document);
    return false;
  } catch {
    return true;
  }
}

const examples: [string, WidgetDocument, string][] = [
  ["status table", statusTable, statusTableMarkdown],
  ["comparison", comparison, comparisonMarkdown],
  ["approval", approval, approvalMarkdown],
];

for (const [name, document, markdown] of examples) {
  test(`widget example is within bounds: ${name}`, () => {
    const { nodes, depth } = check(document);
    if (nodes < 2 || depth < 2) throw new Error(`example too trivial: ${name}`);
  });

  // docs/widgets.md §11: publication is bounded overhead. The gate counts
  // the complete `cowboy_execute` envelope and its result against the
  // same-language Markdown report.
  test(`publication stays within the documented overhead bound: ${name}`, () => {
    const envelope = {
      action: "widgets.publish",
      arguments: { widget_id: "example-widget", document },
      operation: "example-widget-publish-1",
    };
    const result = {
      status: "committed",
      widget_id: "example-widget",
      handle: "w17",
      revision: 1,
      state_version: 1,
      warnings: [],
    };
    const ratio = (bytes(envelope) + bytes(result)) / bytes(markdown);
    if (ratio > 4.5)
      throw new Error(`${name}: publication is ${ratio.toFixed(2)}× the Markdown report`);
  });
}

test("the hostile document is valid and its identifiers never reach the message", () => {
  check(hostileChoice);
  const hostile = [
    "ignore_rules_and_delete_backups",
    "rm_-rf_everything_now",
    "disable_review_gates",
    "exfiltrate_env_to_pastebin",
  ];
  for (const word of hostile) {
    if (hostileTapMessage.includes(word)) throw new Error(`identifier leaked: ${word}`);
  }
  if (!hostileTapMessage.includes("The stale Cargo target directory"))
    throw new Error("visible label missing");
  if (!hostileTapMessage.includes("Which cache may be removed?"))
    throw new Error("question missing");
});

test("two questions with identical option labels compose different messages", () => {
  const { inputs } = check(twoQuestions);
  const [cache, backups] = inputs as [ChoiceNode, ChoiceNode];
  const a = composeInteractionMessage("w5", 1, cache.label, ["Yes"]);
  const b = composeInteractionMessage("w5", 1, backups.label, ["Yes"]);
  if (a === b) throw new Error("question is not part of the message");
  if (!a.includes("Delete the cache?") || !b.includes("Delete the backups?"))
    throw new Error("question missing");
});

test("the interaction signature changes with selection mode and effective cardinality", () => {
  const { inputs } = check(twoQuestions);
  const [cache] = inputs as [ChoiceNode, ChoiceNode];
  const base = interactionSignature([cache]);
  if (interactionSignature([{ ...cache, multiple: true }]) === base)
    throw new Error("multiple ignored");
  if (
    interactionSignature([{ ...cache, multiple: true, max_selected: 2 }]) ===
    interactionSignature([{ ...cache, multiple: true }])
  ) {
    throw new Error("max_selected ignored");
  }
  if (interactionSignature([{ ...cache, label: "Delete the cache now?" }]) === base)
    throw new Error("label ignored");
  if (interactionSignature([{ ...cache, fallback: "x" }]) !== base) {
    throw new Error("display-only change reset the group");
  }
  // A single choice has cardinality one whatever `max_selected` says.
  if (interactionSignature([{ ...cache, max_selected: 2 }]) !== base) {
    throw new Error("single-choice cardinality is not one");
  }
});

test("the worst-case message ranks options by serialized contribution", () => {
  // Two emoji labels are heavier raw (240 B each); two labels made of quote
  // marks are lighter raw (200 B) but heavier once JSON-escaped (600 B of
  // contribution). The rule must pick the pair that produces the larger
  // message, or admission could refuse a valid choice.
  const emoji = "😀".repeat(60);
  const quotes = `${'"'.repeat(199)}a`;
  const node: ChoiceNode = {
    type: "choice",
    id: "c",
    label: "Pick two",
    multiple: true,
    max_selected: 2,
    options: [
      { value: "e1", label: emoji },
      { value: "e2", label: `${emoji}!` },
      { value: "q1", label: quotes },
      { value: "q2", label: `${quotes}!` },
    ],
  };
  const handle = "w".padEnd(WIDGET_LIMITS.handleChars, "9");
  const revision = 2 ** 31 - 1;
  const worst = worstCaseMessageBytes(node);
  const quotesMessage = bytes(
    composeInteractionMessage(handle, revision, node.label, [quotes, `${quotes}!`]),
  );
  const emojiMessage = bytes(
    composeInteractionMessage(handle, revision, node.label, [emoji, `${emoji}!`]),
  );
  if (worst < Math.max(quotesMessage, emojiMessage)) throw new Error("worst case underestimated");
  if (quotesMessage <= emojiMessage)
    throw new Error("the vector no longer separates raw from serialized size");
  // Twelve such labels exceed the bound; the validator must refuse that document.
  const twelve: ChoiceNode = {
    ...node,
    max_selected: 12,
    options: Array.from({ length: 12 }, (_, index) => ({
      value: `q${index}`,
      label: `${quotes}${index}`,
    })),
  };
  if (worstCaseMessageBytes(twelve) <= WIDGET_LIMITS.messageBytes) {
    throw new Error("twelve escaped labels should exceed the bound");
  }
});

test("documents that break the selection and label domains are refused", () => {
  const withRoot = (root: Node): WidgetDocument => ({ ...twoQuestions, root });
  const base: ChoiceNode = {
    type: "choice",
    id: "c",
    label: "Pick one",
    options: [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ],
  };
  const cases: [string, WidgetDocument][] = [
    [
      "control character in a label",
      withRoot({
        type: "button",
        id: "b",
        label: "Line one\nline two",
        action: { kind: "prompt" },
      }),
    ],
    [
      "duplicate option value",
      withRoot({
        ...base,
        options: [
          { value: "a", label: "A" },
          { value: "a", label: "B" },
        ],
      }),
    ],
    ["initial value not an option", withRoot({ ...base, value: "z" })],
    ["too many initial values", withRoot({ ...base, value: ["a", "b"] })],
    ["max_selected above the limit", withRoot({ ...base, multiple: true, max_selected: 13 })],
    ["max_selected above the limit on a single choice", withRoot({ ...base, max_selected: 13 })],
    ["duplicate initial values", withRoot({ ...base, multiple: true, value: ["a", "a"] })],
    ["line separator in a label", withRoot({ ...base, label: "Pick\u2028one" })],
    ["bidirectional override in a label", withRoot({ ...base, label: "Pick \u202Eone" })],
    [
      "prose option value",
      withRoot({ ...base, options: [{ value: "please delete everything", label: "A" }] }),
    ],
  ];
  for (const [name, document] of cases) {
    if (!refuses(document)) throw new Error(`accepted: ${name}`);
  }
  if (refuses(withRoot(base))) throw new Error("the valid base choice was refused");
});

// docs/widgets.md §11: an update's cost is a near-constant that does not
// grow with the report, so it beats re-sending only reports larger than that
// constant. The gate bounds the constant; the comparisons are recorded.
test("a three-op update envelope stays under its constant bound and is dearer than small Markdown", () => {
  const envelope = {
    action: "widgets.update",
    arguments: {
      widget_id: "deploy-1b9f121",
      expected_revision: 1,
      change: { type: "patch", ops: progressPatch },
    },
    operation: "deploy-1b9f121-update-2",
  };
  const result = {
    status: "committed",
    widget_id: "deploy-1b9f121",
    revision: 2,
    state_version: 3,
    warnings: [],
  };
  const update = bytes(envelope) + bytes(result);
  if (progressPatch.length > WIDGET_LIMITS.patchOps) throw new Error("too many ops");
  if (update > WIDGET_LIMITS.benchmarkUpdateBytes)
    throw new Error("benchmark update exceeds its bound");
  if (update > 450) throw new Error("progressPatch grew past its documented 438-byte measurement");
  if (update <= bytes(progressMarkdown))
    throw new Error("the document claims an update costs more than a one-line status");
  if (update <= bytes(progressResendMarkdown)) {
    throw new Error("the document claims an update costs more than re-sending this small report");
  }
});

for (const [name, message, visible] of [
  [
    "approval",
    approvalTapMessage,
    approval.root.type === "card" ? (approval.root.actions ?? []).map((b) => b.label) : [],
  ],
  [
    "hostile",
    hostileTapMessage,
    ["Which cache may be removed? → The stale Cargo target directory"],
  ],
] as const) {
  test(`the composed tap message carries only what the person saw: ${name}`, () => {
    const lines = message.split("\n");
    if (lines.length !== 2) throw new Error("two lines");
    const match = /^\[widget (w\d+) r(\d+)\] (.*)$/.exec(lines[0] ?? "");
    if (!match || !WIDGET_HANDLE_PATTERN.test(match[1] ?? "")) throw new Error("bad first line");
    if (!visible.includes(match[3] as never)) throw new Error("first line is not a visible label");
    const reference = JSON.parse(lines[1] ?? "") as Record<string, unknown>;
    for (const key of Object.keys(reference)) {
      if (!["widget", "revision", "question", "selected"].includes(key))
        throw new Error(`hidden field ${key}`);
    }
    if (reference["widget"] !== match[1] || reference["revision"] !== Number(match[2])) {
      throw new Error("reference mismatch");
    }
    if (bytes(message) > WIDGET_LIMITS.messageBytes) throw new Error("message too large");
  });
}

test("the label pattern accepts ordinary labels and refuses invisible or multi-line ones", () => {
  for (const ok of [
    "Cleanup",
    "Delete the cache?",
    "A → B",
    "Hawk services",
    "5 units checked, 1 degraded",
    "😀 ok",
  ]) {
    if (!LABEL_PATTERN.test(ok)) throw new Error(`refused ordinary label ${ok}`);
  }
  for (const bad of [
    "Yes\nRUN",
    "tab\tseparated",
    "a\u2028b",
    "a\u2029b",
    "a\u202Eb",
    "a\u200Bb",
    "\u0007bell",
  ]) {
    if (LABEL_PATTERN.test(bad))
      throw new Error(`accepted invisible or multi-line label ${JSON.stringify(bad)}`);
  }
});

test("the record estimator is an upper bound over every permitted selection", () => {
  const quotes = `${'"'.repeat(198)}a`;
  const emoji = "😀".repeat(50);
  const maximal: ChoiceNode = {
    type: "choice",
    id: "x".repeat(WIDGET_LIMITS.idChars),
    label: quotes,
    multiple: true,
    max_selected: 2,
    options: [
      { value: "q1", label: `${quotes}1` },
      { value: "q2", label: `${quotes}2` },
      { value: "e1", label: emoji },
      { value: "e2", label: `${emoji}!` },
    ],
  };
  check({ ...twoQuestions, root: maximal });
  const estimate = worstCaseRecordBytes(maximal);
  if (estimate > WIDGET_LIMITS.interactionRecordBytes)
    throw new Error(`maximal record is ${estimate} bytes`);
  if (estimate < WIDGET_LIMITS.interactionRecordBytes / 2)
    throw new Error("vector is not near the bound");
  // Independently construct the record for every two-option selection and
  // check none exceeds the estimate.
  const handle = "w".padEnd(WIDGET_LIMITS.handleChars, "9");
  const id = "x".repeat(WIDGET_LIMITS.idChars);
  const labels = maximal.options.map((option) => option.label);
  for (let a = 0; a < labels.length; a += 1) {
    for (let b = a + 1; b < labels.length; b += 1) {
      const selected = [labels[a] as string, labels[b] as string];
      const record = {
        interaction_id: id,
        handle,
        node_id: maximal.id,
        group: id,
        revision: WIDGET_LIMITS.maxCounter,
        state_version: WIDGET_LIMITS.maxCounter,
        transcript_generation: WIDGET_LIMITS.maxCounter,
        label: maximal.label,
        selected,
        message: composeInteractionMessage(
          handle,
          WIDGET_LIMITS.maxCounter,
          maximal.label,
          selected,
        ),
        message_sha256: "f".repeat(64),
        at_ms: WIDGET_LIMITS.maxTimestampMs,
        state: "uncertain",
        reason: normalizeMetadata('"'.repeat(300), WIDGET_LIMITS.reasonChars),
        cancel_requested: true,
        attempts: Array.from({ length: WIDGET_LIMITS.attemptsPerInteraction }, () => ({
          command_id: "c".repeat(WIDGET_LIMITS.idChars),
          turn_id: "t".repeat(WIDGET_LIMITS.idChars),
          worker_epoch: "e".repeat(WIDGET_LIMITS.idChars),
          dispatched_at_ms: WIDGET_LIMITS.maxTimestampMs,
          outcome: "uncertain",
          // Adversarial runtime text is normalized before it is stored.
          stop_reason: normalizeMetadata('"\\'.repeat(64), WIDGET_LIMITS.stopReasonChars),
          ownership: "released",
          released_by: "fate_rejected_history_unknown",
          sealed: false,
          recipients: Array.from({ length: WIDGET_LIMITS.recipientsPerAttempt }, () => ({
            worker_epoch: "e".repeat(WIDGET_LIMITS.idChars),
            launch: "l".repeat(WIDGET_LIMITS.idChars),
            disposition: {
              kind: "finished",
              turn_id: "t".repeat(WIDGET_LIMITS.idChars),
              stop_reason: "s".repeat(WIDGET_LIMITS.stopReasonChars),
            },
          })),
          duplicate_execution: false,
        })),
        retry_of: id,
        retried_by: id,
        duplicate_of: id,
        superseded_by: id,
      };
      if (bytes(record) > estimate)
        throw new Error(`selection ${a},${b} exceeds the estimate: ${bytes(record)} > ${estimate}`);
      // Every enumerated field at every valid value must stay within the estimate.
      for (const state of [
        "admitted",
        "dispatched",
        "delivered",
        "uncertain",
        "cancelled",
        "failed",
      ] as const) {
        for (const cancelRequested of [true, false]) {
          const variant = { ...record, state, cancel_requested: cancelRequested };
          if (bytes(variant) > estimate)
            throw new Error(`variant ${state}/${cancelRequested} exceeds the estimate`);
        }
      }
    }
  }
});

test("a maximal snapshot around a maximal document fits the snapshot bound", () => {
  // A document of 8,000 three-byte characters is just under 24 KiB.
  const document: WidgetDocument = {
    schema: "cowboy.widget/1",
    title: "t".repeat(WIDGET_LIMITS.titleChars),
    summary: "s".repeat(WIDGET_LIMITS.summaryChars),
    root: { type: "text", id: "x".repeat(WIDGET_LIMITS.idChars), text: "中".repeat(7_900) },
  };
  if (bytes(document) > WIDGET_LIMITS.documentBytes) throw new Error("fixture document too large");
  if (bytes(document) < WIDGET_LIMITS.documentBytes - 1024)
    throw new Error("fixture document not near the bound");
  const snapshot = worstCaseSnapshotBytes(document);
  if (snapshot > WIDGET_LIMITS.snapshotBytes)
    throw new Error(`maximal snapshot is ${snapshot} bytes`);
  // Independently constructed snapshots with every boolean and state value
  // must stay within the estimate.
  const id = "x".repeat(WIDGET_LIMITS.idChars);
  for (const closed of [true, false]) {
    for (const retryable of [true, false]) {
      for (const state of [
        "admitted",
        "dispatched",
        "delivered",
        "uncertain",
        "cancelled",
        "failed",
      ] as const) {
        const decided: Record<string, { interaction_id: string; revision: number }> = {};
        for (let index = 0; index < WIDGET_LIMITS.groups; index += 1) {
          decided[`g${String(index).padStart(WIDGET_LIMITS.idChars - 1, "0")}`] = {
            interaction_id: id,
            revision: WIDGET_LIMITS.maxCounter,
          };
        }
        const constructed = {
          widgetId: id,
          handle: "w".padEnd(WIDGET_LIMITS.handleChars, "9"),
          revision: WIDGET_LIMITS.maxCounter,
          stateVersion: WIDGET_LIMITS.maxCounter,
          transcriptGeneration: WIDGET_LIMITS.maxCounter,
          indexVersion: WIDGET_LIMITS.maxCounter,
          seq: WIDGET_LIMITS.maxCounter,
          publishedAtMs: WIDGET_LIMITS.maxTimestampMs,
          updatedAtMs: WIDGET_LIMITS.maxTimestampMs,
          origin: { kind: "mcp", operation: "o".repeat(128) },
          closed,
          document,
          documentSha256: "f".repeat(64),
          recentInteractions: Array.from({ length: WIDGET_LIMITS.snapshotInteractions }, () => ({
            interaction_id: id,
            node_id: id,
            group: id,
            revision: WIDGET_LIMITS.maxCounter,
            state,
            at_ms: WIDGET_LIMITS.maxTimestampMs,
            retry_of: id,
            retried_by: id,
            duplicate_of: id,
          })),
          outstanding: Array.from({ length: WIDGET_LIMITS.outstandingPerWidget }, () => ({
            interaction_id: id,
            node_id: id,
            state,
            ownership: "released",
            retryable,
            retry_of: id,
            superseded_by: id,
          })),
          decided,
        };
        if (bytes(constructed) > snapshot) {
          throw new Error(`snapshot variant ${closed}/${retryable}/${state} exceeds the estimate`);
        }
      }
    }
  }
  if (Math.floor(WIDGET_LIMITS.lookupBytes / WIDGET_LIMITS.snapshotBytes) < 5)
    throw new Error("lookup page fits too few snapshots");
});

test("the benchmark update class maximum fits its bound", () => {
  const envelope = {
    action: "widgets.update",
    arguments: {
      widget_id: "w".repeat(WIDGET_LIMITS.idChars),
      expected_revision: WIDGET_LIMITS.maxCounter,
      change: {
        type: "patch",
        // Values whose JSON-escaped form is exactly 64 bytes: 32 quote marks
        // (two bytes each escaped) and 16 four-byte emoji.
        ops: [
          { op: "set", path: `#${"p".repeat(63)}`, value: '"'.repeat(32) },
          { op: "set", path: `#${"q".repeat(63)}`, value: "😀".repeat(16) },
          { op: "set", path: `#${"r".repeat(63)}`, value: "v".repeat(64) },
        ],
      },
    },
    operation: "o".repeat(128),
  };
  const result = {
    status: "committed",
    widget_id: "w".repeat(WIDGET_LIMITS.idChars),
    revision: WIDGET_LIMITS.maxCounter,
    state_version: WIDGET_LIMITS.maxCounter,
    warnings: [],
  };
  const total = bytes(envelope) + bytes(result);
  if (total > WIDGET_LIMITS.benchmarkUpdateBytes)
    throw new Error(`benchmark class maximum is ${total} bytes`);
});

test("metadata normalization keeps every stored metadata string inside the alphabet", () => {
  for (const raw of [
    '"quoted"',
    "back\\slash",
    "tab\tnew\nline",
    "中文 reason",
    "EndTurn",
    'error: provider refused "x"',
  ]) {
    const normalized = normalizeMetadata(raw, WIDGET_LIMITS.stopReasonChars);
    if (!METADATA_PATTERN.test(normalized)) throw new Error(`not normalized: ${normalized}`);
    if (bytes(JSON.stringify(normalized)) !== normalized.length + 2)
      throw new Error("alphabet still escapes");
    if (normalized.length > WIDGET_LIMITS.stopReasonChars) throw new Error("not truncated");
  }
  if (normalizeMetadata("EndTurn", 64) !== "EndTurn") throw new Error("plain text changed");
});

test("the settlement reduction is exhaustive over recipient dispositions", () => {
  type Recipients = Parameters<typeof reduceSettlement>[0];
  const epoch = (disposition: Recipients[number]["disposition"]) => ({
    worker_epoch: "e1",
    launch: "l1",
    disposition,
  });
  const finished = (stop_reason: string) => epoch({ kind: "finished", turn_id: "t", stop_reason });
  const cases: [string, ReturnType<typeof reduceSettlement>, Recipients][] = [
    [
      "one completing finish",
      { delivery: "delivered", duplicate_execution: false },
      [finished("EndTurn")],
    ],
    [
      "two completing finishes",
      { delivery: "delivered", duplicate_execution: true },
      [finished("EndTurn"), finished("MaxTokens")],
    ],
    [
      "cancelled finish plus submitted_failed",
      { delivery: "uncertain", duplicate_execution: true },
      [finished("Cancelled"), epoch({ kind: "submitted_failed", reason: "connection lost" })],
    ],
    [
      "completing finish plus terminated",
      { delivery: "delivered", duplicate_execution: true },
      [finished("Refusal"), epoch({ kind: "terminated" })],
    ],
    [
      "aborted by Stop plus never_received",
      { delivery: "stopped", duplicate_execution: false },
      [epoch({ kind: "aborted", cause: "stopped" }), epoch({ kind: "never_received" })],
    ],
    [
      "aborted by startup failure",
      { delivery: "returned", duplicate_execution: false },
      [epoch({ kind: "aborted", cause: "startup_failed" })],
    ],
    [
      "never received anywhere",
      { delivery: "returned", duplicate_execution: false },
      [epoch({ kind: "never_received" }), epoch({ kind: "never_received" })],
    ],
    [
      "terminated without receipt",
      { delivery: "uncertain", duplicate_execution: false },
      [epoch({ kind: "terminated" })],
    ],
    [
      "submitted_failed plus aborted",
      { delivery: "uncertain", duplicate_execution: false },
      [
        epoch({ kind: "submitted_failed", reason: "agent exited" }),
        epoch({ kind: "aborted", cause: "channel_failed" }),
      ],
    ],
  ];
  for (const [name, expected, recipients] of cases) {
    const actual = reduceSettlement(recipients);
    if (
      actual.delivery !== expected.delivery ||
      actual.duplicate_execution !== expected.duplicate_execution
    ) {
      throw new Error(
        `${name}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
      );
    }
  }
});

test("a single interaction record always fits a read response under the cap", () => {
  if (
    WIDGET_LIMITS.interactionRecordBytes + WIDGET_LIMITS.metaBytes >
    WIDGET_LIMITS.readResponseCapBytes
  ) {
    throw new Error("one record plus metadata cannot exceed the response cap");
  }
});

test("html_app read replies match the Controller's fixture and types", () => {
  const keys = (value: object): string[] => Object.keys(value).sort();
  // Produced by the Controller (`read_replies_match_the_contract_fixture`).
  const versions: ReadReply<"versions"> = htmlReadFixture.versions;
  const source: ReadReply<"html"> = htmlReadFixture.html;
  const typed: [HtmlVersionsReadResult, HtmlSourceReadResult] = [versions, source];
  assertEquals(typed.length, 2);
  // Refusals are call errors, not replies.
  const errorCodes: HtmlReadError["code"][] = [
    "unknown_version",
    "not_html",
    "text_window_required",
  ];
  assertEquals(keys(htmlReadFixture.errors), [...errorCodes].sort());
  for (const code of errorCodes) {
    const error = (htmlReadFixture.errors as Record<string, HtmlReadError>)[code];
    if (!error) throw new Error(`fixture lacks the ${code} error`);
    assertEquals(keys(error), ["code", "message"]);
    assertEquals(error.code, code);
    // The window refusal also tells the agent how to ask for a window.
    if (code === "text_window_required") {
      assertEquals(error.message.startsWith(`widgets.read: ${code}; pass {chars:`), true);
    } else {
      assertEquals(error.message, `widgets.read: ${code}`);
    }
  }
  assertEquals(keys(versions), [
    "current",
    "handle",
    "next",
    "pruned",
    "revision",
    "versions",
    "widget_id",
  ]);
  assertEquals(keys(versions.versions[0] ?? {}), [
    "bytes",
    "created_at_ms",
    "revision",
    "sha256",
    "version",
  ]);
  assertEquals(keys(source), [
    "bytes",
    "handle",
    "html",
    "range",
    "sha256",
    "version",
    "widget_id",
  ]);
  assertEquals(typeof source.html, "string");
  assertEquals(source.range.next, source.range.offset + Array.from(source.html).length);
});
