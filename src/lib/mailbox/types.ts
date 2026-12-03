import type { MailboxProvider } from "@/db/schema/mailboxes";

export type { MailboxProvider };

export const MAILBOX_PROVIDER_LABELS: Record<MailboxProvider, string> = {
  gmail_oauth: "Gmail",
  workspace_delegation: "Google Workspace",
  outlook_oauth: "Outlook 365",
  zoho_oauth: "Zoho Mail",
  imap_smtp: "IMAP/SMTP",
};

export function isGmailProvider(provider: string | null | undefined): boolean {
  return provider === "gmail_oauth" || provider === "workspace_delegation";
}

export function providerDisplayLabel(
  provider: string | null | undefined
): string {
  if (!provider) return "Gmail";
  return (
    MAILBOX_PROVIDER_LABELS[provider as MailboxProvider] || provider
  );
}

export interface SendRawMimeParams {
  mailboxId: string;
  organizationId: string;
  rawMime: string;
  /** Gmail thread id when threading via Gmail API; ignored by other providers for now. */
  threadId?: string | null;
}

export interface SendRawMimeResult {
  id: string;
  threadId?: string | null;
}

export interface MailboxOutboundAdapter {
  sendRawMime(params: SendRawMimeParams): Promise<SendRawMimeResult>;
}
