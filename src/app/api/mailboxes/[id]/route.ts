import { NextRequest, NextResponse } from "next/server";
import { and, count, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  businessHours,
  conversations,
  emailTemplates,
  mailboxConnections,
  mailboxes,
  slaPolicies,
  teams,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox } from "@/lib/permissions";
import { decryptOAuthTokens } from "@/lib/crypto/tokens";
import { isGmailProvider } from "@/lib/mailbox/types";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const userId = session.userId;
    const db = getTenantDb(orgId);

    const canView = await canUserAccessMailbox(userId, orgId, id, "view");
    if (!canView && session?.role !== "admin") {
      return NextResponse.json(
        { error: "You do not have permission to view this mailbox." },
        { status: 403 }
      );
    }

    const [row] = await db
      .select({
        id: mailboxes.id,
        name: mailboxes.name,
        email: mailboxes.email,
        purpose: mailboxes.purpose,
        defaultTeamId: mailboxes.defaultTeamId,
        businessHoursId: mailboxes.businessHoursId,
        defaultSlaPolicyId: mailboxes.defaultSlaPolicyId,
        aliases: mailboxes.aliases,
        autoBcc: mailboxes.autoBcc,
        fromNameMode: mailboxes.fromNameMode,
        fromNameCustom: mailboxes.fromNameCustom,
        defaultReplyStatus: mailboxes.defaultReplyStatus,
        defaultAssigneeMode: mailboxes.defaultAssigneeMode,
        signatureHtml: mailboxes.signatureHtml,
        signaturePrecedence: mailboxes.signaturePrecedence,
        autoReplyEnabled: mailboxes.autoReplyEnabled,
        autoReplySubject: mailboxes.autoReplySubject,
        autoReplyBodyHtml: mailboxes.autoReplyBodyHtml,
        autoReplyOnlyOutsideHours: mailboxes.autoReplyOnlyOutsideHours,
        emailTemplateMode: mailboxes.emailTemplateMode,
        emailTemplateId: mailboxes.emailTemplateId,
        csatEnabled: mailboxes.csatEnabled,
        csatPlacement: mailboxes.csatPlacement,
        dataRetentionDays: mailboxes.dataRetentionDays,
        isActive: mailboxes.isActive,
        provider: mailboxConnections.provider,
        connectionStatus: mailboxConnections.status,
        googleEmail: mailboxConnections.googleEmail,
      })
      .from(mailboxes)
      .leftJoin(
        mailboxConnections,
        eq(mailboxes.id, mailboxConnections.mailboxId)
      )
      .where(and(eq(mailboxes.id, id), eq(mailboxes.organizationId, orgId)))
      .limit(1);

    if (!row) {
      return NextResponse.json(
        { error: "Mailbox not found" },
        { status: 404 }
      );
    }

    const [orgTeams, orgBusinessHours, orgSlaPolicies, orgEmailTemplates] =
      await Promise.all([
        db
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(eq(teams.organizationId, orgId)),
        db
          .select({
            id: businessHours.id,
            name: businessHours.name,
            timezone: businessHours.timezone,
          })
          .from(businessHours)
          .where(eq(businessHours.organizationId, orgId)),
        db
          .select({ id: slaPolicies.id, name: slaPolicies.name })
          .from(slaPolicies)
          .where(eq(slaPolicies.organizationId, orgId)),
        db
          .select({
            id: emailTemplates.id,
            name: emailTemplates.name,
            isDefault: emailTemplates.isDefault,
          })
          .from(emailTemplates)
          .where(eq(emailTemplates.organizationId, orgId)),
      ]);

    return NextResponse.json({
      mailbox: row,
      options: {
        teams: orgTeams,
        businessHours: orgBusinessHours,
        slaPolicies: orgSlaPolicies,
        emailTemplates: orgEmailTemplates,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch mailbox details",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const userId = session.userId;
    const db = getTenantDb(orgId);

    const canManage = await canUserAccessMailbox(userId, orgId, id, "manage");
    if (!canManage && session?.role !== "admin") {
      return NextResponse.json(
        { error: "You do not have permission to manage this mailbox." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const updateValues: Partial<typeof mailboxes.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.name) updateValues.name = String(body.name).trim();
    if (body.purpose !== undefined) updateValues.purpose = String(body.purpose).trim();
    if (body.defaultTeamId !== undefined) {
      updateValues.defaultTeamId = body.defaultTeamId ? String(body.defaultTeamId) : null;
    }
    if (body.businessHoursId !== undefined) {
      updateValues.businessHoursId = body.businessHoursId ? String(body.businessHoursId) : null;
    }
    if (body.defaultSlaPolicyId !== undefined) {
      updateValues.defaultSlaPolicyId = body.defaultSlaPolicyId
        ? String(body.defaultSlaPolicyId)
        : null;
    }
    if (body.emailTemplateMode !== undefined) {
      updateValues.emailTemplateMode = ["default", "custom", "none"].includes(
        body.emailTemplateMode
      )
        ? body.emailTemplateMode
        : "default";
    }
    if (body.emailTemplateId !== undefined) {
      updateValues.emailTemplateId = body.emailTemplateId
        ? String(body.emailTemplateId)
        : null;
    }
    if (Array.isArray(body.aliases)) {
      updateValues.aliases = body.aliases
        .map((a: unknown) => String(a || "").trim().toLowerCase())
        .filter(Boolean);
    }
    if (body.autoBcc !== undefined) {
      updateValues.autoBcc = String(body.autoBcc || "").trim() || null;
    }
    if (body.fromNameMode) updateValues.fromNameMode = body.fromNameMode;
    if (body.fromNameCustom !== undefined) updateValues.fromNameCustom = body.fromNameCustom;
    if (body.defaultReplyStatus) updateValues.defaultReplyStatus = body.defaultReplyStatus;
    if (body.defaultAssigneeMode) updateValues.defaultAssigneeMode = body.defaultAssigneeMode;
    if (body.signatureHtml !== undefined) updateValues.signatureHtml = body.signatureHtml;
    if (body.signaturePrecedence) updateValues.signaturePrecedence = body.signaturePrecedence;
    if (body.autoReplyEnabled !== undefined) updateValues.autoReplyEnabled = Boolean(body.autoReplyEnabled);
    if (body.autoReplySubject !== undefined) updateValues.autoReplySubject = body.autoReplySubject;
    if (body.autoReplyBodyHtml !== undefined) updateValues.autoReplyBodyHtml = body.autoReplyBodyHtml;
    if (body.autoReplyOnlyOutsideHours !== undefined)
      updateValues.autoReplyOnlyOutsideHours = Boolean(body.autoReplyOnlyOutsideHours);
    if (body.csatEnabled !== undefined) updateValues.csatEnabled = Boolean(body.csatEnabled);
    if (body.csatPlacement) updateValues.csatPlacement = body.csatPlacement;
    if (body.dataRetentionDays) updateValues.dataRetentionDays = body.dataRetentionDays;

    const [updated] = await db
      .update(mailboxes)
      .set(updateValues)
      .where(and(eq(mailboxes.id, id), eq(mailboxes.organizationId, orgId)))
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Mailbox not found" },
        { status: 404 }
      );
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "mailbox.settings_updated",
      entityType: "mailbox",
      entityId: updated.id,
      metadata: {
        name: updated.name,
        autoReplyEnabled: updated.autoReplyEnabled,
        defaultReplyStatus: updated.defaultReplyStatus,
        defaultTeamId: updated.defaultTeamId,
        businessHoursId: updated.businessHoursId,
        defaultSlaPolicyId: updated.defaultSlaPolicyId,
      },
    });

    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "mailbox.updated",
      mailboxId: updated.id,
      payload: {
        mailboxId: updated.id,
        name: updated.name,
      },
    });

    return NextResponse.json({ ok: true, mailbox: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update mailbox settings",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const userId = session.userId;
    const db = getTenantDb(orgId);

    const canManage = await canUserAccessMailbox(userId, orgId, id, "manage");
    if (!canManage && session?.role !== "admin") {
      return NextResponse.json(
        { error: "You do not have permission to disconnect this mailbox." },
        { status: 403 }
      );
    }

    // Best-effort Google OAuth token revocation before wiping encrypted tokens (Gmail/Workspace only)
    const [existingConn] = await db
      .select()
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, id))
      .limit(1);

    if (existingConn && isGmailProvider(existingConn.provider)) {
      const { refreshToken, accessToken } = decryptOAuthTokens(existingConn);
      const tokenToRevoke = refreshToken || accessToken;
      if (tokenToRevoke && !tokenToRevoke.includes("dev-sample")) {
        await fetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(
            tokenToRevoke
          )}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
          }
        ).catch(() => {
          // Best-effort revocation; continue disconnect even if Google is unreachable
        });
      }
    }

    // Count conversations belonging to this mailbox before cascading delete
    const [convCountRow] = await db
      .select({ value: count() })
      .from(conversations)
      .where(
        and(
          eq(conversations.mailboxId, id),
          eq(conversations.organizationId, orgId)
        )
      );
    const deletedConversationsCount = Number(convCountRow?.value || 0);

    // Emit event & record audit log before deleting mailbox (FK cascades all emails/messages/sync states)
    const [targetMailbox] = await db
      .select({ id: mailboxes.id, name: mailboxes.name, email: mailboxes.email })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, id), eq(mailboxes.organizationId, orgId)))
      .limit(1);

    if (!targetMailbox) {
      return NextResponse.json(
        { error: "Mailbox not found" },
        { status: 404 }
      );
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "mailbox.disconnected",
      entityType: "mailbox",
      entityId: targetMailbox.id,
      metadata: {
        name: targetMailbox.name,
        email: targetMailbox.email,
        deletedConversationsCount,
      },
    });

    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "mailbox.disconnected",
      mailboxId: targetMailbox.id,
      payload: {
        mailboxId: targetMailbox.id,
        email: targetMailbox.email,
        deletedConversationsCount,
      },
    });

    // Permanently delete mailbox and cascade-delete all synced conversations, messages, attachments, and sync states
    await db
      .delete(mailboxes)
      .where(and(eq(mailboxes.id, id), eq(mailboxes.organizationId, orgId)));

    return NextResponse.json({
      ok: true,
      deletedConversationsCount,
      mailboxEmail: targetMailbox.email,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to disconnect mailbox",
      },
      { status: 500 }
    );
  }
}

