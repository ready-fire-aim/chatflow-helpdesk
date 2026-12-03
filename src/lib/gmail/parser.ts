import {
  GmailMessagePart,
  GmailMessagePayload,
  GmailMessageResponse,
} from "./client";

export interface ParsedEmailAddress {
  name: string;
  email: string;
}

export interface ParsedAttachmentInfo {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId?: string;
  contentId?: string;
  isInline: boolean;
  dataBuffer?: Buffer;
}

export interface ParsedEmailMessage {
  gmailMessageId: string;
  gmailThreadId: string;
  historyId?: string;
  labelIds?: string[];
  internalDate: Date;
  subject: string;
  from: ParsedEmailAddress;
  to: string[];
  cc: string[];
  bcc: string[];
  date: Date;
  rfcMessageId?: string;
  inReplyTo?: string;
  references?: string;
  outlookThreadIndex?: string;
  outlookThreadTopic?: string;
  bodyHtml: string;
  bodyText: string;
  bodySnippet: string;
  rawHeaders: Record<string, string>;
  attachments: ParsedAttachmentInfo[];
}

/**
 * Parses an email address string formatted like "John Doe <john@example.com>" or "john@example.com"
 */
export function parseEmailAddress(raw: string): ParsedEmailAddress {
  const trimmed = (raw || "").trim();
  const match = trimmed.match(/^(?:"?([^"]*)"?\s)?(?:<([^>]+)>|([^<>\s]+))$/);

  if (match) {
    const name = (match[1] || "").trim();
    const email = (match[2] || match[3] || "").trim().toLowerCase();
    return { name: name || email.split("@")[0], email };
  }

  return { name: trimmed.split("@")[0], email: trimmed.toLowerCase() };
}

/**
 * Parses a comma-separated list of email addresses.
 */
