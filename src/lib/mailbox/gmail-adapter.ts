import { sendRawMessage } from "@/lib/gmail/client";
import type {
  MailboxOutboundAdapter,
  SendRawMimeParams,
  SendRawMimeResult,
} from "./types";

/**
 * Gmail outbound adapter — wraps existing sendRawMessage with zero behavior change.
 */
export const gmailOutboundAdapter: MailboxOutboundAdapter = {
  async sendRawMime(params: SendRawMimeParams): Promise<SendRawMimeResult> {
    const rawBase64Url = Buffer.from(params.rawMime).toString("base64url");
    const sent = await sendRawMessage(
      params.mailboxId,
      rawBase64Url,
      params.threadId || undefined,
      params.organizationId
    );
    return {
      id: sent.id,
      threadId: sent.threadId || params.threadId || null,
    };
  },
};
