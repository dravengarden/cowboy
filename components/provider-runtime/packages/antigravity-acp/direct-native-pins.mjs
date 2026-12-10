import { directNativeToolProvenance } from "./direct-native-policy.mjs";

const EXECUTION_UPDATES = new Set([
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);
const TERMINAL = new Map([
  ["completed", "done"],
  ["failed", "failed"],
  ["cancelled", "stopped"],
]);
const TASK_TYPES = new Map([
  ["run_command", ["terminal", "cmd", "Command"]],
  ["invoke_subagent", ["subagent", "subagent", "Subagent"]],
  ["run_workflow", ["tool", "workflow", "Workflow"]],
  ["schedule", ["tool", "schedule", "Schedule"]],
]);
const MAX_OPEN_TOOLS = 1024;
const MAX_TASKS = 64;
const DEFAULT_ONE_SHOT_TIMER_GRACE_MS = 5_000;

function persistentReason(name, rawInput, status) {
  if (name === "run_command") return rawInput?.IsDaemon === true ? "daemon" : undefined;
  if (name === "schedule") return "schedule";
  if (name === "swarm")
    return (rawInput?.action ?? rawInput?.Action) === "add" ? "swarm" : undefined;
  if (name === "run_workflow" && (rawInput !== undefined || TERMINAL.has(status)))
    return !(Number(rawInput?.WaitMsBeforeAsync) > 0) ? "workflow" : undefined;
  return undefined;
}

function mayHaveStarted(proxy, name, rawInput, update) {
  // The first announcement can precede the hook. Later execution evidence
  // is authoritative for liveness even if the current mode now forbids it.
  return (
    update.status !== "failed" &&
    update.status !== "cancelled" &&
    (update.status === "completed" ||
      (update.sessionUpdate === "tool_call_update" && update.status === "in_progress") ||
      proxy.allows(name, proxy.directNativeModeFile.owner, rawInput))
  );
}

function summary(...values) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200).toWellFormed();
  }
  return undefined;
}

function commandLine(input) {
  return typeof input?.CommandLine === "string"
    ? input.CommandLine.split(/\r?\n/).find((line) => line.trim())
    : undefined;
}

function taskTitle(name, input) {
  switch (name) {
    case "run_command":
      return summary(input?.toolSummary, commandLine(input));
    case "invoke_subagent":
      return summary(input?.Role, input?.TypeName);
    case "run_workflow":
      return summary(input?.Description);
    case "schedule":
      return input === undefined ? undefined : scheduleTitle(input);
  }
}

