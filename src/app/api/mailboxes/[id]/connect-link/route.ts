import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { mailboxConnections, mailboxes, organizations } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import { resolvePublicOrigin } from "@/lib/public-origin";
import {
  createMailboxConnectToken,
  getProviderHumanName,
} from "@/lib/mailbox/connect-token";
import {
  canSendSystemEmail,
  sendMailboxConnectEmail,
} from "@/lib/system-mailer";
import { recordAuditLog } from "@/lib/audit";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mailboxId } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const userId = session.userId;

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === "admin";
    const canManage =
      isAdmin ||
      (await hasPermission(userId, orgId, "mailboxes.manage")) ||
      (await canUserAccessMailbox(userId, orgId, mailboxId, "manage"));

    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions to authorize this mailbox." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const sendEmail = body?.sendEmail === true;
    const requestedProvider =
      typeof body?.provider === "string" ? body.provider.trim() : "";

    const tenantDb = getTenantDb(orgId);
    const [mbRow] = await tenantDb
      .select({
        id: mailboxes.id,
        name: mailboxes.name,
        email: mailboxes.email,
        isActive: mailboxes.isActive,
        provider: mailboxConnections.provider,
      })
      .from(mailboxes)
      .leftJoin(
        mailboxConnections,
        eq(mailboxes.id, mailboxConnections.mailboxId)
      )
      .where(
        and(eq(mailboxes.id, mailboxId), eq(mailboxes.organizationId, orgId))
      )
      .limit(1);

    if (!mbRow || !mbRow.isActive) {
      return NextResponse.json(
        { error: "Mailbox not found." },
        { status: 404 }
      );
    }

    const allowedOAuthProviders = new Set([
      "gmail_oauth",
      "outlook_oauth",
      "zoho_oauth",
    ]);
    const provider = allowedOAuthProviders.has(requestedProvider)
      ? requestedProvider
      : allowedOAuthProviders.has(mbRow.provider || "")
        ? (mbRow.provider as string)
        : "gmail_oauth";

    const { rawToken, expiresAt } = await createMailboxConnectToken({
      orgId,
      mailboxId: mbRow.id,
      provider,
      ttlHours: 24,
    });

    const publicOrigin = resolvePublicOrigin(request);
    const connectUrl = `${publicOrigin}/connect/mailbox/${rawToken}`;

    let emailSent = false;
    let emailError: string | null = null;

    if (sendEmail) {
      if (!(await canSendSystemEmail())) {
        emailError =
          "System email is not configured (no RESEND_API_KEY or connected mailbox). Copy the authorization link above and paste it into your other Chrome profile.";
      } else {
        try {
          const [orgRow] = await publicDb
            .select({ name: organizations.name })
            .from(organizations)
            .where(eq(organizations.id, orgId))
            .limit(1);

          await sendMailboxConnectEmail({
            to: mbRow.email,
            mailboxName: mbRow.name,
            organizationName: orgRow?.name || session.organizationName || "Workspace",
            providerLabel: getProviderHumanName(provider),
            connectUrl,
            requestedByName: session.name,
            expiresInHours: 24,
          });
          emailSent = true;
        } catch (err) {
          emailError =
            err instanceof Error
              ? err.message
              : "Failed to send authorization email.";
        }
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "mailbox.connect_link_created",
      entityType: "mailbox",
      entityId: mbRow.id,
      metadata: {
        email: mbRow.email,
        provider,
        emailSent,
      },
    });

    return NextResponse.json({
      ok: true,
      mailboxId: mbRow.id,
      email: mbRow.email,
      provider,
      connectUrl,
      expiresAt: expiresAt.toISOString(),
      emailSent,
      emailError,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to generate mailbox authorization link.",
      },
      { status: 500 }
    );
  }
}
