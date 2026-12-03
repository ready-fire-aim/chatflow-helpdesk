import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbCategories, kbCollections } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { DEFAULT_ORG_ID, slugifyKb } from "@/lib/kb/helpers";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "edit");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.edit permission required." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json();
    const entityType = body.entityType === "category" ? "category" : "collection";

    if (entityType === "category") {
      const updates: Partial<typeof kbCategories.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (body.name !== undefined) updates.name = String(body.name).trim();
      if (body.slug !== undefined && String(body.slug).trim()) {
        updates.slug = slugifyKb(String(body.slug), "category");
      }
      if (body.description !== undefined) {
        updates.description = body.description ? String(body.description).trim() : null;
      }
      if (body.collectionId !== undefined) updates.collectionId = body.collectionId || null;
      if (body.parentCategoryId !== undefined) {
        updates.parentCategoryId = body.parentCategoryId || null;
      }
      if (body.sortOrder !== undefined) updates.sortOrder = Number(body.sortOrder);
      if (
        body.visibility &&
        ["public", "private", "internal"].includes(body.visibility)
      ) {
        updates.visibility = body.visibility;
      }

      const [updated] = await db
        .update(kbCategories)
        .set(updates)
        .where(
          and(
            eq(kbCategories.id, id),
            eq(kbCategories.organizationId, orgId)
          )
        )
        .returning();

      return NextResponse.json({ ok: true, category: updated });
    }

    const updates: Partial<typeof kbCollections.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.name !== undefined) updates.name = String(body.name).trim();
    if (body.slug !== undefined && String(body.slug).trim()) {
      updates.slug = slugifyKb(String(body.slug), "collection");
    }
    if (body.description !== undefined) {
      updates.description = body.description ? String(body.description).trim() : null;
    }
    if (body.icon !== undefined) updates.icon = String(body.icon);
    if (body.sortOrder !== undefined) updates.sortOrder = Number(body.sortOrder);
    if (
      body.visibility &&
      ["public", "private", "internal"].includes(body.visibility)
    ) {
      updates.visibility = body.visibility;
    }

    const [updated] = await db
      .update(kbCollections)
      .set(updates)
      .where(
        and(
          eq(kbCollections.id, id),
          eq(kbCollections.organizationId, orgId)
        )
      )
      .returning();

    return NextResponse.json({ ok: true, collection: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update collection or category.",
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
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "edit");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.edit permission required." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const type = request.nextUrl.searchParams.get("type");

    if (type === "category") {
      await db
        .delete(kbCategories)
        .where(
          and(
            eq(kbCategories.id, id),
            eq(kbCategories.organizationId, orgId)
          )
        );
      return NextResponse.json({ ok: true });
    }

    await db
      .delete(kbCollections)
      .where(
        and(
          eq(kbCollections.id, id),
          eq(kbCollections.organizationId, orgId)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete collection or category.",
      },
      { status: 500 }
    );
  }
}
