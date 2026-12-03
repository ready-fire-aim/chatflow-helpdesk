import { NextRequest, NextResponse } from "next/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticles, kbCategories, kbCollections } from "@/db/schema";
import { resolvePublicPortal } from "@/lib/kb/helpers";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string }> }
) {
  try {
    const { tenantSlug } = await context.params;
    const requestedKb = request.nextUrl.searchParams.get("kb");
    const portal = await resolvePublicPortal(tenantSlug, requestedKb);

    if (!portal || !portal.site) {
      return NextResponse.json(
        { error: "Help Center not found." },
        { status: 404 }
      );
    }

    const { organization, site, siblingSites } = portal;
    const db = getTenantDb(organization.id);

    const [collections, categories, articleCounts, featuredArticles] =
      await Promise.all([
        db
          .select()
          .from(kbCollections)
          .where(
            and(
              eq(kbCollections.organizationId, organization.id),
              eq(kbCollections.knowledgeBaseId, site.id),
              eq(kbCollections.visibility, "public")
            )
          )
          .orderBy(asc(kbCollections.sortOrder), asc(kbCollections.name)),

        db
          .select()
          .from(kbCategories)
          .where(
            and(
              eq(kbCategories.organizationId, organization.id),
              eq(kbCategories.knowledgeBaseId, site.id),
              eq(kbCategories.visibility, "public")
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
              eq(kbArticles.organizationId, organization.id),
              eq(kbArticles.knowledgeBaseId, site.id),
              eq(kbArticles.status, "published"),
              eq(kbArticles.visibility, "public")
            )
          )
          .groupBy(kbArticles.collectionId),

        db
          .select({
            id: kbArticles.id,
            title: kbArticles.title,
            slug: kbArticles.slug,
            excerpt: kbArticles.excerpt,
            viewsCount: kbArticles.viewsCount,
            helpfulCount: kbArticles.helpfulCount,
            notHelpfulCount: kbArticles.notHelpfulCount,
            collectionId: kbArticles.collectionId,
            categoryId: kbArticles.categoryId,
            updatedAt: kbArticles.updatedAt,
          })
          .from(kbArticles)
          .where(
            and(
              eq(kbArticles.organizationId, organization.id),
              eq(kbArticles.knowledgeBaseId, site.id),
              eq(kbArticles.status, "published"),
              eq(kbArticles.visibility, "public")
            )
          )
          .orderBy(desc(kbArticles.viewsCount), desc(kbArticles.updatedAt))
          .limit(12),
      ]);

    const colCountMap = new Map<string, number>();
    for (const c of articleCounts) {
      if (c.collectionId) colCountMap.set(c.collectionId, Number(c.total || 0));
    }

    return NextResponse.json({
      organization: {
        name: organization.name,
        slug: organization.slug,
      },
      site: {
        id: site.id,
        name: site.name,
        slug: site.slug,
        brandColor: site.brandColor || "#2563eb",
        heroTitle: site.heroTitle || "How can we help you today?",
        heroSubtitle:
          site.heroSubtitle ||
          "Search our public knowledge base articles and step-by-step guides.",
        contactSupportEnabled: site.contactSupportEnabled,
      },
      siblingSites: siblingSites.map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        brandColor: s.brandColor,
      })),
      collections: collections.map((col) => ({
        ...col,
        articlesCount: colCountMap.get(col.id) || 0,
        categories: categories.filter((cat) => cat.collectionId === col.id),
      })),
      featuredArticles,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load Help Center.",
      },
      { status: 500 }
    );
  }
}
