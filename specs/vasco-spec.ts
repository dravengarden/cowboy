import { defineSpecConfig } from "vasco/dsl";

export default defineSpecConfig({
  version: 1,
  visibility: "private",
  areas: {
    "model-routing": {
      paths: [
        "models/**",
        "components/server-runtime/src/server/managed_calls/selection.rs",
        "components/server-runtime/src/server/managed_calls/selection/**",
        "components/server-runtime/src/server/model_catalog.rs",
        "components/server-agent-api/src/server/agent_api/actions.rs",
        "components/server-agent-api/src/server/agent_api/control/delegate.rs",
        "components/store/src/store/preferences/skills.rs",
        "components/server-runtime/src/server/managed_calls/coordinator/*_gate.rs",
        "components/server-runtime/src/server/managed_calls/coordinator/review_routing.rs",
        "components/server-runtime/src/server/session_api/delegation_creation.rs",
        ".agents/skills/model-intel/**",
      ],
      specs: ["specs/architecture/model-routing.md"],
    },
    "spec-review": {
      paths: [
        "web/src/desktop/artifacts/**",
        "web/src/desktop/docReview/**",
        "web/src/api/specReviewApi.ts",
        "web/src/api/docTranslationApi.ts",
        "components/server-runtime/src/server/spec_review*",
        "components/server-runtime/src/server/doc_translation*",
      ],
      specs: ["specs/ui/spec-review.md", "specs/domains/doc-translation.md"],
      requireSpec: true,
    },
  },
  bloatLimits: {
    maxLines: 300,
    maxReqs: 25,
  },
});
