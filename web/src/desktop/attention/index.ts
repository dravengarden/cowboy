// Public Desktop-only integration seam for Wave 3 (stage) and Wave 4 (Run
// Config Context / Editor & Keys). Keep Mobile's shared overlays unchanged.
export { DesktopAttentionProvider } from "./DesktopAttentionProvider";
export { DesktopAttentionBanner, DesktopAttentionBannerView } from "./DesktopAttentionBanner";
export { DesktopAttentionRequestCard } from "./DesktopAttentionRequestCard";
export { DesktopDelegatedQuestions } from "./DesktopDelegatedQuestions";
export { DesktopCallCleanup, DesktopCallCleanupView } from "./DesktopCallCleanup";
export { useDesktopAttention, useDesktopAttentionSummary } from "./attentionContext";
export {
  useDesktopAttentionController,
  type DesktopAttentionOptions,
} from "./useDesktopAttentionController";
export {
  useDesktopDelegatedQuestionCount,
  useDesktopDelegatedQuestionsController,
} from "./useDesktopDelegatedQuestionsController";
export { useDesktopCallCleanupController } from "./useDesktopCallCleanupController";
export { type DesktopAttentionNavigation } from "./attentionJump";
export { type VisibleAttentionPane } from "./attentionQueue";
export { type AttentionRequest } from "./attentionRequests";
export {
  ATTENTION_RETURN_OPTIONS,
  type AttentionReturn,
  getAttentionReturn,
  setAttentionReturn,
  useAttentionReturn,
} from "./attentionReturn";
