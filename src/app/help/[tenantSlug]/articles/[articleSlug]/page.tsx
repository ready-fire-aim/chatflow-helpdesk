import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  ArrowLeft,
  Calendar,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  LifeBuoy,
  List,
  Mail,
} from "lucide-react";
import { getTenantDb } from "@/db";
import {
  kbArticles,
  kbAttachments,
  kbCategories,
  kbCollections,
  users,
} from "@/db/schema";
import { resolvePublicPortal, slugifyKb } from "@/lib/kb/helpers";
import { getStorageAdapter } from "@/lib/storage/adapter";
import { PublicHelpSearch } from "@/components/kb/public-help-search";
import { ArticleFeedbackWidget } from "@/components/kb/article-feedback-widget";

export const dynamic = "force-dynamic";

interface HeadingOutlineItem {
  id: string;
  text: string;
  level: 2 | 3;
}

function buildSanitizedHtmlAndOutline(rawHtml: string): {
  html: string;
  outline: HeadingOutlineItem[];
  readingMinutes: number;
} {
  // Defense-in-depth: strip script/iframe tags and inline event handlers
  let safe = rawHtml
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "");

  const outline: HeadingOutlineItem[] = [];
  let index = 0;

  safe = safe.replace(
    /<(h2|h3)([^>]*)>([\s\S]*?)<\/\1>/gi,
    (_full, tagName: string, attrs: string, innerHtml: string) => {
      const level = tagName.toLowerCase() === "h2" ? 2 : 3;
      const plainText = innerHtml
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/\s+/g, " ")
        .trim();

      if (!plainText) {
        return `<${tagName}${attrs}>${innerHtml}</${tagName}>`;
      }

      index += 1;
      const id = `${slugifyKb(plainText, "section")}-${index}`;
      outline.push({ id, text: plainText, level });

      const cleanedAttrs = attrs.replace(/\sid\s*=\s*["'][^"']*["']/gi, "");
      return `<${tagName}${cleanedAttrs} id="${id}" class="scroll-mt-6">${innerHtml}</${tagName}>`;
    }
  );

  const plainWords = safe
    .replace(/<[^>]+>/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.ceil(plainWords / 200));

  return { html: safe, outline, readingMinutes };
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string; articleSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}): Promise<Metadata> {
  const { tenantSlug, articleSlug } = await params;
  const { kb } = await searchParams;
  const portal = await resolvePublicPortal(tenantSlug, kb);

  if (!portal) {
    return { title: "Article Not Found" };
  }

  const db = getTenantDb(portal.organization.id);
  const [article] = await db
    .select({
      title: kbArticles.title,
      excerpt: kbArticles.excerpt,
      seoTitle: kbArticles.seoTitle,
      seoDescription: kbArticles.seoDescription,
      keywords: kbArticles.keywords,
    })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.knowledgeBaseId, portal.site.id),
        eq(kbArticles.slug, articleSlug.toLowerCase()),
        eq(kbArticles.status, "published"),
        eq(kbArticles.visibility, "public")
      )
    )
    .limit(1);

  if (!article) {
    return { title: "Article Not Found" };
  }

  return {
    title: `${article.seoTitle || article.title} | ${portal.site.name}`,
    description: article.seoDescription || article.excerpt || undefined,
    keywords:
      Array.isArray(article.keywords) && article.keywords.length > 0
        ? article.keywords
        : undefined,
  };
}

