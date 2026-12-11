import { apiFetch, apiReadBody } from "../api/httpClient";
import { type Attachment, fileToAttachment } from "../attachments";

/** A standalone document must retain its image bytes even if its originating
 * Session is later purged and that Session's artifacts are collected. */
export async function independentAttachments(
  attachments: readonly Attachment[],
): Promise<Attachment[]> {
  return Promise.all(attachments.map(async (attachment) => {
    if (
      attachment.isImage && attachment.previewUrl?.startsWith("/api/artifacts/")
    ) {
      const response = await apiFetch(attachment.previewUrl);
      if (!response.ok) {
        throw new Error(
          `Could not preserve ${attachment.name}; the source has been kept`,
        );
      }
      const blob = await apiReadBody(response, () => response.blob(), true, "http");
      return fileToAttachment(
        new File([blob], attachment.name, { type: attachment.mimeType }),
        attachment.id,
      );
    }
    if (attachment.pending) {
      throw new Error(
        "Wait for attachments to finish before recovering this draft",
      );
    }
    return attachment;
  }));
}