function scheduleDurationSeconds(input) {
  const value = input?.DurationSeconds;
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function scheduleTitle(input) {
  const cron = summary(input?.CronExpression);
  const seconds = scheduleDurationSeconds(input);
  const duration =
    seconds !== undefined
      ? [
          [Math.floor(seconds / 3600), "h"],
          [Math.floor(seconds / 60) % 60, "m"],
          [seconds % 60, "s"],
        ]
          .filter(([value]) => value > 0)
          .map(([value, unit]) => `${value}${unit}`)
          .join(" ")
      : undefined;
  const prompt = summary(input?.Prompt);
  const label = cron ? `Cron ${cron}` : duration ? `Timer ${duration}` : "Timer";
  return summary(prompt ? `${label} · ${prompt}` : cron || duration ? label : "Scheduled task");
}

// Preserve the first observation and timer deadline across later tool updates.
function taskMetadata(proxy, name, input, title, previous) {
  // Only explicitly requested daemons are passive. Ordinary commands can
  // share the daemon pin reason when they outlive their synchronous wait.
  const taskKind =
    name === "run_command"
      ? input?.IsDaemon === true || previous?.taskKind === "daemon"
        ? "daemon"
        : "command"
      : name === "schedule"
        ? summary(input?.CronExpression) || previous?.taskKind === "cron"
          ? "cron"
          : "timer"
        : {
            invoke_subagent: "subagent",
            run_workflow: "workflow",
            swarm: "swarm",
          }[name];
  const startedAtMs = previous?.startedAtMs ?? Math.floor((proxy.directNativeNow ?? Date.now)());
  const seconds = taskKind === "timer" ? scheduleDurationSeconds(input) : undefined;
  const durationMs = seconds === undefined ? undefined : Math.round(seconds * 1000);
  const dueAtMs =
    taskKind === "timer"
      ? (previous?.dueAtMs ??
        (durationMs !== undefined && Number.isSafeInteger(startedAtMs + durationMs)
          ? startedAtMs + durationMs
          : undefined))
      : undefined;
  const candidates =
    name === "schedule"
      ? [input?.CronExpression, input?.Prompt]
      : name === "run_command"
        ? [commandLine(input)]
        : name === "invoke_subagent"
          ? [input?.Role, input?.TypeName, input?.Description]
          : name === "swarm"
            ? [input?.brief, input?.Description]
            : [input?.Description];
  const detail = [...candidates, previous?.detail]
    .map((value) => summary(value))
    .find((value) => value !== undefined && value !== title);
  return {
    taskKind,
    startedAtMs,
    ...(dueAtMs !== undefined ? { dueAtMs } : {}),
    ...(detail !== undefined ? { detail } : {}),
  };
}

function nextObservation(proxy) {
  return (proxy.directNativeObservationRev = (proxy.directNativeObservationRev ?? 0) + 1);
}

function outputText(content) {
  return (Array.isArray(content) ? content : [content])
    .map((block) => {
      if (typeof block === "string") return block;
      const value = block?.type === "content" ? block.content : block;
      return value?.type === "text" && typeof value.text === "string" ? value.text : "";
    })
    .join("\n")
    .trim();
}

function nativeId(output) {
  const id = output?.taskId ?? output?.task_id;
  if (typeof id === "string" && id.trim()) return id;
  if (output?.type === "content") return nativeId(output.content);
  if (Array.isArray(output)) {
    for (const block of output) {
      const found = nativeId(block);
      if (found) return found;
    }
  }
  return outputText(output).match(/\btask id:\s*([^\s]+)/i)?.[1];
}

function immediateStatus(update, name) {
  const text = [outputText(update.rawOutput), outputText(update.content)].join("\n");
  if (/Wait cancelled \(task [^\s]+ has already finished\)\./i.test(text)) return "stopped";
  if (nativeId(update.rawOutput) || nativeId(update.content)) return undefined;
  if (name === "run_command") {
    if (/\bCommand exited with code -?[1-9]\d*\./i.test(text)) return "failed";
    if (/\bCommand was terminated by signal or canceled\./i.test(text)) return "stopped";
    if (/\bCommand exited with code 0\./i.test(text)) return "done";
  }
  if (/\bcompleted synchronously\b/i.test(text)) return "done";
}

function isActive(entry) {
  return entry.task.status === "running";
}

function clearSettledReason(proxy, reason) {
  if (
    reason &&
    ![...proxy.directNativeTasks.values()].some(
      (entry) => entry.reason === reason && isActive(entry),
    )
  ) {
    proxy.directNativePinReasons.delete(reason);
  }
}

// The stored entry owns its handle and persistent reason; only the bounded
// public task row goes over ACP. Never evict active entries to retain history.
function rememberTask(proxy, key, entry) {
  const tasks = proxy.directNativeTasks;
  const previous = tasks.get(key);
  if (entry.task.taskId.length > 256 || !entry.task.taskId.isWellFormed()) {
    if (isActive(entry)) proxy.directNativePinReasons.add("overflow");
    return;
  }
  if (
    isActive(entry) &&
    !(previous && isActive(previous)) &&
    [...tasks.values()].filter(isActive).length >= MAX_OPEN_TOOLS
  ) {
    proxy.directNativePinReasons.add("overflow");
    return;
  }
  if (isActive(entry) && entry.reason) proxy.directNativePinReasons.add(entry.reason);
  if (entry.workerName !== undefined) {
    if (isActive(entry)) proxy.directNativeSwarmWorkers.add(entry.workerName);
    else proxy.directNativeSwarmWorkers.delete(entry.workerName);
  }
  if (
    previous &&
    previous.handle === entry.handle &&
    previous.reason === entry.reason &&
    previous.task.title === entry.task.title &&
    previous.task.status === entry.task.status &&
    previous.task.taskId === entry.task.taskId &&
    previous.task.taskKind === entry.task.taskKind &&
    previous.task.startedAtMs === entry.task.startedAtMs &&
    previous.task.dueAtMs === entry.task.dueAtMs &&
    previous.task.detail === entry.task.detail &&
    previous.task.outcome === entry.task.outcome &&
    previous.task.endedAtMs === entry.task.endedAtMs &&
    previous.background === entry.background &&
    previous.nativeTaskId === entry.nativeTaskId &&
    previous.durationMs === entry.durationMs &&
    previous.registeredAtMs === entry.registeredAtMs &&
    previous.createdRev === entry.createdRev
  ) {
    return;
  }
  tasks.delete(key);
  tasks.set(key, entry);
  if (previous?.reason && (previous.reason !== entry.reason || !isActive(entry))) {
    clearSettledReason(proxy, previous.reason);
  }
}

// Stop only proven members of the cleanup's scope. An open add call can
// correspond to several swarm workers, so retire its handle only when the
// last such task has settled.
function finishTasks(proxy, predicate, status) {
  const handles = new Set();
  for (const [key, entry] of [...proxy.directNativeTasks]) {
    if (!isActive(entry) || !predicate(entry)) continue;
    const endedAtMs =
      entry.name === "run_command" && entry.background
        ? Math.floor((proxy.directNativeNow ?? Date.now)())
        : undefined;
    rememberTask(proxy, key, {
      ...entry,
      task: { ...entry.task, status, ...(endedAtMs !== undefined ? { endedAtMs } : {}) },
    });
    handles.add(entry.handle);
  }
  for (const entry of proxy.directNativeTasks.values()) {
    if (isActive(entry)) handles.delete(entry.handle);
  }
  for (const handle of handles) proxy.directNativeOpenTools.delete(handle);
}

function observeTask(proxy, handle, sessionId, id, name, rawInput, update, previous) {
  const { status } = update;
  const [entityType, prefix, fallback] = TASK_TYPES.get(name);
  // Native children can reuse an owner's toolCallId. Keep ordinary IDs in
  // their native prefix form, qualifying only collisions in the owner view.
  let taskId = previous?.name === name ? previous.task.taskId : `${prefix}:${id}`;
  const occupied = (candidate) =>
    [...proxy.directNativeTasks].some(
      ([key, entry]) => key !== handle && entry.task.taskId === candidate,
    );
  if (occupied(taskId)) taskId = `${prefix}:${sessionId}:${id}`;
  if (occupied(taskId)) {
    proxy.directNativePinReasons.add("overflow");
    return;
  }
  const inferred = persistentReason(name, rawInput, status);
  // An announcement may omit the workflow wait argument. An explicit
  // synchronous input while its start is still open can refine that
  // provisional observation, unlike conflicting or delayed input.
  const openTool = proxy.directNativeOpenTools.get(handle);
  const synchronous =
    name === "run_workflow" &&
    openTool !== undefined &&
    openTool.rawInput?.WaitMsBeforeAsync === undefined &&
    Number(rawInput?.WaitMsBeforeAsync) > 0;
  const learnedId =
    nativeId(update.rawOutput) ?? nativeId(update.content) ?? previous?.nativeTaskId;
  const reason =
    (synchronous ? undefined : previous?.reason) ??
    ((inferred || (learnedId && name === "run_command" ? "daemon" : undefined)) &&
    mayHaveStarted(proxy, name, rawInput, update)
      ? (inferred ?? "daemon")
      : undefined);
  // A successful start call is not the end of a daemon, timer, or async
  // workflow. Failed/cancelled starts, on the other hand, settle their row.
  const taskStatus =
    (TERMINAL.has(status) && ["schedule", "run_command"].includes(name)
      ? immediateStatus(update, name)
      : undefined) ??
    (reason && status === "completed" ? "running" : (TERMINAL.get(status) ?? "running"));
  // Open ACP calls pin the worker, but are foreground until the provider
  // actually returns a background handle (or confirms a persistent start).
  // A requested daemon that exits inside its wait window is still foreground.
  const background =
    name !== "run_command" ||
    Boolean(
      previous?.background ||
        learnedId ||
        (reason && status === "completed" && taskStatus === "running"),
    );
  const exit =
    name === "run_command" && taskStatus !== "running"
      ? [outputText(update.rawOutput), outputText(update.content)]
          .join("\n")
          .match(/\bCommand exited with code (-?\d+)\./i)?.[1]
      : undefined;
  const endedAtMs =
    name === "run_command" && background && taskStatus !== "running"
      ? (previous?.task.endedAtMs ?? Math.floor((proxy.directNativeNow ?? Date.now)()))
      : undefined;
  const title = taskTitle(name, rawInput) ?? previous?.task.title ?? fallback;
  const durationSeconds = name === "schedule" ? scheduleDurationSeconds(rawInput) : undefined;
  const durationMs =
    previous?.durationMs ??
    (durationSeconds === undefined ? undefined : Math.round(durationSeconds * 1000));
  const registeredAtMs =
    previous?.registeredAtMs ??
    (name === "schedule" && status === "completed"
      ? Math.floor((proxy.directNativeNow ?? Date.now)())
      : undefined);
  rememberTask(proxy, handle, {
    handle,
    name,
    reason,
    background,
    sessionId,
    nativeTaskId: learnedId,
    durationMs,
    registeredAtMs,
    createdRev: nextObservation(proxy),
    task: {
      entityType,
      taskId,
      status: taskStatus,
      title,
      ...(exit !== undefined ? { outcome: `exit ${exit}` } : {}),
      ...(endedAtMs !== undefined ? { endedAtMs } : {}),
      ...taskMetadata(proxy, name, rawInput, title, previous?.task),
    },
  });
}

function swarmNames(proxy, input, id) {
  const name = typeof input?.name === "string" && input.name.trim() ? input.name : id;
  if (input?.n !== undefined && (!Number.isSafeInteger(input.n) || input.n < 1)) {
    proxy.directNativePinReasons.add("overflow");
  }
  const count = Math.max(
    1,
    Number.isSafeInteger(input?.n) ? input.n : 1,
    Array.isArray(input?.tasks) ? input.tasks.length : 1,
  );
  if (count > MAX_OPEN_TOOLS) proxy.directNativePinReasons.add("overflow");
  return count === 1 && input?.n === undefined && !Array.isArray(input?.tasks)
    ? [name]
    : Array.from({ length: Math.min(count, MAX_OPEN_TOOLS) }, (_, index) => `${name}-${index + 1}`);
}

function observeSwarm(proxy, handle, id, rawInput, update) {
  const { status } = update;
  if (status === "failed" || status === "cancelled") {
    finishTasks(
      proxy,
      (entry) => entry.reason === "swarm" && entry.handle === handle,
      TERMINAL.get(status),
    );
    return;
  }
  if (!mayHaveStarted(proxy, "swarm", rawInput, update)) return;
  for (const workerName of swarmNames(proxy, rawInput, id)) {
    const taskId = `swarm:${workerName}`;
    const previous = proxy.directNativeTasks.get(taskId);
    // A repeated or failed add of an existing worker cannot settle the
    // worker's original lifetime. Neither can a delayed add reply resurrect
    // a member which a completed kill already retired.
    if (previous && isActive(previous) && previous.handle !== handle) continue;
    if (
      previous &&
      !isActive(previous) &&
      previous.handle === handle &&
      update.sessionUpdate === "tool_call_update"
    )
      continue;
    const title = summary(workerName) ?? "Worker";
    rememberTask(proxy, taskId, {
      handle,
      name: "swarm",
      reason: "swarm",
      workerName,
      createdRev: nextObservation(proxy),
      task: {
        entityType: "subagent",
        taskId,
        status: "running",
        title,
        ...taskMetadata(
          proxy,
          "swarm",
          rawInput,
          title,
          previous?.handle === handle ? previous.task : undefined,
        ),
      },
    });
  }
}

function matchesId(entry, id) {
  return entry.task.taskId === id || entry.task.taskId.endsWith(`:${id}`);
}

function killTask(proxy, sessionId, id, status) {
  if (typeof id !== "string" || !id.trim()) return;
  const active = [...proxy.directNativeTasks.values()].filter(
    (entry) => isActive(entry) && entry.sessionId === sessionId,
  );
  const exact = active.filter((entry) => entry.nativeTaskId === id || entry.task.taskId === id);
  const matches = exact.length ? exact : active.filter((entry) => matchesId(entry, id));
  if (matches.length === 1) finishTasks(proxy, (entry) => entry === matches[0], status);
}

function inventory(content) {
  const text = outputText(content)
    .replace(/^(?:(?:Created|Completed) At:[^\n]*\n+)+/i, "")
    .trim();
  if (
    text === "[]" ||
    text === "{}" ||
    /^No background tasks are currently running\.$/i.test(text) ||
    /^(?:no (?:running|active) (?:background )?tasks|0 running tasks|running tasks:\s*(?:none|0|\[\s*\]))\.?$/i.test(
      text,
    )
  )
    return new Set();
  const header = text.match(/^You have (\d+) background task\(s\) currently running:\s*([\s\S]+)$/);
  if (!header) return undefined;
  try {
    const rows = JSON.parse(header[2]);
    if (
      !Array.isArray(rows) ||
      rows.length !== Number(header[1]) ||
      rows.some((row) => typeof row?.taskId !== "string" || !row.taskId.trim())
    )
      return undefined;
    const ids = new Set(rows.map((row) => row.taskId));
    return ids.size === rows.length ? ids : undefined;
  } catch {
    return undefined;
  }
}

function observeCleanup(proxy, sessionId, owner, name, rawInput, action, update, listStartRev) {
  if (name === "manage_task" && action === "kill") {
    const terminal = [outputText(update.rawOutput), outputText(update.content)]
      .join("\n")
      .match(/task is not running \(status: (DONE|COMPLETED|FAILED|CANCELLED|STOPPED)\)/);
    const status = terminal
      ? {
          DONE: "done",
          COMPLETED: "done",
          FAILED: "failed",
          CANCELLED: "stopped",
          STOPPED: "stopped",
        }[terminal[1]]
      : update.status === "completed"
        ? "stopped"
        : undefined;
    if (status && TERMINAL.has(update.status))
      killTask(proxy, sessionId, rawInput.TaskId ?? rawInput.task_id, status);
    return;
  }
  if (update.status !== "completed") return;
  if (name === "swarm" && action === "kill") {
    const worker = rawInput?.name;
    finishTasks(
      proxy,
      (entry) => entry.reason === "swarm" && (worker === undefined || worker === entry.workerName),
      "stopped",
    );
    if (proxy.directNativeSwarmWorkers.size === 0) proxy.directNativePinReasons.delete("swarm");
  } else if (name === "manage_subagents" && action === "kill_all") {
    finishTasks(proxy, (entry) => entry.name === "invoke_subagent", "stopped");
    for (const [handle, tool] of proxy.directNativeOpenTools) {
      if (tool.name === "invoke_subagent") proxy.directNativeOpenTools.delete(handle);
    }
  } else if (name === "manage_subagents" && action === "kill") {
    const ids = rawInput.ConversationIds ?? rawInput.conversation_ids;
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (typeof id !== "string" || !id.trim()) continue;
        const matches = [...proxy.directNativeTasks.values()].filter(
          (entry) => entry.name === "invoke_subagent" && isActive(entry) && matchesId(entry, id),
        );
        if (matches.length === 1) finishTasks(proxy, (entry) => entry === matches[0], "stopped");
      }
    }
  } else if (sessionId === owner && name === "manage_task" && action === "list") {
    const live = inventory(update.rawOutput) ?? inventory(update.content);
    if (!live || listStartRev === undefined) return;
    const reasons = new Set(["daemon", "schedule", "workflow"]);
    finishTasks(
      proxy,
      (entry) =>
        entry.sessionId === sessionId &&
        reasons.has(entry.reason) &&
        entry.createdRev <= listStartRev &&
        !proxy.directNativeOpenTools.has(entry.handle) &&
        (live.size === 0 || (entry.nativeTaskId && !live.has(entry.nativeTaskId))),
      "done",
    );
  }
}

