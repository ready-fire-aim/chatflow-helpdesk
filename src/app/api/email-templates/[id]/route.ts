import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { emailTemplates, mailboxes } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";
import { recordAuditLog } from "@/lib/audit";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";

async function checkCanManageTemplates(
  userId: string,
  orgId: string,
  role?: string,
  roleSlug?: string
) {
  const isAdmin =
    role?.toLowerCase() === "administrator" || roleSlug === USER_ROLES.ADMIN;
  if (isAdmin) return true;
  if (await hasPermission(userId, orgId, "tenant.manage")) return true;
  if (await hasPermission(userId, orgId, "mailboxes.manage")) return true;
  return false;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const allowed = await checkCanManageTemplates(
      session.userId,
      orgId,
      session.role,
      session.roleSlug
    );
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const db = getTenantDb(orgId);

    if (body.isDefault === true) {
      await db
        .update(emailTemplates)
        .set({ isDefault: false })
        .where(eq(emailTemplates.organizationId, orgId));
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) updates.name = String(body.name).trim();
    if (body.description !== undefined)
      updates.description = body.description ? String(body.description).trim() : null;
    if (body.brandColor !== undefined)
      updates.brandColor = String(body.brandColor || "#2563eb");
    if (body.logoUrl !== undefined)
      updates.logoUrl = body.logoUrl ? String(body.logoUrl).trim() : null;
    if (body.headerHtml !== undefined)
      updates.headerHtml = sanitizeEmailHtml(String(body.headerHtml));
    if (body.bodyWrapperHtml !== undefined)
      updates.bodyWrapperHtml = sanitizeEmailHtml(String(body.bodyWrapperHtml));
    if (body.footerHtml !== undefined)
      updates.footerHtml = sanitizeEmailHtml(String(body.footerHtml));
    if (body.isDefault !== undefined)
      updates.isDefault = Boolean(body.isDefault);
    if (body.isActive !== undefined)
      updates.isActive = Boolean(body.isActive);

    const [updated] = await db
      .update(emailTemplates)
      .set(updates)
      .where(
        and(
          eq(emailTemplates.id, id),
          eq(emailTemplates.organizationId, orgId)
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Email template not found." },
        { status: 404 }
      );
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "email_template.updated",
      entityType: "email_template",
      entityId: updated.id,
      metadata: { name: updated.name, isDefault: updated.isDefault },
    });

    return NextResponse.json({ ok: true, template: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update email template.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const allowed = await checkCanManageTemplates(
      session.userId,
      orgId,
      session.role,
      session.roleSlug
    );
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const db = getTenantDb(orgId);

    // Unlink any mailboxes referencing this template
    await db
      .update(mailboxes)
      .set({ emailTemplateId: null, emailTemplateMode: "default" })
      .where(
        and(
          eq(mailboxes.organizationId, orgId),
          eq(mailboxes.emailTemplateId, id)
        )
      );

    const [deleted] = await db
      .delete(emailTemplates)
      .where(
        and(
          eq(emailTemplates.id, id),
          eq(emailTemplates.organizationId, orgId)
        )
      )
      .returning();

    if (!deleted) {
      return NextResponse.json(
        { error: "Email template not found." },
        { status: 404 }
      );
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "email_template.deleted",
      entityType: "email_template",
      entityId: deleted.id,
      metadata: { name: deleted.name },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete email template.",
      },
      { status: 500 }
    );
  }
}
