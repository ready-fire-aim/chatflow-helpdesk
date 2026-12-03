import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticles, kbCategories, kbCollections } from "@/db/schema";
import { resolvePublicPortal } from "@/lib/kb/helpers";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string; articleSlug: string }> }
) {
  try {
    const { tenantSlug, articleSlug } = await context.params;
    const requestedKb = request.nextUrl.searchParams.get("kb");

    const portal = await resolvePublicPortal(tenantSlug, requestedKb);
    if (!portal || !portal.site) {
      return NextResponse.json(
        { error: "Help Center not found." },
        { status: 404 }
      );
    }

    const { organization, site } = portal;
    const db = getTenantDb(organization.id);

    // Strict visibility & status guard: ONLY published + public
    const [row] = await db
      .select({
        article: kbArticles,
        collectionName: kbCollections.name,
        collectionSlug: kbCollections.slug,
        categoryName: kbCategories.name,
        categorySlug: kbCategories.slug,
      })
      .from(kbArticles)
      .leftJoin(kbCollections, eq(kbArticles.collectionId, kbCollections.id))
      .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
      .where(
        and(
          eq(kbArticles.organizationId, organization.id),
          eq(kbArticles.knowledgeBaseId, site.id),
          eq(kbArticles.slug, articleSlug),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public")
        )
      )
      .limit(1);

    if (!row) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    // Increment viewsCount & uniqueVisitorsCount
    await db
      .update(kbArticles)
      .set({
        viewsCount: sql`${kbArticles.viewsCount} + 1`,
        uniqueVisitorsCount: sql`${kbArticles.uniqueVisitorsCount} + 1`,
      })
      .where(eq(kbArticles.id, row.article.id));

    // Fetch related public published articles (explicit relatedArticleIds or same collection)
    const explicitIds = Array.isArray(row.article.relatedArticleIds)
      ? row.article.relatedArticleIds.filter(Boolean)
      : [];

    const related = await db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
      })
      .from(kbArticles)
      .where(
        explicitIds.length > 0
          ? and(
              eq(kbArticles.organizationId, organization.id),
              eq(kbArticles.knowledgeBaseId, site.id),
              eq(kbArticles.status, "published"),
              eq(kbArticles.visibility, "public"),
              inArray(kbArticles.id, explicitIds)
            )
          : and(
              eq(kbArticles.organizationId, organization.id),
              eq(kbArticles.knowledgeBaseId, site.id),
              eq(kbArticles.status, "published"),
              eq(kbArticles.visibility, "public"),
              ne(kbArticles.id, row.article.id),
              row.article.collectionId
                ? eq(kbArticles.collectionId, row.article.collectionId)
                : sql`true`
            )
      )
      .orderBy(desc(kbArticles.viewsCount))
      .limit(5);

    return NextResponse.json({
      site: {
        id: site.id,
        name: site.name,
        slug: site.slug,
        brandColor: site.brandColor || "#2563eb",
      },
      article: {
        id: row.article.id,
        title: row.article.title,
        slug: row.article.slug,
        excerpt: row.article.excerpt,
        contentHtml: row.article.contentHtml,
        seoTitle: row.article.seoTitle,
        seoDescription: row.article.seoDescription,
        viewsCount: row.article.viewsCount + 1,
        helpfulCount: row.article.helpfulCount,
        notHelpfulCount: row.article.notHelpfulCount,
        publishedAt: row.article.publishedAt,
        updatedAt: row.article.updatedAt,
        collectionName: row.collectionName,
        collectionSlug: row.collectionSlug,
        categoryName: row.categoryName,
        categorySlug: row.categorySlug,
      },
      relatedArticles: related,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load article.",
      },
      { status: 500 }
    );
  }
}