function toolHandle(sessionId, id) {
  return typeof id === "string" && id ? `${sessionId}\u0000${id}` : undefined;
}

function taskForHandle(proxy, handle) {
  if (handle === undefined) return undefined;
  const task = proxy.directNativeTasks.get(handle);
  if (task) return task;
  // A swarm add owns several rows; prefer a still-active member when
  // resolving a late update of the originating tool call.
  let ended;
  for (const entry of proxy.directNativeTasks.values()) {
    if (entry.handle !== handle) continue;
    if (isActive(entry)) return entry;
    ended ??= entry;
  }
  return ended;
}

function observeBackgroundTool(proxy, sessionId, owner, turn, update) {
  if (!["tool_call", "tool_call_update"].includes(update.sessionUpdate)) return undefined;
  const id = update.toolCallId;
  const open = proxy.directNativeOpenTools;
  const handle = toolHandle(sessionId, id);
  const tracked = open.has(handle);
  const previous = taskForHandle(proxy, handle);
  const { name, rawInput } = directNativeToolProvenance(
    update,
    open.get(handle) ?? (sessionId === owner ? turn?.tools.get(id) : undefined) ?? previous,
  );
  const action = rawInput?.action ?? rawInput?.Action;
  const cleanup =
    (name === "swarm" && action === "kill") ||
    (name === "manage_subagents" && ["kill", "kill_all"].includes(action)) ||
    (name === "manage_task" && ["kill", "list"].includes(action));

  // Cleanup may retire a handle before its delayed terminal frame arrives.
  // Such an update is already accounted for, not a new autonomous task.
  if (
    update.sessionUpdate === "tool_call_update" &&
    !tracked &&
    previous &&
    previous.name === name &&
    !isActive(previous) &&
    TERMINAL.has(update.status)
  ) {
    return true;
  }
  const listStartRev =
    open.get(handle)?.listStartRev ??
    (name === "manage_task" &&
    action === "list" &&
    (update.sessionUpdate === "tool_call" || !TERMINAL.has(update.status))
      ? (proxy.directNativeObservationRev ?? 0)
      : undefined);
  if (cleanup)
    observeCleanup(proxy, sessionId, owner, name, rawInput, action, update, listStartRev);
  if (
    !TASK_TYPES.has(name) &&
    name !== "swarm" &&
    name !== "manage_subagents" &&
    !cleanup &&
    !tracked
  )
    return undefined;

  if (handle === undefined) {
    if (
      !TERMINAL.has(update.status) ||
      (persistentReason(name, rawInput, update.status) &&
        mayHaveStarted(proxy, name, rawInput, update))
    ) {
      proxy.directNativePinReasons.add("overflow");
    }
  } else if (TASK_TYPES.has(name)) {
    if (previous && isActive(previous) && previous.name !== name) {
      // Conflicting provenance is not proof that the earlier effect ended.
      proxy.directNativePinReasons.add("overflow");
    }
    const prior =
      previous?.name === name && (update.sessionUpdate === "tool_call_update" || isActive(previous))
        ? previous
        : undefined;
    observeTask(proxy, handle, sessionId, id, name, rawInput, update, prior);
  } else if (name === "swarm") {
    if (action === "add") observeSwarm(proxy, handle, id, rawInput, update);
    else if (previous?.reason === "swarm" && ["failed", "cancelled"].includes(update.status))
      finishTasks(
        proxy,
        (entry) => entry.reason === "swarm" && entry.handle === handle,
        TERMINAL.get(update.status),
      );
  }
  if (TERMINAL.has(update.status)) open.delete(handle);
  else if (handle === undefined || (!tracked && open.size >= MAX_OPEN_TOOLS)) {
    proxy.directNativePinReasons.add("overflow");
  } else open.set(handle, { name, rawInput, listStartRev });
  return tracked || Boolean(previous) || (cleanup && update.status === "completed");
}

