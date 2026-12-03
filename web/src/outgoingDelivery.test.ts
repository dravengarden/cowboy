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

test("the queue head the Hub sends next is outgoing while no turn runs", () => {
  const queue = [row("a"), row("b")];
  assertEquals(outgoingQueueRows(idle, queue, open).map((r) => r.id), ["a", "b"]);
  assertEquals(outgoingQueueRows({ ...idle, status: "starting" }, queue, open).length, 2);
  assertEquals(outgoingQueueRows({ ...idle, status: "exited" }, queue, open).length, 2);
});

test("a running turn, a paused or held queue, or a staged agent keep rows in the Queue panel", () => {
  const queue = [row("a")];
  assertEquals(outgoingQueueRows({ ...idle, status: "busy" }, queue, open), []);
  assertEquals(outgoingQueueRows({ ...idle, paused: true }, queue, open), []);
  assertEquals(outgoingQueueRows(idle, queue, { ...open, held: true }), []);
  assertEquals(outgoingQueueRows(idle, queue, { ...open, agentSwitchPending: true }), []);
  assertEquals(outgoingQueueRows(undefined, queue, open), []);
});

test("the outgoing run stops at the first row the panel must own", () => {
  const peer = { kind: "peer", from_session: "s" } as const;
  assertEquals(outgoingQueueRows(idle, [row("a"), row("b", { status: "failed" }), row("c")], open).map((r) => r.id), ["a"]);
  assertEquals(outgoingQueueRows(idle, [row("a", { serverOrigin: peer }), row("b")], open), []);
  assertEquals(outgoingQueueRows(idle, [row("a"), row("b", { wrapUp: true })], open).map((r) => r.id), ["a"]);
  assertEquals(outgoingQueueRows(idle, [{ ...row("legacy"), serverOrigin: undefined }], open), []);
});

test("the wait names the disconnected Machine before resources or lifecycle", () => {
  assertEquals(outgoingWait({ ...idle, resource_wait: "Waiting for resources" }, [machine(false)]), {
    label: "Waiting for Machine ovh to reconnect",
    tone: "waiting",
  });
  assertEquals(outgoingWait(idle, [machine(false, "updating")]).label, "Waiting for Machine ovh to finish updating");
  assertEquals(outgoingWait({ ...idle, resource_wait: "Waiting for resources" }, [machine(true)]), {
    label: "Waiting for resources",
    tone: "waiting",
  });
  assertEquals(outgoingWait({ ...idle, status: "starting" }, [machine(true)]).label, "Starting the agent…");
  assertEquals(outgoingWait(idle, [machine(true)]), { label: "Sending…", tone: "progress" });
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

test("a row still queued but no longer outgoing returns to the panel at once", () => {
  const a = row("a");
  assertEquals(retainDepartedOutgoing([a], [], [a], [], () => false, 1_000), []);
});
