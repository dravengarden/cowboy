import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  machineWait,
  OUTGOING_ECHO_GRACE_MS,
  type OutgoingSession,
  outgoingQueueRows,
  outgoingWait,
  retainDepartedOutgoing,
} from "./outgoingDelivery.ts";
import type { MachineSummary } from "./protocol.ts";
import type { QueuedMessage } from "./store/types.ts";

const owner = { kind: "owner" } as const;

function row(id: string, extra: Partial<QueuedMessage> = {}): QueuedMessage {
  return { id, text: id, attachments: [], cmid: `c-${id}`, serverOrigin: owner, ...extra };
}

function machine(connected: boolean, status: MachineSummary["status"] = connected ? "online" : "reconnecting"): MachineSummary {
  return {
    id: "ovh",
    display_name: "ovh",
    platform: "linux",
    architecture: "x86_64",
    status,
    local: false,
    connected,
    schedulable: true,
    workspaces: [],
    components: [],
  } as unknown as MachineSummary;
}

const idle: OutgoingSession = { status: "running", machine_id: "ovh" };
const open = { held: false, agentSwitchPending: false };
const online = [machine(true)];

test("the queue head the Hub sends by itself is mirrored as outgoing", () => {
  const queue = [row("a"), row("b")];
  assertEquals(outgoingQueueRows(idle, queue, online, open).map((r) => r.id), ["a", "b"]);
  assertEquals(outgoingQueueRows({ ...idle, status: "starting" }, queue, online, open).length, 2);
});

test("a stopped agent is mirrored only while the Hub defers dispatch itself", () => {
  const queue = [row("a")];
  const exited: OutgoingSession = { ...idle, status: "exited" };
  assertEquals(outgoingQueueRows(exited, queue, online, open), []);
  assertEquals(outgoingQueueRows({ ...idle, status: "crashed" }, queue, online, open), []);
  assertEquals(outgoingQueueRows(exited, queue, [machine(false)], open).length, 1);
  assertEquals(outgoingQueueRows({ ...exited, resource_wait: "Waiting for resources" }, queue, online, open).length, 1);
});

test("a running turn, a paused or held queue, or a staged agent mirror nothing", () => {
  const queue = [row("a")];
  assertEquals(outgoingQueueRows({ ...idle, status: "busy" }, queue, [machine(false)], open), []);
  assertEquals(outgoingQueueRows({ ...idle, paused: true }, queue, online, open), []);
  assertEquals(outgoingQueueRows(idle, queue, online, { ...open, held: true }), []);
  assertEquals(outgoingQueueRows(idle, queue, online, { ...open, agentSwitchPending: true }), []);
  assertEquals(outgoingQueueRows(undefined, queue, online, open), []);
});

test("the outgoing run stops at the first row a mirror cannot track", () => {
  const peer = { kind: "peer", from_session: "s" } as const;
  assertEquals(outgoingQueueRows(idle, [row("a"), row("b", { status: "failed" }), row("c")], online, open).map((r) => r.id), ["a"]);
  assertEquals(outgoingQueueRows(idle, [row("a", { serverOrigin: peer }), row("b")], online, open), []);
  assertEquals(outgoingQueueRows(idle, [row("a"), row("b", { wrapUp: true })], online, open).map((r) => r.id), ["a"]);
  assertEquals(outgoingQueueRows(idle, [{ ...row("legacy"), serverOrigin: undefined }], online, open), []);
  assertEquals(outgoingQueueRows(idle, [{ ...row("anon"), cmid: undefined }], online, open), []);
});

test("the wait names the disconnected Machine before resources or lifecycle", () => {
  assertEquals(outgoingWait({ ...idle, resource_wait: "Waiting for resources" }, [machine(false)]), {
    label: "Waiting for Machine ovh to reconnect",
    tone: "waiting",
  });
  assertEquals(outgoingWait(idle, [machine(false, "updating")]).label, "Waiting for Machine ovh to finish updating");
  assertEquals(outgoingWait({ ...idle, resource_wait: "Waiting for resources" }, online), {
    label: "Waiting for resources",
    tone: "waiting",
  });
  assertEquals(outgoingWait({ ...idle, status: "starting" }, online).label, "Starting the agent…");
  assertEquals(outgoingWait(idle, online), { label: "Sending…", tone: "progress" });
});

test("an unknown or local Machine never claims a wait", () => {
  assertEquals(machineWait(idle, []), null);
  assertEquals(machineWait({ machine_id: "local" }, [machine(false)]), null);
  assertEquals(machineWait({}, [machine(false)]), null);
});

test("a row that left the queue lingers until its echo, a draft, or the grace ends", () => {
  const a = row("a");
  const notEchoed = (): boolean => false;
  const lingering = retainDepartedOutgoing([a], [], [], [], notEchoed, 1_000);
  assertEquals(lingering.map((item) => item.row.id), ["a"]);
  assertEquals(retainDepartedOutgoing([], lingering, [], [], (r) => r.id === "a", 1_100), []);
  assertEquals(retainDepartedOutgoing([], lingering, [], [{ ...a, id: "draft-1" }], notEchoed, 1_100), []);
  assertEquals(retainDepartedOutgoing([], lingering, [], [], notEchoed, 1_000 + OUTGOING_ECHO_GRACE_MS), []);
  assertEquals(retainDepartedOutgoing([], lingering, [], [], notEchoed, 2_000).length, 1);
});

test("a row still queued, or requeued under a new id, never lingers twice", () => {
  const a = row("a");
  assertEquals(retainDepartedOutgoing([a], [], [a], [], () => false, 1_000), []);
  assertEquals(retainDepartedOutgoing([a], [], [{ ...a, id: "a-requeued" }], [], () => false, 1_000), []);
  const once = retainDepartedOutgoing([a], [], [], [], () => false, 1_000);
  assertEquals(retainDepartedOutgoing([a], once, [], [], () => false, 1_100).map((item) => item.leftAt), [1_000]);
});