function taskSnapshot(proxy) {
  const active = [];
  const ended = [];
  const foregroundEnded = [];
  const unrepresented = new Set(proxy.directNativeOpenTools.keys());
  let activeTaskCount = 0;
  for (const [key, entry] of proxy.directNativeTasks) {
    const background = entry.name !== "run_command" || entry.background;
    // Mark confirmed command membership on the wire so retained Web clients
    // can distinguish it from the legacy mixed foreground/background rows.
    const task =
      entry.name === "run_command" && background
        ? { ...entry.task, backgroundConfirmed: true }
        : entry.task;
    if (isActive(entry)) {
      activeTaskCount++;
      if (background) active.push(task);
      unrepresented.delete(entry.handle);
    } else (background ? ended : foregroundEnded).push([key, task]);
  }
  // Keep pin accounting and bounded tombstones independent of presentation.
  // A burst of foreground commands cannot displace real background history.
  const tombstones = foregroundEnded.concat(ended);
  for (const [key] of tombstones.slice(0, Math.max(0, tombstones.length - MAX_OPEN_TOOLS))) {
    proxy.directNativeTasks.delete(key);
  }
  const tasks = active
    .concat(
      ended
        .slice(-MAX_TASKS)
        .reverse()
        .map(([, task]) => task),
    )
    .slice(0, MAX_TASKS);
  return {
    tasks,
    activeTaskCount: activeTaskCount + unrepresented.size,
    backgroundCount: active.length,
  };
}