export default async function PublicArticlePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string; articleSlug: string }>;
  searchParams: Promise<{ kb?: string }>;
}) {
  const { tenantSlug, articleSlug } = await params;
  const { kb } = await searchParams;

  const portal = await resolvePublicPortal(tenantSlug, kb);
  if (!portal) {
    notFound();
  }

  const { organization, site, supportEmail } = portal;
  const db = getTenantDb(organization.id);
  const kbQuerySuffix = `?kb=${encodeURIComponent(site.slug)}`;
  const brandColor = site.brandColor || "#2563eb";

  // Strictly enforce status = 'published' AND visibility = 'public'
  const [article] = await db
    .select()
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.knowledgeBaseId, site.id),
        eq(kbArticles.slug, articleSlug.toLowerCase()),
        eq(kbArticles.status, "published"),
        eq(kbArticles.visibility, "public")
      )
    )
    .limit(1);

  if (!article) {
    notFound();
  }

  // Atomically increment view and visitor counters
  await db
    .update(kbArticles)
    .set({
      viewsCount: sql`${kbArticles.viewsCount} + 1`,
      uniqueVisitorsCount: sql`${kbArticles.uniqueVisitorsCount} + 1`,
    })
    .where(eq(kbArticles.id, article.id));

  const [collectionRow, categoryRow, authorRow, rawAttachments] =
    await Promise.all([
      article.collectionId
        ? db
            .select()
            .from(kbCollections)
            .where(
              and(
                eq(kbCollections.id, article.collectionId),
                eq(kbCollections.visibility, "public")
              )
            )
            .limit(1)
            .then((r) => r[0] || null)
        : Promise.resolve(null),
      article.categoryId
        ? db
            .select()
            .from(kbCategories)
            .where(
              and(
                eq(kbCategories.id, article.categoryId),
                eq(kbCategories.visibility, "public")
              )
            )
            .limit(1)
            .then((r) => r[0] || null)
        : Promise.resolve(null),
      article.authorUserId
        ? db
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, article.authorUserId))
            .limit(1)
            .then((r) => r[0] || null)
        : Promise.resolve(null),
      db
        .select()
        .from(kbAttachments)
        .where(eq(kbAttachments.articleId, article.id)),
    ]);

  const storageAdapter = getStorageAdapter();
  const articleAttachments = rawAttachments.map((att) => ({
    ...att,
    signedUrl: storageAdapter.createSignedUrl(att.storageKey, 86400),
  }));

  // Fetch Related Public Articles (explicit relatedArticleIds first, then sibling articles)
  const relatedArticles: Array<{
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
  }> = [];

  if (
    Array.isArray(article.relatedArticleIds) &&
    article.relatedArticleIds.length > 0
  ) {
    const explicit = await db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
      })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.knowledgeBaseId, site.id),
          inArray(kbArticles.id, article.relatedArticleIds),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public")
        )
      )
      .limit(5);
    relatedArticles.push(...explicit);
  }

  if (relatedArticles.length < 5 && article.collectionId) {
    const existingIds = new Set([
      article.id,
      ...relatedArticles.map((r) => r.id),
    ]);
    const siblings = await db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        excerpt: kbArticles.excerpt,
      })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.knowledgeBaseId, site.id),
          eq(kbArticles.collectionId, article.collectionId),
          ne(kbArticles.id, article.id),
          eq(kbArticles.status, "published"),
          eq(kbArticles.visibility, "public")
        )
      )
      .orderBy(desc(kbArticles.viewsCount))
      .limit(5);

    for (const sib of siblings) {
      if (!existingIds.has(sib.id) && relatedArticles.length < 5) {
        relatedArticles.push(sib);
      }
    }
  }

  const { html: cleanHtml, outline, readingMinutes } =
    buildSanitizedHtmlAndOutline(article.contentHtml || "");

  const updatedDateFormatted = new Date(
    article.updatedAt || article.publishedAt || article.createdAt
  ).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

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
            href={
              collectionRow
                ? `/help/${tenantSlug}/collections/${encodeURIComponent(
                    collectionRow.slug
                  )}${kbQuerySuffix}`
                : `/help/${tenantSlug}${kbQuerySuffix}`
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-black/20 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/30 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>
              {collectionRow ? `Back to ${collectionRow.name}` : "Help Center"}
            </span>
          </Link>
        </div>

        <div className="mx-auto max-w-3xl px-6 pb-8 pt-2">
          <PublicHelpSearch tenantSlug={tenantSlug} kbSlug={site.slug} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8 space-y-6">
        {/* Breadcrumbs */}
        <nav className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <Link
            href={`/help/${tenantSlug}${kbQuerySuffix}`}
            className="hover:text-blue-600 font-medium"
          >
            Help Center
          </Link>
          {collectionRow && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <Link
                href={`/help/${tenantSlug}/collections/${encodeURIComponent(
                  collectionRow.slug
                )}${kbQuerySuffix}`}
                className="hover:text-blue-600 font-medium"
              >
                {collectionRow.name}
              </Link>
            </>
          )}
          {categoryRow && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-slate-600">{categoryRow.name}</span>
            </>
          )}
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="font-semibold text-slate-800 truncate max-w-[260px]">
            {article.title}
          </span>
        </nav>

        {/* Two-Column Article Layout (Content + Outline/Related Sidebar) */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_260px]">
          {/* Primary Article Column */}
          <div className="space-y-6 min-w-0">
            <article className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-2xs space-y-6">
              <header className="space-y-3 border-b border-slate-100 pb-5">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  {article.title}
                </h1>
                {article.excerpt && (
                  <p className="text-sm leading-relaxed text-slate-500">
                    {article.excerpt}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    Updated {updatedDateFormatted}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {readingMinutes} min read
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" />
                    {article.viewsCount + 1} views
                  </span>
                  {authorRow?.name && (
                    <span>Written by {authorRow.name}</span>
                  )}
                </div>
              </header>

              {/* Rich HTML Body */}
              <div
                className="prose prose-slate prose-sm max-w-none text-slate-800 leading-relaxed prose-headings:font-bold prose-headings:text-slate-900 prose-a:text-blue-600 prose-code:rounded prose-code:bg-slate-100 prose-code:px-1 prose-code:py-0.5 prose-pre:bg-slate-900 prose-pre:text-slate-100"
                dangerouslySetInnerHTML={{ __html: cleanHtml }}
              />

              {/* Downloadable Article Attachments */}
              {articleAttachments.length > 0 && (
                <div className="border-t border-slate-100 pt-5 space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Downloadable Resources &amp; Attachments
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {articleAttachments.map((att) => (
                      <a
                        key={att.id}
                        href={att.signedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50/40 transition-colors"
                      >
                        <FileText className="h-3.5 w-3.5 text-blue-600" />
                        <span>{att.fileName}</span>
                        <span className="text-[10px] text-slate-400">
                          ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </article>

            {/* Helpful / Not Helpful Feedback Widget */}
            <ArticleFeedbackWidget
              tenantSlug={tenantSlug}
              articleSlug={article.slug}
              kbSlug={site.slug}
              initialHelpfulCount={article.helpfulCount}
              initialNotHelpfulCount={article.notHelpfulCount}
            />

            {/* Contact Support CTA */}
            {site.contactSupportEnabled && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Need additional help with this topic?
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Reach out to our team and mention &ldquo;{article.title}&rdquo;.
                  </p>
                </div>
                {supportEmail ? (
                  <a
                    href={`mailto:${supportEmail}?subject=${encodeURIComponent(
                      `Question about: ${article.title}`
                    )}`}
                    style={{ backgroundColor: brandColor }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95 transition-opacity"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    <span>Contact Support</span>
                  </a>
                ) : (
                  <Link
                    href="/inbox"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Mail className="h-3.5 w-3.5 text-blue-600" />
                    <span>Contact Support</span>
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* Right Sidebar: Outline + Related Articles */}
          <aside className="space-y-5">
            {outline.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <List className="h-3.5 w-3.5 text-blue-600" />
                  <span>On this page</span>
                </div>
                <ul className="space-y-1.5 text-xs">
                  {outline.map((item) => (
                    <li
                      key={item.id}
                      className={item.level === 3 ? "pl-3" : ""}
                    >
                      <a
                        href={`#${item.id}`}
                        className="block text-slate-600 hover:text-blue-600 leading-snug transition-colors"
                      >
                        {item.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {relatedArticles.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Related Articles
                </div>
                <div className="divide-y divide-slate-100">
                  {relatedArticles.map((rel) => (
                    <Link
                      key={rel.id}
                      href={`/help/${tenantSlug}/articles/${encodeURIComponent(
                        rel.slug
                      )}${kbQuerySuffix}`}
                      className="group flex items-start gap-2 py-2.5 first:pt-0 last:pb-0"
                    >
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                      <span className="text-xs font-medium text-slate-700 group-hover:text-blue-600 leading-snug transition-colors">
                        {rel.title}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 text-center text-[11px] text-slate-400">
        Powered by {organization.name} Knowledge Base • Public Self-Service Portal
      </footer>
    </div>
  );
}
