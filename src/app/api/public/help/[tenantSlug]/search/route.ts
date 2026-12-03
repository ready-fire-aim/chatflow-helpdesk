import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import {
  kbArticles,
  kbCategories,
  kbCollections,
  kbSearchLogs,
} from "@/db/schema";
import { resolvePublicPortal } from "@/lib/kb/helpers";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string }> }
) {
  try {
    const { tenantSlug } = await context.params;
    const { searchParams } = request.nextUrl;
    const requestedKb = searchParams.get("kb");
    const q = (searchParams.get("q") || "").trim();
    const shouldLog = searchParams.get("log") !== "0";

    const portal = await resolvePublicPortal(tenantSlug, requestedKb);
    if (!portal || !portal.site) {
      return NextResponse.json(
        { error: "Help Center not found." },
        { status: 404 }
      );
    }

    if (!q) {
      return NextResponse.json({ results: [], searchLogId: null });
    }

    const { organization, site } = portal;
    const db = getTenantDb(organization.id);

    // Strict filter: ONLY status = 'published' AND visibility = 'public'
    const results = await db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
        collectionName: kbCollections.name,
        collectionSlug: kbCollections.slug,
        categoryName: kbCategories.name,
        viewsCount: kbArticles.viewsCount,
      })
      .from(kbArticles)
      .leftJoin(kbCollections, eq(kbArticles.collectionId, kbCollections.id))
      .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
      .where(
        and(
          eq(kbArticles.organizationId, organization.id),
          eq(kbArticles.knowledgeBaseId, site.id),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public"),
          or(
            ciLike(kbArticles.title, `%${q}%`),
            ciLike(kbArticles.excerpt, `%${q}%`),
            ciLike(kbArticles.contentHtml, `%${q}%`),
            sql`LOWER(CAST(${kbArticles.keywords} AS TEXT)) LIKE LOWER(${`%${q}%`})`
          )!
        )
      )
      .orderBy(desc(kbArticles.viewsCount), desc(kbArticles.updatedAt))
      .limit(15);

    let searchLogId: string | null = null;
    if (shouldLog && q.length >= 2) {
      const [logRow] = await db
        .insert(kbSearchLogs)
        .values({
          organizationId: organization.id,
          knowledgeBaseId: site.id,
          query: q.slice(0, 255),
          resultsCount: results.length,
        })
        .returning({ id: kbSearchLogs.id });
      searchLogId = logRow?.id || null;
    }

    return NextResponse.json({
      results,
      resultsCount: results.length,
      searchLogId,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to search Help Center.",
      },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string }> }
) {
  try {
    const { tenantSlug } = await context.params;
    const body = await request.json();
    const searchLogId = String(body.searchLogId || "").trim();
    const clickedArticleId = String(body.clickedArticleId || "").trim();

    if (!searchLogId || !clickedArticleId) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const portal = await resolvePublicPortal(tenantSlug, body.kb);
    if (!portal) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    const db = getTenantDb(portal.organization.id);

    await db
      .update(kbSearchLogs)
      .set({ clickedArticleId })
      .where(
        and(
          eq(kbSearchLogs.id, searchLogId),
          eq(kbSearchLogs.organizationId, portal.organization.id)
        )
      );

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
