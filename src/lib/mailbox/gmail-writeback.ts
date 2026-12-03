import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes, messages } from "@/db/schema";
import { isGmailProvider } from "@/lib/mailbox/types";
import { moveMicrosoftMessage } from "@/lib/outlook/client";

/**
 * Returns true only when the mailbox is a real Gmail/Workspace OAuth connection.
 * Used to skip Gmail label/trash write-back for Outlook / Zoho / IMAP.
 */
export async function shouldWriteBackToGmail(
  mailboxId: string,
  organizationId: string
): Promise<boolean> {
  const db = getTenantDb(organizationId);
  const [conn] = await db
    .select({ provider: mailboxConnections.provider })
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  return isGmailProvider(conn?.provider);
}

/**
 * When a conversation on an Outlook / Microsoft 365 mailbox is trashed or restored,
 * move its underlying Graph messages to 'deleteditems' or 'inbox'.
 */
export async function moveOutlookConversationMessages(params: {
  mailboxId: string;
  organizationId: string;
  conversationId: string;
  destinationId: "deleteditems" | "inbox" | "archive";
}): Promise<void> {
  const db = getTenantDb(params.organizationId);
  const [conn] = await db
    .select({
      provider: mailboxConnections.provider,
      googleEmail: mailboxConnections.googleEmail,
      status: mailboxConnections.status,
    })
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, params.mailboxId))
    .limit(1);

  if (!conn || conn.provider !== "outlook_oauth" || conn.status !== "connected") {
    return;
  }

  const [mb] = await db
    .select({ email: mailboxes.email })
    .from(mailboxes)
    .where(eq(mailboxes.id, params.mailboxId))
    .limit(1);

  const mailboxEmail = mb?.email || conn.googleEmail;
  if (!mailboxEmail) return;

  const convMessages = await db
    .select({ gmailMessageId: messages.gmailMessageId })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, params.conversationId),
        eq(messages.organizationId, params.organizationId)
      )
    );

  for (const row of convMessages) {
    const rawId = row.gmailMessageId || "";
    if (!rawId.startsWith("outlook:")) continue;
    const graphMsgId = rawId.slice("outlook:".length);
    if (!graphMsgId) continue;
    try {
      await moveMicrosoftMessage({
        mailboxId: params.mailboxId,
        organizationId: params.organizationId,
        mailboxEmail,
        messageId: graphMsgId,
        destinationId: params.destinationId,
      });
    } catch (err) {
      console.warn(
        `[outlook-writeback] Failed to move Graph message ${graphMsgId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
}
