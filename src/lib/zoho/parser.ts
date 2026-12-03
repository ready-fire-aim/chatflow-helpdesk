import {
  parseEmailAddress,
  parseEmailList,
  sanitizeEmailHtml,
  type ParsedAttachmentInfo,
  type ParsedEmailMessage,
} from "@/lib/gmail/parser";
import {
  zohoTimeToMs,
  type ZohoMessageContent,
  type ZohoMessageSummary,
} from "./client";

function parseHeaderBlock(raw?: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!raw) return map;
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let current = "";
  for (const line of lines) {
    if (/^\s/.test(line) && current) {
      map[current] = `${map[current]} ${line.trim()}`.trim();
      continue;
    }
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    current = line.slice(0, idx).trim().toLowerCase();
    map[current] = line.slice(idx + 1).trim();
  }
  return map;
}

export function parseZohoMessage(params: {
  summary: ZohoMessageSummary;
  content: ZohoMessageContent;
  attachments?: ParsedAttachmentInfo[];
}): ParsedEmailMessage {
  const headers = parseHeaderBlock(params.content.header);
  const fromRaw =
    params.content.fromAddress ||
    params.summary.fromAddress ||
    headers.from ||
    "unknown@unknown";
  const from = parseEmailAddress(fromRaw);

  const toRaw =
    params.content.toAddress || params.summary.toAddress || headers.to || "";
  const ccRaw =
    params.content.ccAddress || params.summary.ccAddress || headers.cc || "";
  const bccRaw =
    params.content.bccAddress ||
    params.summary.bccAddress ||
    headers.bcc ||
    "";

  const htmlRaw = params.content.content || "";
  const looksHtml = /<\/?[a-z][\s\S]*>/i.test(htmlRaw);
  const bodyHtml = looksHtml
    ? sanitizeEmailHtml(htmlRaw)
    : htmlRaw
      ? `<pre>${htmlRaw}</pre>`
      : "";
  const bodyText = looksHtml
    ? htmlRaw
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : htmlRaw || params.summary.summary || "";

  const receivedMs = zohoTimeToMs(
    params.content.receivedTime ||
      params.summary.receivedTime ||
      params.summary.sentDateInGMT
  );
  const date = new Date(receivedMs);
  const messageKey = String(params.summary.messageId);

  return {
    gmailMessageId: `zoho:${messageKey}`,
    gmailThreadId: `zoho-thread:${messageKey}`,
    internalDate: date,
    subject:
      params.content.subject ||
      params.summary.subject ||
      "(No Subject)",
    from,
    to: parseEmailList(toRaw),
    cc: parseEmailList(ccRaw),
    bcc: parseEmailList(bccRaw),
    date,
    rfcMessageId:
      params.summary.messageId2 ||
      headers["message-id"] ||
      undefined,
    inReplyTo: headers["in-reply-to"],
    references: headers.references,
    outlookThreadIndex: headers["thread-index"],
    outlookThreadTopic: headers["thread-topic"],
    bodyHtml,
    bodyText: bodyText || params.summary.summary || "",
    bodySnippet: params.summary.summary || bodyText.slice(0, 240),
    rawHeaders: headers,
    attachments: params.attachments || [],
  };
}
