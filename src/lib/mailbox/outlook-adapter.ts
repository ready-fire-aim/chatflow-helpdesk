import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes } from "@/db/schema";
import { sendMicrosoftRawMime } from "@/lib/outlook/client";
import type {
  MailboxOutboundAdapter,
  SendRawMimeParams,
  SendRawMimeResult,
} from "./types";

export const outlookOutboundAdapter: MailboxOutboundAdapter = {
  async sendRawMime(params: SendRawMimeParams): Promise<SendRawMimeResult> {
    const db = getTenantDb(params.organizationId);
    const [mailbox] = await db
      .select({ email: mailboxes.email })
      .from(mailboxes)
      .where(eq(mailboxes.id, params.mailboxId))
      .limit(1);
    const [connection] = await db
      .select({ googleEmail: mailboxConnections.googleEmail })
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, params.mailboxId))
      .limit(1);

    const mailboxEmail = mailbox?.email || connection?.googleEmail;
    if (!mailboxEmail) {
      throw new Error(
        `[outlook] Cannot send — mailbox email missing for ${params.mailboxId}`
      );
    }

    const sent = await sendMicrosoftRawMime({
      mailboxId: params.mailboxId,
      organizationId: params.organizationId,
      mailboxEmail,
      rawMime: params.rawMime,
    });

    return {
      id: sent.id,
      threadId: sent.conversationId || params.threadId || null,
    };
  },
};
