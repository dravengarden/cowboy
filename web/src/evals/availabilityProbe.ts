import { EvalsReadError, evalsReads } from "./api/evalsApi";
import type { EvalsAvailability } from "./route";

export async function probeAvailability(
  publish: (value: EvalsAvailability) => void,
): Promise<void> {
  try {
    const health = await evalsReads.health();
    publish(health.mode === "off" ? "off" : "available");
  } catch (error) {
    if (error instanceof EvalsReadError && error.status === 403) publish("forbidden");
    else if (error instanceof EvalsReadError && error.code === "evals_off") publish("off");
    // A transient failure proves nothing; the entry points stay visible.
  }
}
