import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  Eye,
  FileText,
  FolderOpen,
  LifeBuoy,
  Mail,
  ThumbsUp,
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
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}): Promise<Metadata> {
  const { tenantSlug } = await params;
  const { kb } = await searchParams;
  const portal = await resolvePublicPortal(tenantSlug, kb);

  if (!portal) {
    return { title: "Help Center Not Found" };
  }

  return {
    title: `${portal.site.name} | Official Documentation & Support`,
    description:
      portal.site.heroSubtitle ||
      `Browse public help guides, FAQs, and tutorials for ${portal.organization.name}.`,
  };
}

export default async function PublicHelpCenterPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}) {
  const { tenantSlug } = await params;
  const { kb } = await searchParams;

  const portal = await resolvePublicPortal(tenantSlug, kb);
  if (!portal) {
    notFound();
  }

  const { organization, site, siblingSites, supportEmail } = portal;
  const db = getTenantDb(organization.id);
  const kbQuerySuffix = `?kb=${encodeURIComponent(site.slug)}`;

  const [collections, categories, publicArticles] = await Promise.all([
    db
      .select()
      .from(kbCollections)
      .where(
        and(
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
          eq(kbCategories.knowledgeBaseId, site.id),
          eq(kbCategories.visibility, "public")
        )
      )
      .orderBy(asc(kbCategories.sortOrder), asc(kbCategories.name)),
    db
      .select({
        id: kbArticles.id,
        collectionId: kbArticles.collectionId,
        categoryId: kbArticles.categoryId,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
        viewsCount: kbArticles.viewsCount,
        helpfulCount: kbArticles.helpfulCount,
        notHelpfulCount: kbArticles.notHelpfulCount,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.knowledgeBaseId, site.id),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public")
        )
      )
      .orderBy(desc(kbArticles.viewsCount), desc(kbArticles.updatedAt)),
  ]);

  const collectionCountMap = new Map<string, number>();
  const collectionNameMap = new Map<string, string>();
  for (const col of collections) {
    collectionNameMap.set(col.id, col.name);
  }
  for (const art of publicArticles) {
    if (art.collectionId) {
      collectionCountMap.set(
        art.collectionId,
        (collectionCountMap.get(art.collectionId) || 0) + 1
      );
    }
  }

  const categoriesByCollection = new Map<string, typeof categories>();
  for (const cat of categories) {
    if (!cat.collectionId) continue;
    const bucket = categoriesByCollection.get(cat.collectionId) || [];
    bucket.push(cat);
    categoriesByCollection.set(cat.collectionId, bucket);
  }

  const featuredArticles = publicArticles.slice(0, 6);
  const brandColor = site.brandColor || "#2563eb";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Public Help Center Header */}
      <header
        style={{ backgroundColor: brandColor }}
        className="text-white shadow-xs"
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <Link
            href={`/help/${tenantSlug}${kbQuerySuffix}`}
            className="flex items-center gap-2.5 font-bold text-white hover:opacity-95"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 backdrop-blur-xs">
              <LifeBuoy className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="text-sm leading-tight">{site.name}</div>
              <div className="text-[10px] font-normal text-white/75">
                {organization.name} Documentation
              </div>
            </div>
          </Link>

          <div className="flex items-center gap-2 text-xs">
            {siblingSites.length > 1 && (
              <div className="hidden sm:flex items-center gap-1 rounded-lg bg-black/15 p-1">
                {siblingSites.map((sibling) => {
                  const isActive = sibling.id === site.id;
                  return (
                    <Link
                      key={sibling.id}
                      href={`/help/${tenantSlug}?kb=${encodeURIComponent(sibling.slug)}`}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${isActive
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-white/85 hover:bg-white/10"
                        }`}
                    >
                      {sibling.name}
                    </Link>
                  );
                })}
              </div>
            )}

            <Link
              href="/inbox"
              className="rounded-lg bg-black/20 px-3 py-1.5 font-medium text-white hover:bg-black/30 transition-colors"
            >
              Agent Workspace
            </Link>
          </div>
        </div>

        {/* Search Hero */}
        <div className="mx-auto max-w-3xl px-6 pb-14 pt-8 text-center">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {site.heroTitle || "How can we help you today?"}
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-white/85">
            {site.heroSubtitle ||
              "Search step-by-step guides, troubleshooting articles, and product FAQs."}
          </p>

          <PublicHelpSearch tenantSlug={tenantSlug} kbSlug={site.slug} />
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-10 space-y-10">
        {/* Collections Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              Browse by Collection
            </h2>
            <span className="text-xs text-slate-400">
              {publicArticles.length} public{" "}
              {publicArticles.length === 1 ? "article" : "articles"}
            </span>
          </div>

          {collections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2">
              <BookOpen className="mx-auto h-7 w-7 text-slate-400" />
              <div className="text-sm font-semibold text-slate-700">
                No public collections published yet
              </div>
              <p className="text-xs text-slate-500">
                Check back soon or reach out to our support team for direct assistance.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {collections.map((col) => {
                const count = collectionCountMap.get(col.id) || 0;
                const colCats = categoriesByCollection.get(col.id) || [];

                return (
                  <Link
                    key={col.id}
                    href={`/help/${tenantSlug}/collections/${encodeURIComponent(
                      col.slug
                    )}${kbQuerySuffix}`}
                    className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-2xs transition-all hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md"
                  >
                    <div>
                      <div
                        style={{ color: brandColor }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 group-hover:bg-blue-50 transition-colors"
                      >
                        <BookOpen className="h-5 w-5" />
                      </div>
                      <h3 className="mt-3.5 text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                        {col.name}
                      </h3>
                      {col.description && (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-500">
                          {col.description}
                        </p>
                      )}

                      {colCats.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {colCats.slice(0, 3).map((cat) => (
                            <span
                              key={cat.id}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600"
                            >
                              <FolderOpen className="h-2.5 w-2.5 text-slate-400" />
                              {cat.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] font-semibold text-blue-600">
                      <span>
                        {count} {count === 1 ? "article" : "articles"}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* Popular / Featured Guides */}
        {featuredArticles.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              Popular Guides & FAQs
            </h2>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {featuredArticles.map((art) => {
                const colName = art.collectionId
                  ? collectionNameMap.get(art.collectionId)
                  : null;
                const totalVotes = art.helpfulCount + art.notHelpfulCount;

                return (
                  <Link
                    key={art.id}
                    href={`/help/${tenantSlug}/articles/${encodeURIComponent(
                      art.slug
                    )}${kbQuerySuffix}`}
                    className="group flex items-start gap-3.5 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition-colors hover:border-blue-300 hover:bg-blue-50/20"
                  >
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                        {art.title}
                      </div>
                      {art.excerpt && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                          {art.excerpt}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
                        {colName && (
                          <span className="font-medium text-slate-600">
                            {colName}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3 w-3" />
                          {art.viewsCount} views
                        </span>
                        {totalVotes > 0 && (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                            <ThumbsUp className="h-3 w-3" />
                            {art.helpfulCount} helpful
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Contact Support Banner */}
        {site.contactSupportEnabled && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">
                Still can&apos;t find what you&apos;re looking for?
              </h3>
              <p className="text-xs text-slate-500">
                Our support specialists are ready to help you directly.
              </p>
            </div>
            {supportEmail ? (
              <a
                href={`mailto:${supportEmail}`}
                style={{ backgroundColor: brandColor }}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs hover:opacity-95 transition-opacity"
              >
                <Mail className="h-3.5 w-3.5" />
                <span>Email {supportEmail}</span>
              </a>
            ) : (
              <Link
                href="/inbox"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <Mail className="h-3.5 w-3.5 text-blue-600" />
                <span>Contact Support Team</span>
              </Link>
            )}
          </section>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 text-center text-[11px] text-slate-400">
        Powered by {organization.name} Knowledge Base • Public Self-Service Portal
      </footer>
    </div>
  );
}