function oneShotTimerExpiry(proxy, sessionId, entry) {
  // An open registration must first settle through ACP. Do not schedule a
  // deadline for it yet: an overdue registration would otherwise busy-loop.
  if (
    isActive(entry) &&
    entry.sessionId === sessionId &&
    entry.name === "schedule" &&
    entry.task.taskKind === "timer" &&
    typeof entry.task.dueAtMs === "number" &&
    Number.isFinite(entry.task.dueAtMs) &&
    !proxy.directNativeOpenTools.has(entry.handle)
  ) {
    const registrationDeadline =
      typeof entry.registeredAtMs === "number" &&
      typeof entry.durationMs === "number" &&
      Number.isSafeInteger(entry.registeredAtMs + entry.durationMs)
        ? entry.registeredAtMs + entry.durationMs
        : entry.task.dueAtMs;
    return (
      Math.max(entry.task.dueAtMs, registrationDeadline) +
      (proxy.directNativeTimerGraceMs ?? DEFAULT_ONE_SHOT_TIMER_GRACE_MS)
    );
  }
}

function reconcileExpiredTimers(proxy, sessionId) {
  const now = Math.floor((proxy.directNativeNow ?? Date.now)());
  finishTasks(
    proxy,
    (entry) => now >= (oneShotTimerExpiry(proxy, sessionId, entry) ?? Infinity),
    "done",
  );
}

