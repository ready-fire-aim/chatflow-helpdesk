import { eq } from "drizzle-orm";
import { simpleParser, type AddressObject } from "mailparser";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes } from "@/db/schema";
import {
  decodeZohoProviderAccountId,
  sendZohoMail,
  uploadZohoAttachment,
  type ZohoUploadedAttachmentRef,
} from "@/lib/zoho/client";
import type {
  MailboxOutboundAdapter,
  SendRawMimeParams,
  SendRawMimeResult,
} from "./types";

function extractHeader(rawMime: string, name: string): string | null {
  const re = new RegExp(`^${name}:\\s*(.+)$`, "im");
  const match = rawMime.match(re);
  return match ? match[1].trim() : null;
}

function addressObjectToCsv(
  value: AddressObject | AddressObject[] | undefined
): string {
  if (!value) return "";
  const list = Array.isArray(value) ? value : [value];
  return list
    .flatMap((item) => item.value || [])
    .map((addr) => (addr.address || "").trim())
    .filter(Boolean)
    .join(", ");
}

export const zohoOutboundAdapter: MailboxOutboundAdapter = {
  async sendRawMime(params: SendRawMimeParams): Promise<SendRawMimeResult> {
    const db = getTenantDb(params.organizationId);
    const [mailbox] = await db
      .select({ email: mailboxes.email })
      .from(mailboxes)
      .where(eq(mailboxes.id, params.mailboxId))
      .limit(1);
    const [connection] = await db
      .select({
        googleEmail: mailboxConnections.googleEmail,
        providerAccountId: mailboxConnections.providerAccountId,
      })
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, params.mailboxId))
      .limit(1);

    const decoded = decodeZohoProviderAccountId(connection?.providerAccountId);
    if (!decoded?.accountId) {
      throw new Error(
        `[zoho] Missing accountId for mailbox ${params.mailboxId}`
      );
    }

    const parsed = await simpleParser(Buffer.from(params.rawMime, "utf8"));

    const parsedFrom = addressObjectToCsv(parsed.from);
    const fromAddress =
      parsedFrom.split(",")[0]?.trim() ||
      extractHeader(params.rawMime, "From")?.replace(/.*<([^>]+)>.*/, "$1") ||
      connection?.googleEmail ||
      mailbox?.email ||
      "";
    const toAddress =
      addressObjectToCsv(parsed.to) ||
      extractHeader(params.rawMime, "To") ||
      "";
    const ccAddress =
      addressObjectToCsv(parsed.cc) ||
      extractHeader(params.rawMime, "Cc") ||
      undefined;
    const bccAddress =
      addressObjectToCsv(parsed.bcc) ||
      extractHeader(params.rawMime, "Bcc") ||
      undefined;
    const subject =
      parsed.subject ||
      extractHeader(params.rawMime, "Subject") ||
      "(No Subject)";
    const inReplyTo =
      (typeof parsed.inReplyTo === "string" && parsed.inReplyTo) ||
      extractHeader(params.rawMime, "In-Reply-To");

    if (!fromAddress || !toAddress) {
      throw new Error("[zoho] Cannot send — From/To missing in MIME");
    }

    const htmlContent =
      (typeof parsed.html === "string" && parsed.html.trim()) ||
      (typeof parsed.textAsHtml === "string" && parsed.textAsHtml.trim()) ||
      (typeof parsed.text === "string" && parsed.text.trim()
        ? `<pre>${parsed.text}</pre>`
        : "<p>(empty message)</p>");

    const uploadedAttachments: ZohoUploadedAttachmentRef[] = [];
    for (const att of parsed.attachments || []) {
      if (!att.content) continue;
      const uploaded = await uploadZohoAttachment({
        mailboxId: params.mailboxId,
        organizationId: params.organizationId,
        accountId: decoded.accountId,
        fileName: att.filename || "attachment",
        mimeType: att.contentType || "application/octet-stream",
        buffer: Buffer.isBuffer(att.content)
          ? att.content
          : Buffer.from(att.content),
      });
      if (uploaded) {
        uploadedAttachments.push(uploaded);
      }
    }

    const sent = await sendZohoMail({
      mailboxId: params.mailboxId,
      organizationId: params.organizationId,
      accountId: decoded.accountId,
      fromAddress,
      toAddress,
      ccAddress,
      bccAddress,
      subject,
      htmlContent,
      inReplyTo,
      attachments:
        uploadedAttachments.length > 0 ? uploadedAttachments : undefined,
    });

    return {
      id: sent.id.startsWith("zoho:") ? sent.id : `zoho:${sent.id}`,
      threadId: params.threadId || null,
    };
  },
};
