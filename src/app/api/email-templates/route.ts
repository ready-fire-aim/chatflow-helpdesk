import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { emailTemplates } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";
import { recordAuditLog } from "@/lib/audit";
import {
  STARTER_EMAIL_TEMPLATES,
  TEMPLATE_VARIABLE_DEFS,
} from "@/lib/templates/renderer";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    const templates = await db
      .select()
      .from(emailTemplates)
      .where(eq(emailTemplates.organizationId, orgId))
      .orderBy(desc(emailTemplates.isDefault), desc(emailTemplates.updatedAt));

    return NextResponse.json({
      templates,
      presets: STARTER_EMAIL_TEMPLATES,
      variables: TEMPLATE_VARIABLE_DEFS,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load email templates.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;

    const canManage =
      isAdmin ||
      (await hasPermission(session.userId, orgId, "tenant.manage")) ||
      (await hasPermission(session.userId, orgId, "mailboxes.manage"));

    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: Administrator or mailbox management permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "Template name is required." },
        { status: 400 }
      );
    }

    const db = getTenantDb(orgId);
    const isDefault = Boolean(body.isDefault);

    if (isDefault) {
      await db
        .update(emailTemplates)
        .set({ isDefault: false })
        .where(eq(emailTemplates.organizationId, orgId));
    }

    const [created] = await db
      .insert(emailTemplates)
      .values({
        organizationId: orgId,
        name,
        description: body.description ? String(body.description).trim() : null,
        category: String(body.category || "layout"),
        isDefault,
        brandColor: String(body.brandColor || "#2563eb"),
        logoUrl: body.logoUrl ? String(body.logoUrl).trim() : null,
        headerHtml: sanitizeEmailHtml(String(body.headerHtml ?? "")),
        bodyWrapperHtml: sanitizeEmailHtml(
          String(
            body.bodyWrapperHtml ||
              STARTER_EMAIL_TEMPLATES[0].bodyWrapperHtml
          )
        ),
        footerHtml: sanitizeEmailHtml(String(body.footerHtml ?? "")),
        isActive: body.isActive !== false,
        createdByUserId: session.userId,
      })
      .returning();

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "email_template.created",
      entityType: "email_template",
      entityId: created.id,
      metadata: { name: created.name, isDefault: created.isDefault },
    });

    return NextResponse.json({ ok: true, template: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create email template.",
      },
      { status: 500 }
    );
  }
}