function clearTimerReconciliation(proxy) {
  if (proxy.directNativeTimerHandle !== undefined) {
    (proxy.directNativeClearTimeout ?? clearTimeout)(proxy.directNativeTimerHandle);
    proxy.directNativeTimerHandle = undefined;
  }
}

function scheduleTimerReconciliation(proxy, sessionId) {
  clearTimerReconciliation(proxy);
  let earliest = Infinity;
  for (const entry of proxy.directNativeTasks.values()) {
    earliest = Math.min(earliest, oneShotTimerExpiry(proxy, sessionId, entry) ?? Infinity);
  }
  if (!Number.isFinite(earliest)) return;
  const now = Math.floor((proxy.directNativeNow ?? Date.now)());
  const delay = Math.max(0, Math.min(2_147_483_647, earliest - now));
  const handle = (proxy.directNativeSetTimeout ?? setTimeout)(() => {
    // Ignore a callback superseded by later observations or session close.
    if (proxy.directNativeTimerHandle !== handle) return;
    proxy.directNativeTimerHandle = undefined;
    if (!proxy.closing && proxy.directNativeModeFile.owner === sessionId) {
      settleDirectNativeActivity(proxy, sessionId);
    }
  }, delay);
  proxy.directNativeTimerHandle = handle;
  handle.unref?.();
}

