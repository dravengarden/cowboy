import type { OutgoingWait } from "../outgoingDelivery";
import type { QueuedMessage } from "../store/types";

/** A prompt at the transcript tail that has not been echoed yet: a local
 *  optimistic send, or a confirmed server queue row the Hub sends next
 *  (`outgoing` names what it is waiting for). Presentation only. */
export type PendingTranscriptMessage = QueuedMessage & { outgoing?: OutgoingWait };
