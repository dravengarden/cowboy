import { defineSpecConfig } from "vasco/dsl";

export default defineSpecConfig({
  version: 1,
  visibility: "private",
  areas: {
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
