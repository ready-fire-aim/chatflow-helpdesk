import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import { knowledgeBases, organizations } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import {
  DEFAULT_ORG_ID,
  ensureDefaultKnowledgeBase,
  slugifyKb,
} from "@/lib/kb/helpers";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const allowed = await canUserManageKb(session.userId, orgId, "view");
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const [sites, [org]] = await Promise.all([
      ensureDefaultKnowledgeBase(orgId, session.userId),
      db
        .select({ slug: organizations.slug, name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1),
    ]);

    return NextResponse.json({
      sites,
      organizationSlug: org?.slug || "acme",
      organizationName: org?.name || "Workspace",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load Knowledge Base sites.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "publish");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.publish permission required to create sites." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "Knowledge Base site name is required." },
        { status: 400 }
      );
    }

    const rawSlug = body.slug ? String(body.slug) : name;
    const baseSlug = slugifyKb(rawSlug, "docs");
    const brandColor = String(body.brandColor || "#2563eb").trim();
    const heroTitle = String(
      body.heroTitle || "How can we help you today?"
    ).trim();
    const heroSubtitle = body.heroSubtitle
      ? String(body.heroSubtitle).trim()
      : "Search our official documentation, tutorials, and product guides.";
    const customDomain = body.customDomain
      ? String(body.customDomain).trim().toLowerCase()
      : null;
    const defaultVisibility = ["public", "private", "internal"].includes(
      body.defaultVisibility
    )
      ? body.defaultVisibility
      : "public";

    // Ensure unique slug within tenant
    const existing = await db
      .select({ slug: knowledgeBases.slug })
      .from(knowledgeBases)
      .where(eq(knowledgeBases.organizationId, orgId));
    const taken = new Set(existing.map((e) => e.slug));
    let finalSlug = baseSlug;
    let counter = 2;
    while (taken.has(finalSlug)) {
      finalSlug = `${baseSlug}-${counter++}`;
    }

    const [created] = await db
      .insert(knowledgeBases)
      .values({
        organizationId: orgId,
        name,
        slug: finalSlug,
        customDomain,
        brandColor,
        heroTitle,
        heroSubtitle,
        contactSupportEnabled:
          typeof body.contactSupportEnabled === "boolean"
            ? body.contactSupportEnabled
            : true,
        defaultVisibility,
        isActive: true,
      })
      .returning();

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "kb.site_created",
      entityType: "knowledge_base",
      entityId: created.id,
      metadata: { name: created.name, slug: created.slug },
    });

    return NextResponse.json({ ok: true, site: created });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create Knowledge Base site.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "publish");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.publish permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { error: "Site ID is required." },
        { status: 400 }
      );
    }

    const updates: Partial<typeof knowledgeBases.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.name !== undefined) updates.name = String(body.name).trim();
    if (body.slug !== undefined && String(body.slug).trim()) {
      updates.slug = slugifyKb(String(body.slug), "docs");
    }
    if (body.brandColor !== undefined)
      updates.brandColor = String(body.brandColor).trim();
    if (body.heroTitle !== undefined)
      updates.heroTitle = String(body.heroTitle).trim();
    if (body.heroSubtitle !== undefined)
      updates.heroSubtitle = body.heroSubtitle
        ? String(body.heroSubtitle).trim()
        : null;
    if (body.customDomain !== undefined)
      updates.customDomain = body.customDomain
        ? String(body.customDomain).trim().toLowerCase()
        : null;
    if (typeof body.contactSupportEnabled === "boolean")
      updates.contactSupportEnabled = body.contactSupportEnabled;
    if (
      body.defaultVisibility &&
      ["public", "private", "internal"].includes(body.defaultVisibility)
    ) {
      updates.defaultVisibility = body.defaultVisibility;
    }
    if (typeof body.isActive === "boolean") updates.isActive = body.isActive;

    const [updated] = await db
      .update(knowledgeBases)
      .set(updates)
      .where(
        and(
          eq(knowledgeBases.id, id),
          eq(knowledgeBases.organizationId, orgId)
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Site not found." }, { status: 404 });
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "kb.site_updated",
      entityType: "knowledge_base",
      entityId: updated.id,
      metadata: { name: updated.name, slug: updated.slug },
    });

    return NextResponse.json({ ok: true, site: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update Knowledge Base site.",
      },
      { status: 500 }
    );
  }
}