export function parseEmailList(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(/,\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((addr) => parseEmailAddress(addr).email)
    .filter(Boolean);
}

/**
 * Simple, robust HTML sanitizer for email bodies.
 * Strips script, iframe, embed, and active event handlers while preserving layout and images.
 */
export function sanitizeEmailHtml(html: string): string {
  if (!html) return "";

  let cleaned = html
    // Remove script tags and contents
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    // Remove style tags that could alter global page styles
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    // Remove iframe, object, embed
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    // Remove event handlers (onclick, onload, onerror, etc.)
    .replace(/\s+on[a-z]+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, "")
    // Remove javascript: pseudo-protocols in href and src
    .replace(/\s+(?:href|src)\s*=\s*['"]\s*javascript:[^'"]*['"]/gi, "");

  // Wrap Gmail / Outlook blockquotes for clean UI collapsible display
  cleaned = cleaned
    .replace(
      /<div class="gmail_quote"/gi,
      '<div class="email-quote-block border-l-2 border-slate-300 pl-3 my-2 text-slate-500"'
    )
    .replace(
      /<blockquote/gi,
      '<blockquote class="email-quote-block border-l-2 border-slate-300 pl-3 my-2 text-slate-500"'
    );

  return cleaned.trim();
}

/**
 * Recursively traverses Gmail message payload parts to extract body content and attachments.
 */
function extractParts(
  part: GmailMessagePart,
  result: {
    htmlBodies: string[];
    textBodies: string[];
    attachments: ParsedAttachmentInfo[];
  }
) {
  const mimeType = (part.mimeType || "").toLowerCase();
  const filename = part.filename || "";
  const headers = part.headers || [];

  const contentIdHeader = headers.find(
    (h) => h.name.toLowerCase() === "content-id"
  );
  const contentId = contentIdHeader
    ? contentIdHeader.value.replace(/^<|>$/g, "")
    : undefined;

  const contentDispositionHeader = headers.find(
    (h) => h.name.toLowerCase() === "content-disposition"
  );
  const isInline =
    Boolean(contentId) ||
    Boolean(
      contentDispositionHeader &&
        contentDispositionHeader.value.toLowerCase().includes("inline")
    );

  // Check if this part is an attachment
  if (filename || (part.body && part.body.attachmentId)) {
    let dataBuffer: Buffer | undefined;
    if (part.body?.data) {
      dataBuffer = Buffer.from(part.body.data, "base64url");
    }

    result.attachments.push({
      filename: filename || `attachment-${result.attachments.length + 1}`,
      mimeType: mimeType || "application/octet-stream",
      size: part.body?.size || (dataBuffer ? dataBuffer.length : 0),
      attachmentId: part.body?.attachmentId,
      contentId,
      isInline,
      dataBuffer,
    });
    return;
  }

  // Text / HTML body parts
  if (mimeType === "text/html" && part.body?.data) {
    const decoded = Buffer.from(part.body.data, "base64url").toString("utf8");
    result.htmlBodies.push(decoded);
  } else if (mimeType === "text/plain" && part.body?.data) {
    const decoded = Buffer.from(part.body.data, "base64url").toString("utf8");
    result.textBodies.push(decoded);
  }

  // Traverse nested multipart children
  if (part.parts && Array.isArray(part.parts)) {
    for (const subPart of part.parts) {
      extractParts(subPart, result);
    }
  }
}

/**
 * Parses a full Gmail API message into a structured, sanitized domain object.
 */
export function parseGmailMessage(msg: GmailMessageResponse): ParsedEmailMessage {
  const payload = msg.payload || ({} as GmailMessagePayload);
  const headersList = payload.headers || [];

  const rawHeaders: Record<string, string> = {};
  for (const h of headersList) {
    rawHeaders[h.name.toLowerCase()] = h.value;
  }

  const subject = rawHeaders["subject"] || "(No Subject)";
  const fromRaw = rawHeaders["from"] || "unknown@unknown.com";
  const from = parseEmailAddress(fromRaw);
  const to = parseEmailList(rawHeaders["to"] || "");
  const cc = parseEmailList(rawHeaders["cc"] || "");
  const bcc = parseEmailList(rawHeaders["bcc"] || "");

  const rfcMessageId = rawHeaders["message-id"];
  const inReplyTo = rawHeaders["in-reply-to"];
  const references = rawHeaders["references"];
  const outlookThreadIndex = rawHeaders["thread-index"];
  const outlookThreadTopic = rawHeaders["thread-topic"];

  let date = new Date();
  if (rawHeaders["date"]) {
    const parsedDate = new Date(rawHeaders["date"]);
    if (!isNaN(parsedDate.getTime())) {
      date = parsedDate;
    }
  } else if (msg.internalDate) {
    date = new Date(Number(msg.internalDate));
  }

  const partsExtraction = {
    htmlBodies: [] as string[],
    textBodies: [] as string[],
    attachments: [] as ParsedAttachmentInfo[],
  };

  extractParts(payload, partsExtraction);

  let bodyHtml = partsExtraction.htmlBodies.join("<br/><hr/><br/>");
  let bodyText = partsExtraction.textBodies.join("\n\n");

  // Fallback: If only text was provided, convert newlines to HTML paragraphs
  if (!bodyHtml && bodyText) {
    bodyHtml = bodyText
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`)
      .join("");
  }

  // Fallback: If only HTML was provided, strip tags for plaintext fallback
  if (!bodyText && bodyHtml) {
    bodyText = bodyHtml
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const sanitizedHtml = sanitizeEmailHtml(bodyHtml);
  const snippet = msg.snippet || bodyText.slice(0, 240);

  return {
    gmailMessageId: msg.id,
    gmailThreadId: msg.threadId,
    historyId: msg.historyId,
    labelIds: msg.labelIds || [],
    internalDate: msg.internalDate ? new Date(Number(msg.internalDate)) : date,
    subject,
    from,
    to,
    cc,
    bcc,
    date,
    rfcMessageId,
    inReplyTo,
    references,
    outlookThreadIndex,
    outlookThreadTopic,
    bodyHtml: sanitizedHtml,
    bodyText,
    bodySnippet: snippet,
    rawHeaders,
    attachments: partsExtraction.attachments,
  };
}

