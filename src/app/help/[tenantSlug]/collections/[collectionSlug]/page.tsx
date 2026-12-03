import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Eye,
  FileText,
  FolderOpen,
  LifeBuoy,
} from "lucide-react";
import { getTenantDb } from "@/db";
import { kbArticles, kbCategories, kbCollections } from "@/db/schema";
import { resolvePublicPortal } from "@/lib/kb/helpers";
import { PublicHelpSearch } from "@/components/kb/public-help-search";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string; collectionSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}): Promise<Metadata> {
  const { tenantSlug, collectionSlug } = await params;
  const { kb } = await searchParams;
  const portal = await resolvePublicPortal(tenantSlug, kb);

  if (!portal) {
    return { title: "Collection Not Found" };
  }

  const db = getTenantDb(portal.organization.id);
  const [collection] = await db
    .select()
    .from(kbCollections)
    .where(
      and(
        eq(kbCollections.knowledgeBaseId, portal.site.id),
        eq(kbCollections.slug, collectionSlug.toLowerCase()),
        eq(kbCollections.visibility, "public")
      )
    )
    .limit(1);

  if (!collection) {
    return { title: "Collection Not Found" };
  }

  return {
    title: `${collection.name} | ${portal.site.name}`,
    description:
      collection.description ||
      `Browse articles in ${collection.name} on ${portal.site.name}.`,
  };
}

export default async function PublicCollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string; collectionSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}) {
  const { tenantSlug, collectionSlug } = await params;
  const { kb } = await searchParams;

  const portal = await resolvePublicPortal(tenantSlug, kb);
  if (!portal) {
    notFound();
  }

  const { organization, site } = portal;
  const db = getTenantDb(organization.id);
  const kbQuerySuffix = `?kb=${encodeURIComponent(site.slug)}`;
  const brandColor = site.brandColor || "#2563eb";

  const [collection] = await db
    .select()
    .from(kbCollections)
    .where(
      and(
        eq(kbCollections.knowledgeBaseId, site.id),
        eq(kbCollections.slug, collectionSlug.toLowerCase()),
        eq(kbCollections.visibility, "public")
      )
    )
    .limit(1);

  if (!collection) {
    notFound();
  }

  const [categories, articles] = await Promise.all([
    db
      .select()
      .from(kbCategories)
      .where(
        and(
          eq(kbCategories.collectionId, collection.id),
          eq(kbCategories.visibility, "public")
        )
      )
      .orderBy(asc(kbCategories.sortOrder), asc(kbCategories.name)),
    db
      .select({
        id: kbArticles.id,
        categoryId: kbArticles.categoryId,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
        viewsCount: kbArticles.viewsCount,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.knowledgeBaseId, site.id),
          eq(kbArticles.collectionId, collection.id),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public")
        )
      )
      .orderBy(desc(kbArticles.viewsCount), asc(kbArticles.title)),
  ]);

  const validCategoryIds = new Set(categories.map((c) => c.id));
  const articlesByCategory = new Map<string, typeof articles>();
  const uncategorizedArticles: typeof articles = [];

  for (const art of articles) {
    if (art.categoryId && validCategoryIds.has(art.categoryId)) {
      const list = articlesByCategory.get(art.categoryId) || [];
      list.push(art);
      articlesByCategory.set(art.categoryId, list);
    } else {
      uncategorizedArticles.push(art);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact Branded Header + Search */}
      <header
        style={{ backgroundColor: brandColor }}
        className="text-white shadow-xs"
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <Link
            href={`/help/${tenantSlug}${kbQuerySuffix}`}
            className="flex items-center gap-2.5 font-bold text-white hover:opacity-95"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
              <LifeBuoy className="h-4.5 w-4.5" />
            </div>
            <span className="text-sm">{site.name}</span>
          </Link>

          <Link
            href={`/help/${tenantSlug}${kbQuerySuffix}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-black/20 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/30 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Collections</span>
          </Link>
        </div>

        <div className="mx-auto max-w-3xl px-6 pb-8 pt-2">
          <PublicHelpSearch tenantSlug={tenantSlug} kbSlug={site.slug} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8 space-y-6">
        {/* Breadcrumbs */}
        <nav className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <Link
            href={`/help/${tenantSlug}${kbQuerySuffix}`}
            className="hover:text-blue-600 font-medium"
          >
            Help Center
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="font-semibold text-slate-800">{collection.name}</span>
        </nav>

        {/* Collection Header Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs">
          <div className="flex items-start gap-4">
            <div
              style={{ color: brandColor }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100"
            >
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold text-slate-900">
                {collection.name}
              </h1>
              {collection.description && (
                <p className="text-xs leading-relaxed text-slate-600">
                  {collection.description}
                </p>
              )}
              <div className="pt-1 text-[11px] font-medium text-slate-400">
                {articles.length}{" "}
                {articles.length === 1 ? "article" : "articles"} in this collection
              </div>
            </div>
          </div>
        </div>

        {/* Empty State */}
        {articles.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2">
            <FileText className="mx-auto h-7 w-7 text-slate-400" />
            <div className="text-sm font-semibold text-slate-700">
              No public articles in this collection yet
            </div>
            <p className="text-xs text-slate-500">
              Use the search bar above or return to all collections.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Categorized Sections */}
            {categories.map((cat) => {
              const catArticles = articlesByCategory.get(cat.id) || [];
              if (catArticles.length === 0) return null;

              return (
                <section
                  key={cat.id}
                  className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="h-4 w-4 text-blue-600" />
                      <h2 className="text-sm font-bold text-slate-900">
                        {cat.name}
                      </h2>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {catArticles.length}{" "}
                      {catArticles.length === 1 ? "article" : "articles"}
                    </span>
                  </div>

                  {cat.description && (
                    <div className="border-b border-slate-100 px-5 py-2.5 text-xs text-slate-500">
                      {cat.description}
                    </div>
                  )}

                  <div className="divide-y divide-slate-100">
                    {catArticles.map((art) => (
                      <Link
                        key={art.id}
                        href={`/help/${tenantSlug}/articles/${encodeURIComponent(
                          art.slug
                        )}${kbQuerySuffix}`}
                        className="group flex items-start justify-between gap-4 px-5 py-4 hover:bg-blue-50/30 transition-colors"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                          <div className="min-w-0 space-y-1">
                            <div className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                              {art.title}
                            </div>
                            {art.excerpt && (
                              <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                                {art.excerpt}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400">
                          <Eye className="h-3 w-3" />
                          <span>{art.viewsCount}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              );
            })}

            {/* Uncategorized / General Articles in Collection */}
            {uncategorizedArticles.length > 0 && (
              <section className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                {categories.length > 0 && (
                  <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                    General Guides
                  </div>
                )}
                <div className="divide-y divide-slate-100">
                  {uncategorizedArticles.map((art) => (
                    <Link
                      key={art.id}
                      href={`/help/${tenantSlug}/articles/${encodeURIComponent(
                        art.slug
                      )}${kbQuerySuffix}`}
                      className="group flex items-start justify-between gap-4 px-5 py-4 hover:bg-blue-50/30 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                            {art.title}
                          </div>
                          {art.excerpt && (
                            <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                              {art.excerpt}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400">
                        <Eye className="h-3 w-3" />
                        <span>{art.viewsCount}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 text-center text-[11px] text-slate-400">
        Powered by {organization.name} Knowledge Base • Public Self-Service Portal
      </footer>
    </div>
  );
}
