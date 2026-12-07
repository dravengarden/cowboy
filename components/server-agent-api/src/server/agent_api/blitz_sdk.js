// Canonical Cowboy Agent API SDK module (`cowboy-ts-v1`) for the
// `Cowboy sandbox` workerd isolate (listLike proxies, keyed positional and
// object aliases, strict unknown-operation hints) without Node/Bun globals.

const LIST_KEYS = {
  "calls.list": ["calls"],
  "commands.list": ["commands"],
  "subagents.list": ["subagents"],
  "workflows.list": ["workflows"],
  "automations.list": ["automations"],
  "automations.runs": ["runs"],
  "automations.triage": ["items"],
  "machines.list": ["machines"],
  "sessions.list": ["sessions"],
  "usage.list": ["accounts"],
  "control.list": ["operations", "domains"],
};
const ARRAY_METHODS = [
  "map",
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
  "forEach",
  "reduce",
  "flatMap",
  "slice",
  "includes",
  "at",
];
function listLike(op, value) {
  const key = LIST_KEYS[op]?.find((k) => Array.isArray(value?.[k]));
  if (!key) return value;
  const items = value[key];
  const hidden = (name, descriptor) =>
    Object.defineProperty(value, name, { enumerable: false, ...descriptor });
  for (const name of ARRAY_METHODS) {
    if (!(name in value)) {
      hidden(name, { value: (...args) => items[name](...args) });
    }
  }
  hidden("length", { get: () => items.length });
  hidden(Symbol.iterator, { value: () => items[Symbol.iterator]() });
  return value;
}

const PASSTHROUGH = new Set(["then", "toJSON", "constructor"]);
const strict = (object, path, hint) =>
  new Proxy(object, {
    get(target, key, receiver) {
      if (typeof key !== "string" || key in target || PASSTHROUGH.has(key)) {
        return Reflect.get(target, key, receiver);
      }
      const error = new Error(
        `${path}.${key} does not exist; ${path} has: ${Object.keys(target).join(", ")}${hint}`,
      );
      error.code = "unknown_operation";
      throw error;
    },
  });

const none = () => ({});
const query = (q) => q ?? {};
const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const keyed = (key, aliases, shape = (value, q) => ({ ...q, [key]: value })) =>
(first, ...rest) => {
  if (!plain(first)) return shape(first, ...rest);
  const args = { ...(plain(rest[0]) ? rest[0] : {}), ...first };
  for (const alias of aliases) {
    if (!(key in args) && alias in args) {
      args[key] = args[alias];
      delete args[alias];
    }
  }
  return args;
};
const id = keyed("id", ["session_id"]);
const callId = keyed("call_id", ["id"]);
const sessionId = keyed("session_id", ["id"]);

export default function createSdk(rawCall) {
  const call = async (op, args) => listLike(op, await rawCall(op, args));
  const namespace = (name, methods) =>
    strict(
      Object.freeze(
        Object.fromEntries(
          Object.entries(methods).map(([method, shape]) => [
            method,
            (...values) => call(`${name}.${method}`, shape(...values)),
          ]),
        ),
      ),
      `cowboy.${name}`,
      "",
    );

  const cowboy = strict(
    Object.freeze({
      control: namespace("control", {
        list: keyed("domain", [], (domain) =>
          domain === undefined ? {} : { domain }),
        describe: keyed("name", []),
        read: (name, input, selection) => ({
          name,
          input: input ?? {},
          ...(selection === undefined ? {} : { selection }),
        }),
      }),
      api: namespace("api", { help: keyed("topic", []) }),
      superagent: namespace("superagent", {
        catalog: none,
        document: (docId, options) => ({ ...options, id: docId }),
        context: (session_id, options) => ({ ...options, session_id }),
      }),
      preferences: namespace("preferences", {
        schema: none,
        get: (scope) => ({ scope }),
      }),
      skills: namespace("skills", {
        list: none,
        get: keyed("uri", ["id"]),
        read: keyed("uri", ["id"]),
        config: keyed("group", ["id"]),
        load: keyed("id", []),
        prompt: keyed("name", [], (name, args) => ({ name, args: args ?? {} })),
      }),
      accounts: namespace("accounts", {
        usage: (account_id) => ({ account_id }),
        browser: (account_id) => ({ account_id }),
        revocation_status: (account_id) => ({ account_id }),
        transition_status: (operation) => ({ operation }),
        list: none,
        login_options: (account_id, machine_id) => ({ account_id, machine_id }),
        logins: (account_id, q) => ({ ...q, account_id }),
        login_status: (account_id, request_id) => ({ account_id, request_id }),
      }),
      session: namespace("session", {
        info: none,
        usage: none,
        queue: query,
        drafts: query,
        message: (msgId, q) => ({ ...q, id: msgId }),
        events: query,
        history: query,
        event: (seq, q) => ({ ...q, seq }),
        search: query,
      }),
      calls: namespace("calls", {
        list: query,
        capabilities: query,
        inspect: callId,
        wait: keyed("call_id", ["id"], (call_id, timeout_ms) =>
          plain(timeout_ms)
            ? { ...timeout_ms, call_id }
            : { call_id, timeout_ms }),
        result: callId,
        observe: (request_id) => ({ request_id }),
      }),
      sessions: namespace("sessions", {
        list: query,
        info: id,
        usage: id,
        queue: sessionId,
        drafts: sessionId,
        message: (session_id, msgId, q) => ({ ...q, session_id, id: msgId }),
        events: sessionId,
        history: sessionId,
        event: (session_id, seq, q) => ({ ...q, session_id, seq }),
        search: sessionId,
      }),
      usage: namespace("usage", {
        list: query,
        read: keyed("account", ["account_id", "id"]),
        diagnostics: query,
      }),
      machines: namespace("machines", {
        list: query,
        read: keyed("id", ["machine", "machine_id"]),
      }),
      configuration: namespace("configuration", {
        schema: (scope, q) => ({ ...q, scope }),
        read: (scope, q) => ({ ...q, scope }),
      }),
      documents: namespace("documents", {
        list: query,
        read: keyed("id", ["document_id"]),
      }),
      widgets: namespace("widgets", {
        list: query,
        read: keyed("widget_id", ["id"]),
      }),
      commands: namespace("commands", {
        list: query,
        read: keyed("command_id", ["id"]),
      }),
      subagents: namespace("subagents", {
        list: query,
        read: keyed("subagent_id", ["id"]),
      }),
      automations: namespace("automations", {
        list: query,
        get: keyed("id", ["automation", "slug"]),
        runs: keyed("id", ["automation", "slug"]),
        run_detail: keyed("run_id", ["id"]),
        triage: query,
      }),
      swarm: namespace("swarm", {
        status: none,
        models: none,
        read: query,
      }),
      workflows: namespace("workflows", {
        list: none,
        get: keyed("workflow_id", ["id"]),
      }),
      code: namespace("code", {
        search: (text, q) =>
          typeof text === "string" ? { ...q, query: text } : (text ?? {}),
        outline: keyed("path", []),
        hover: query,
        diagnostics: (paths) => (Array.isArray(paths) ? { paths } : (paths ?? {})),
        checks: none,
        summary: none,
        symbols: (text, q) =>
          typeof text === "string" ? { ...q, query: text } : (text ?? {}),
      }),
    }),
    "cowboy",
    "; help is cowboy.api.help(topic)",
  );

  return { cowboy };
}
