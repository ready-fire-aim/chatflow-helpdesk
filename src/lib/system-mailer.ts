import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { mailboxConnections, mailboxes } from "@/db/schema";
import { getEnvVar } from "@/cloudflare/env";
import { sendViaMailboxProvider } from "@/lib/mailbox/router";
import { buildRfc5322Mime } from "@/workers/email-outbound";

export interface SystemEmailOptions {
  to: string;
  subject: string;
  html: string;
  text: string;
}

function renderEmailCtaButton(safeUrl: string, safeLabel: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0; border-collapse: separate;">
  <tr>
    <td align="center" bgcolor="#2563eb" style="background-color: #2563eb; border-radius: 8px;">
      <a href="${safeUrl}" target="_blank" style="display: inline-block; padding: 12px 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; font-weight: 600; line-height: 20px; color: #ffffff; text-decoration: none; border-radius: 8px; white-space: nowrap;">
        ${safeLabel}
      </a>
    </td>
  </tr>
</table>`;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function findFallbackConnectedMailbox() {
  const [row] = await db
    .select({
      mailboxId: mailboxes.id,
      organizationId: mailboxes.organizationId,
      email: mailboxes.email,
      name: mailboxes.name,
    })
    .from(mailboxConnections)
    .innerJoin(mailboxes, eq(mailboxConnections.mailboxId, mailboxes.id))
    .where(
      and(
        eq(mailboxConnections.status, "connected"),
        eq(mailboxes.isActive, true)
      )
    )
    .limit(1);
  return row ?? null;
}

/**
 * Resolves the configured system sender address for Resend HTTPS emails.
 */
export function getSystemEmailFromAddress(): string {
  const raw =
    getEnvVar("RESEND_FROM") ||
    getEnvVar("SYSTEM_FROM_EMAIL") ||
    getEnvVar("SMTP_FROM") ||
    "HelpDesk <onboarding@resend.dev>";
  const angleMatch = raw.match(/<([^>]+)>/);
  const email = (angleMatch ? angleMatch[1] : raw).trim();
  return email ? `HelpDesk <${email}>` : "HelpDesk <onboarding@resend.dev>";
}

/**
 * Checks whether Resend HTTPS transactional email is configured.
 * Cloudflare Workers cannot open raw outbound SMTP port 587/465 sockets.
 */
export function isSystemSmtpConfigured(): boolean {
  return Boolean(getEnvVar("RESEND_API_KEY"));
}

/**
 * Checks whether system emails can be sent either via Resend HTTPS API
 * or via an already-connected OAuth mailbox (Gmail / Outlook / Zoho over HTTPS).
 */
export async function canSendSystemEmail(): Promise<boolean> {
  if (isSystemSmtpConfigured()) return true;
  try {
    return Boolean(await findFallbackConnectedMailbox());
  } catch {
    return false;
  }
}

export async function sendSystemEmail(options: SystemEmailOptions): Promise<void> {
  const resendApiKey = getEnvVar("RESEND_API_KEY");
  const from = getSystemEmailFromAddress();

  if (resendApiKey) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [options.to],
        subject: options.subject,
        html: options.html,
        text: options.text,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Resend API error (${res.status}): ${errText}`);
    }
    return;
  }

  // Fallback: send over HTTPS REST via a connected Gmail / Outlook / Zoho OAuth mailbox
  const fallbackMailbox = await findFallbackConnectedMailbox();
  if (!fallbackMailbox) {
    throw new Error(
      "System email is not configured. Set RESEND_API_KEY in Cloudflare Worker Secrets or connect a Gmail/Outlook/Zoho mailbox in Settings."
    );
  }

  const rawMime = await buildRfc5322Mime({
    fromName: "HelpDesk",
    fromEmail: fallbackMailbox.email,
    to: [options.to],
    subject: options.subject,
    bodyHtml: options.html,
    bodyText: options.text,
  });

  await sendViaMailboxProvider({
    mailboxId: fallbackMailbox.mailboxId,
    organizationId: fallbackMailbox.organizationId,
    rawMime,
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  name?: string | null;
  resetUrl: string;
  expiresInMinutes: number;
}): Promise<void> {
  const appName = "HelpDesk";
  const greetingName = params.name?.trim()
    ? ` ${escapeHtml(params.name.trim())}`
    : "";
  const safeUrl = escapeHtml(params.resetUrl);
  const safeAppName = escapeHtml(appName);

  const subject = `Reset your ${appName} password`;

  const text = [
    `Hi${params.name?.trim() ? ` ${params.name.trim()}` : ""},`,
    "",
    `We received a request to reset your ${appName} password.`,
    `Use the link below to set a new password (expires in ${params.expiresInMinutes} minutes):`,
    "",
    params.resetUrl,
    "",
    "If you didn't request this, you can safely ignore this email.",
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; width: 100%; max-width: 520px; box-sizing: border-box; margin: 0 auto; padding: 16px; color: #0f172a;">
      <div style="border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background: #ffffff;">
        <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">Reset your ${safeAppName} password</h2>
        <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
          Hi${greetingName}, we received a request to reset your password. Click the button below to choose a new password.
        </p>
        ${renderEmailCtaButton(safeUrl, "Reset Password")}
        <p style="margin: 0 0 12px; font-size: 12px; line-height: 1.5; color: #64748b;">
          This link expires in ${params.expiresInMinutes} minutes and can only be used once. If the button doesn't work, copy and paste this URL into your browser:
        </p>
        <p style="margin: 0 0 18px; font-size: 12px; word-break: break-all; color: #2563eb;">
          <a href="${safeUrl}" style="color: #2563eb;">${safeUrl}</a>
        </p>
        <p style="margin: 0; font-size: 12px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 14px;">
          If you didn't request a password reset, you can safely ignore this email.
        </p>
      </div>
    </div>
  `;

  await sendSystemEmail({
    to: params.to,
    subject,
    text,
    html,
  });
}

export async function sendMailboxConnectEmail(params: {
  to: string;
  mailboxName: string;
  organizationName: string;
  providerLabel: string;
  connectUrl: string;
  requestedByName?: string | null;
  expiresInHours?: number;
}): Promise<void> {
  const appName = "HelpDesk";
  const ttlHours = params.expiresInHours ?? 24;
  const safeMailbox = escapeHtml(params.mailboxName);
  const safeOrg = escapeHtml(params.organizationName);
  const safeProvider = escapeHtml(params.providerLabel);
  const safeUrl = escapeHtml(params.connectUrl);
  const safeRequester = params.requestedByName?.trim()
    ? escapeHtml(params.requestedByName.trim())
    : "Your workspace administrator";

  const subject = `Connect ${params.to} to ${params.organizationName} on ${appName}`;

  const text = [
    `${params.requestedByName?.trim() || "Your workspace administrator"} requested to connect ${params.mailboxName} (${params.to}) to ${params.organizationName} via ${params.providerLabel}.`,
    "",
    "Open this authorization link in the browser profile signed into this inbox:",
    params.connectUrl,
    "",
    `This link expires in ${ttlHours} hours and can only be used once.`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; width: 100%; max-width: 540px; box-sizing: border-box; margin: 0 auto; padding: 16px; color: #0f172a;">
      <div style="border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background: #ffffff;">
        <h2 style="margin: 0 0 10px; font-size: 18px; line-height: 1.35; color: #0f172a;">Authorize Mailbox Connection</h2>
        <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
          <strong>${safeRequester}</strong> wants to connect <strong>${safeMailbox}</strong> (${escapeHtml(params.to)}) to <strong>${safeOrg}</strong> via <strong>${safeProvider}</strong>.
        </p>
        ${renderEmailCtaButton(safeUrl, "Authorize Mailbox")}
        <p style="margin: 0 0 10px; font-size: 12px; line-height: 1.5; color: #64748b;">
          Open the link in whichever browser profile is signed into <strong>${escapeHtml(params.to)}</strong>. No HelpDesk login is required for that browser profile.
        </p>
        <p style="margin: 0 0 14px; font-size: 12px; word-break: break-all; color: #2563eb;">
          <a href="${safeUrl}" style="color: #2563eb;">${safeUrl}</a>
        </p>
        <p style="margin: 0; font-size: 11px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 12px;">
          This single-use link expires in ${ttlHours} hours.
        </p>
      </div>
    </div>
  `;

  await sendSystemEmail({
    to: params.to,
    subject,
    text,
    html,
  });
}