function publish(proxy, params) {
  const signature = JSON.stringify(params);
  if (signature === proxy.directNativeLastActivity?.signature) return;
  proxy.directNativeLastActivity = { signature, sessionId: params.sessionId };
  proxy.client({ jsonrpc: "2.0", method: "_cowboy/direct_native_activity", params });
}

function hasRunningCowboyChild(proxy, sessionId) {
  const children = proxy.subagents?.children;
  if (!(children instanceof Map)) return false;
  for (const child of children.values()) {
    if (child?.parent === sessionId && (child.state === "starting" || child.state === "running")) {
      return true;
    }
  }
  return false;
}

export function pinDirectNativeActivity(proxy, sessionId) {
  if (
    typeof sessionId !== "string" ||
    proxy.closing ||
    proxy.directNativeModeFile.owner !== sessionId
  )
    return;
  proxy.directNativePinReasons.add("cowboy_child");
  settleDirectNativeActivity(proxy, sessionId);
}

export function releaseDirectNativeActivity(proxy, sessionId) {
  const observed = proxy.directNativeLastActivity !== undefined;
  clearTimerReconciliation(proxy);
  proxy.directNativePinned = false;
  finishTasks(proxy, () => true, "stopped");
  proxy.directNativeOpenTools.clear();
  proxy.directNativePinReasons.clear();
  proxy.directNativeTasks.clear();
  proxy.directNativeSwarmWorkers.clear();
  // A never-observed session has no membership to retire. Keep the legacy
  // close frame for that case; any observed membership gets an explicit reset.
  publish(proxy, {
    sessionId,
    state: "idle",
    ...(observed ? { knownCount: 0, tasks: [] } : {}),
  });
  proxy.directNativeLastActivity = undefined;
}

