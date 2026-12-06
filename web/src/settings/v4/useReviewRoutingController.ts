import { fetchAgentTools, useRemoteDocument } from "../../agentTools";

export function useReviewRoutingController() {
  const { value, error } = useRemoteDocument(fetchAgentTools, "agent-tools");
  return { routing: value?.catalog.review_routing, error, loading: !value && !error };
}
