import {
  sanitizeEmailHtml,
  type ParsedAttachmentInfo,
  type ParsedEmailMessage,
} from "@/lib/gmail/parser";
import type { GraphAttachment, GraphMailAddress, GraphMessage } from "./client";

function recipientEmails(list?: GraphMailAddress[]): string[] {
  return (list || [])
    .map((r) => (r.emailAddress?.address || "").trim().toLowerCase())
    .filter(Boolean);
}

function headerMap(
  headers?: Array<{ name?: string; value?: string }>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers || []) {
    const name = (h.name || "").trim().toLowerCase();
    if (!name || h.value == null) continue;
    map[name] = h.value;
  }
  return map;
}

function findHeader(
  map: Record<string, string>,
  ...names: string[]
): string | undefined {
  for (const name of names) {
    const v = map[name.toLowerCase()];
    if (v) return v;
  }
  return undefined;
}

export function parseGraphAttachments(
  attachments: GraphAttachment[]
): ParsedAttachmentInfo[] {
  return attachments
    .filter((a) => a["@odata.type"] !== "#microsoft.graph.referenceAttachment")
    .map((a) => {
      const dataBuffer = a.contentBytes
        ? Buffer.from(a.contentBytes, "base64")
        : undefined;
      return {
        filename: a.name || "attachment",
        mimeType: a.contentType || "application/octet-stream",
        size: a.size || dataBuffer?.length || 0,
        attachmentId: a.id,
        contentId: a.contentId || undefined,
        isInline: Boolean(a.isInline),
        dataBuffer,
      };
    });
}

/**
 * Convert a Microsoft Graph message into the shared ParsedEmailMessage shape.
 * Graph ids are stored in gmailMessageId / gmailThreadId as opaque provider ids.
 */
export function parseGraphMessage(
  message: GraphMessage,
  attachments: GraphAttachment[] = []
): ParsedEmailMessage {
  const headers = headerMap(message.internetMessageHeaders);
  const fromAddress = (
    message.from?.emailAddress?.address ||
    findHeader(headers, "from") ||
    "unknown@unknown"
  )
    .trim()
    .toLowerCase();
  const fromName =
    message.from?.emailAddress?.name || fromAddress.split("@")[0] || "Unknown";

  const contentType = (message.body?.contentType || "text").toLowerCase();
  const rawBody = message.body?.content || "";
  const bodyHtml =
    contentType === "html" ? sanitizeEmailHtml(rawBody) : "";
  const bodyText =
    contentType === "text"
      ? rawBody
      : rawBody
          .replace(/<style[\s\S]*?<\/style>/gi, "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();

  const dateIso =
    message.receivedDateTime || message.sentDateTime || new Date().toISOString();
  const date = new Date(dateIso);

  return {
    gmailMessageId: `outlook:${message.id}`,
    gmailThreadId: `outlook-thread:${message.conversationId || message.id}`,
    internalDate: date,
    subject: message.subject || "(No Subject)",
    from: { name: fromName, email: fromAddress },
    to: recipientEmails(message.toRecipients),
    cc: recipientEmails(message.ccRecipients),
    bcc: recipientEmails(message.bccRecipients),
    date,
    rfcMessageId:
      message.internetMessageId ||
      findHeader(headers, "message-id") ||
      undefined,
    inReplyTo: findHeader(headers, "in-reply-to"),
    references: findHeader(headers, "references"),
    outlookThreadIndex: findHeader(headers, "thread-index"),
    outlookThreadTopic: findHeader(headers, "thread-topic"),
    bodyHtml: bodyHtml || (bodyText ? `<pre>${bodyText}</pre>` : ""),
    bodyText: bodyText || message.bodyPreview || "",
    bodySnippet: message.bodyPreview || bodyText.slice(0, 240),
    rawHeaders: headers,
    attachments: parseGraphAttachments(attachments),
  };
}