export function settleDirectNativeActivity(proxy, sessionId, promptEnded = false) {
  if (proxy.directNativeModeFile.owner !== sessionId || proxy.closing) return;
  if (
    proxy.directNativePinReasons.has("cowboy_child") &&
    !hasRunningCowboyChild(proxy, sessionId)
  ) {
    proxy.directNativePinReasons.delete("cowboy_child");
  }
  reconcileExpiredTimers(proxy, sessionId);
  // A still-open owner command at the prompt boundary demonstrably outlived
  // foreground execution even if this version of the provider omitted an ID.
  if (promptEnded) {
    for (const entry of proxy.directNativeTasks.values()) {
      const wait = proxy.directNativeOpenTools.get(entry.handle)?.rawInput?.WaitMsBeforeAsync;
      if (
        entry.name === "run_command" &&
        entry.sessionId === sessionId &&
        isActive(entry) &&
        !(Number(wait) > 0)
      )
        entry.background = true;
    }
  }
  const { tasks, activeTaskCount, backgroundCount } = taskSnapshot(proxy);
  scheduleTimerReconciliation(proxy, sessionId);
  const hasIndeterminate = proxy.directNativePinReasons.size > 0;
  const state = hasIndeterminate || activeTaskCount > 0 ? "active" : "idle";
  const knownCount = hasIndeterminate ? null : activeTaskCount;
  // Report task changes immediately; retain the local recycle/owner-change
  // latch until the prompt (including any reservation) has also settled.
  if (state === "active") proxy.directNativePinned = true;
  else if (!proxy.turns.size && !proxy.reservedTurns.size) proxy.directNativePinned = false;
  if (state === "idle" && tasks.length === 0 && proxy.directNativeLastActivity === undefined)
    return;
  publish(proxy, {
    sessionId,
    state,
    knownCount,
    // knownCount is the recycle pin level, not necessarily dock activity.
    // Older readers ignore this optional field; newer readers retain the
    // legacy fallback when talking to an older adapter.
    ...(knownCount !== null && backgroundCount !== knownCount ? { backgroundCount } : {}),
    tasks,
  });
}

export function observeDirectNativeActivity(proxy, { sessionId, update } = {}) {
  if (!EXECUTION_UPDATES.has(update?.sessionUpdate) || proxy.closing) return;
  // The direct-native worker is dedicated to one opened root. Native
  // children need not be registered with the (remote-only) Subagents class.
  const owner = proxy.directNativeModeFile.owner;
  if (typeof owner !== "string" || typeof sessionId !== "string") return;
  // Historical tool announcements and messages on open are not execution.
  if (
    proxy.hasActiveReopen(owner) ||
    [...proxy.pending.values()].some(({ method }) =>
      ["session/new", "session/load", "session/resume"].includes(method),
    )
  )
    return;
  const turn = proxy.turns.get(owner) ?? proxy.turns.get(sessionId);
  const reserved = proxy.reservedTurns.has(owner) || proxy.reservedTurns.has(sessionId);
  const handle = toolHandle(sessionId, update.toolCallId);
  if (
    reserved &&
    !turn &&
    !proxy.directNativeOpenTools.has(handle) &&
    !taskForHandle(proxy, handle)
  )
    return;
  if (turn && !["tool_call", "tool_call_update"].includes(update.sessionUpdate)) return;
  const accounted = observeBackgroundTool(proxy, sessionId, owner, turn, update);
  if (turn && accounted === undefined) return;
  if (!turn && !accounted) proxy.directNativePinReasons.add("unsolicited");
  settleDirectNativeActivity(proxy, owner);
}
