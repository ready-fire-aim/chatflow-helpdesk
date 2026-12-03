import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections } from "@/db/schema";
import { gmailOutboundAdapter } from "./gmail-adapter";
import { outlookOutboundAdapter } from "./outlook-adapter";
import { zohoOutboundAdapter } from "./zoho-adapter";
import {
  isGmailProvider,
  type MailboxOutboundAdapter,
  type MailboxProvider,
  type SendRawMimeParams,
  type SendRawMimeResult,
} from "./types";

export class UnsupportedMailboxProviderError extends Error {
  constructor(public readonly provider: string) {
    super(
      `Mailbox provider "${provider}" is not implemented yet.`
    );
    this.name = "UnsupportedMailboxProviderError";
  }
}

/**
 * Resolve the outbound adapter for a mailbox connection provider.
 */
export function getOutboundAdapter(
  provider: string | null | undefined
): MailboxOutboundAdapter {
  if (isGmailProvider(provider)) {
    return gmailOutboundAdapter;
  }
  if (provider === "outlook_oauth") {
    return outlookOutboundAdapter;
  }
  if (provider === "zoho_oauth") {
    return zohoOutboundAdapter;
  }

  throw new UnsupportedMailboxProviderError(provider || "unknown");
}

/**
 * Load connection.provider for a mailbox and dispatch send via the matching adapter.
 */
export async function sendViaMailboxProvider(
  params: SendRawMimeParams
): Promise<SendRawMimeResult & { provider: MailboxProvider | string }> {
  const db = getTenantDb(params.organizationId);
  const [connection] = await db
    .select({
      provider: mailboxConnections.provider,
      status: mailboxConnections.status,
    })
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, params.mailboxId))
    .limit(1);

  const provider = connection?.provider || "gmail_oauth";
  if (connection && connection.status !== "connected") {
    throw new Error(
      `Mailbox connection status is "${connection.status}". Reauthorize before sending.`
    );
  }

  const adapter = getOutboundAdapter(provider);
  const result = await adapter.sendRawMime(params);
  return { ...result, provider };
}

export function isSyncSupportedForProvider(
  provider: string | null | undefined
): boolean {
  return (
    isGmailProvider(provider) ||
    provider === "outlook_oauth" ||
    provider === "zoho_oauth"
  );
}

export function isOutlookProvider(
  provider: string | null | undefined
): boolean {
  return provider === "outlook_oauth";
}

export function isZohoProvider(provider: string | null | undefined): boolean {
  return provider === "zoho_oauth";
}
