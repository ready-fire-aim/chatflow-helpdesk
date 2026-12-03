import { NextRequest, NextResponse } from "next/server";
import { and, asc, count, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  kbArticles,
  kbCategories,
  kbCollections,
  knowledgeBases,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import {
  DEFAULT_ORG_ID,
  ensureDefaultKnowledgeBase,
  slugifyKb,
} from "@/lib/kb/helpers";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "view");
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    let kbId = request.nextUrl.searchParams.get("knowledgeBaseId");
    if (!kbId) {
      const sites = await ensureDefaultKnowledgeBase(orgId, session.userId);
      kbId = sites[0]?.id || null;
    }

    if (!kbId) {
      return NextResponse.json({ collections: [], categories: [] });
    }

    const [collections, categories, colCounts, catCounts] = await Promise.all([
      db
        .select()
        .from(kbCollections)
        .where(
          and(
            eq(kbCollections.organizationId, orgId),
            eq(kbCollections.knowledgeBaseId, kbId)
          )
        )
        .orderBy(asc(kbCollections.sortOrder), asc(kbCollections.name)),

      db
        .select()
        .from(kbCategories)
        .where(
          and(
            eq(kbCategories.organizationId, orgId),
            eq(kbCategories.knowledgeBaseId, kbId)
          )
        )
        .orderBy(asc(kbCategories.sortOrder), asc(kbCategories.name)),

      db
        .select({
          collectionId: kbArticles.collectionId,
          total: count(),
        })
        .from(kbArticles)
        .where(
          and(
            eq(kbArticles.organizationId, orgId),
            eq(kbArticles.knowledgeBaseId, kbId)
          )
        )
        .groupBy(kbArticles.collectionId),

      db
        .select({
          categoryId: kbArticles.categoryId,
          total: count(),
        })
        .from(kbArticles)
        .where(
          and(
            eq(kbArticles.organizationId, orgId),
            eq(kbArticles.knowledgeBaseId, kbId)
          )
        )
        .groupBy(kbArticles.categoryId),
    ]);

    const colCountMap = new Map<string, number>();
    for (const r of colCounts) {
      if (r.collectionId) colCountMap.set(r.collectionId, Number(r.total || 0));
    }

    const catCountMap = new Map<string, number>();
    for (const r of catCounts) {
      if (r.categoryId) catCountMap.set(r.categoryId, Number(r.total || 0));
    }

    const enrichedCategories = categories.map((cat) => ({
      ...cat,
      articlesCount: catCountMap.get(cat.id) || 0,
    }));

    const enrichedCollections = collections.map((col) => ({
      ...col,
      articlesCount: colCountMap.get(col.id) || 0,
      categories: enrichedCategories.filter((cat) => cat.collectionId === col.id),
    }));

    return NextResponse.json({
      collections: enrichedCollections,
      categories: enrichedCategories,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load collections and categories.",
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
    const allowed = await canUserManageKb(session.userId, orgId, "edit");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.edit permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const entityType = body.entityType === "category" ? "category" : "collection";
    const knowledgeBaseId = String(body.knowledgeBaseId || "").trim();
    const name = String(body.name || "").trim();

    if (!knowledgeBaseId || !name) {
      return NextResponse.json(
        { error: "knowledgeBaseId and name are required." },
        { status: 400 }
      );
    }

    // Verify KB belongs to org
    const [kb] = await db
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, knowledgeBaseId),
          eq(knowledgeBases.organizationId, orgId)
        )
      )
      .limit(1);

    if (!kb) {
      return NextResponse.json(
        { error: "Knowledge Base not found." },
        { status: 404 }
      );
    }

    const visibility = ["public", "private", "internal"].includes(body.visibility)
      ? body.visibility
      : "public";
    const description = body.description ? String(body.description).trim() : null;
    const sortOrder = Number.isFinite(Number(body.sortOrder))
      ? Number(body.sortOrder)
      : 0;
    const baseSlug = slugifyKb(body.slug ? String(body.slug) : name, entityType);

    if (entityType === "category") {
      const existing = await db
        .select({ slug: kbCategories.slug })
        .from(kbCategories)
        .where(eq(kbCategories.knowledgeBaseId, knowledgeBaseId));
      const taken = new Set(existing.map((e) => e.slug));
      let finalSlug = baseSlug;
      let counter = 2;
      while (taken.has(finalSlug)) {
        finalSlug = `${baseSlug}-${counter++}`;
      }

      const [created] = await db
        .insert(kbCategories)
        .values({
          organizationId: orgId,
          knowledgeBaseId,
          collectionId: body.collectionId || null,
          parentCategoryId: body.parentCategoryId || null,
          name,
          slug: finalSlug,
          description,
          icon: body.icon ? String(body.icon) : "Folder",
          sortOrder,
          visibility,
        })
        .returning();

      return NextResponse.json({ ok: true, category: created });
    }

    const existing = await db
      .select({ slug: kbCollections.slug })
      .from(kbCollections)
      .where(eq(kbCollections.knowledgeBaseId, knowledgeBaseId));
    const taken = new Set(existing.map((e) => e.slug));
    let finalSlug = baseSlug;
    let counter = 2;
    while (taken.has(finalSlug)) {
      finalSlug = `${baseSlug}-${counter++}`;
    }

    const [created] = await db
      .insert(kbCollections)
      .values({
        organizationId: orgId,
        knowledgeBaseId,
        name,
        slug: finalSlug,
        description,
        icon: body.icon ? String(body.icon) : "BookOpen",
        sortOrder,
        visibility,
      })
      .returning();

    return NextResponse.json({ ok: true, collection: created });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create collection or category.",
      },
      { status: 500 }
    );
  }
}
