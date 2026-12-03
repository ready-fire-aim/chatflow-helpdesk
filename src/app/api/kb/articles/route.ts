import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db, getTenantDb, ciLike } from "@/db";
import {
  kbArticleRevisions,
  kbArticles,
  kbCategories,
  kbCollections,
  knowledgeBases,
  organizations,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import {
  DEFAULT_ORG_ID,
  ensureDefaultKnowledgeBase,
  slugifyKb,
  stripHtmlToExcerpt,
} from "@/lib/kb/helpers";
import { sanitizePlainOrKbHtml } from "@/lib/security/sanitize-html";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const tenantDb = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "view");
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    await ensureDefaultKnowledgeBase(orgId, session.userId);

    const { searchParams } = request.nextUrl;
    const kbId = searchParams.get("knowledgeBaseId");
    const collectionId = searchParams.get("collectionId");
    const categoryId = searchParams.get("categoryId");
    const status = searchParams.get("status");
    const visibility = searchParams.get("visibility");
    const q = searchParams.get("q")?.trim() || "";
    const includeArchived = searchParams.get("includeArchived") === "true";

    const conditions = [eq(kbArticles.organizationId, orgId)];

    if (kbId && kbId !== "all") {
      conditions.push(eq(kbArticles.knowledgeBaseId, kbId));
    }
    if (collectionId && collectionId !== "all") {
      conditions.push(eq(kbArticles.collectionId, collectionId));
    }
    if (categoryId && categoryId !== "all") {
      conditions.push(eq(kbArticles.categoryId, categoryId));
    }

    if (status && status !== "all") {
      if (status === "drafts") {
        conditions.push(inArray(kbArticles.status, ["draft", "in_review", "approved"]));
      } else {
        conditions.push(eq(kbArticles.status, status));
      }
    } else if (!includeArchived) {
      conditions.push(ne(kbArticles.status, "archived"));
    }

    if (visibility && visibility !== "all") {
      conditions.push(eq(kbArticles.visibility, visibility));
    }

    if (q) {
      conditions.push(
        or(
          ciLike(kbArticles.title, `%${q}%`),
          ciLike(kbArticles.excerpt, `%${q}%`),
          ciLike(kbArticles.contentHtml, `%${q}%`),
          sql`LOWER(CAST(${kbArticles.keywords} AS TEXT)) LIKE LOWER(${`%${q}%`})`
        )!
      );
    }

    const [[org], rows] = await Promise.all([
      db
        .select({ slug: organizations.slug })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1),
      tenantDb
        .select({
          id: kbArticles.id,
          knowledgeBaseId: kbArticles.knowledgeBaseId,
          collectionId: kbArticles.collectionId,
          categoryId: kbArticles.categoryId,
          title: kbArticles.title,
          slug: kbArticles.slug,
          excerpt: kbArticles.excerpt,
          contentHtml: kbArticles.contentHtml,
          status: kbArticles.status,
          visibility: kbArticles.visibility,
          seoTitle: kbArticles.seoTitle,
          seoDescription: kbArticles.seoDescription,
          keywords: kbArticles.keywords,
          viewsCount: kbArticles.viewsCount,
          uniqueVisitorsCount: kbArticles.uniqueVisitorsCount,
          linkedInConversationsCount: kbArticles.linkedInConversationsCount,
          helpfulCount: kbArticles.helpfulCount,
          notHelpfulCount: kbArticles.notHelpfulCount,
          publishedAt: kbArticles.publishedAt,
          createdAt: kbArticles.createdAt,
          updatedAt: kbArticles.updatedAt,
          collectionName: kbCollections.name,
          categoryName: kbCategories.name,
          siteName: knowledgeBases.name,
          siteSlug: knowledgeBases.slug,
          authorName: users.name,
        })
        .from(kbArticles)
        .leftJoin(kbCollections, eq(kbArticles.collectionId, kbCollections.id))
        .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
        .leftJoin(knowledgeBases, eq(kbArticles.knowledgeBaseId, knowledgeBases.id))
        .leftJoin(users, eq(kbArticles.authorUserId, users.id))
        .where(and(...conditions))
        .orderBy(desc(kbArticles.updatedAt)),
    ]);

    const articleIds = rows.map((r) => r.id);
    const revMap = new Map<string, number>();

    if (articleIds.length > 0) {
      const revs = await tenantDb
        .select({
          articleId: kbArticleRevisions.articleId,
          maxRev: sql<number>`MAX(${kbArticleRevisions.revisionNumber})`,
        })
        .from(kbArticleRevisions)
        .where(inArray(kbArticleRevisions.articleId, articleIds))
        .groupBy(kbArticleRevisions.articleId);

      for (const r of revs) {
        revMap.set(r.articleId, Number(r.maxRev || 1));
      }
    }

    const articles = rows.map((row) => {
      const totalVotes = row.helpfulCount + row.notHelpfulCount;
      const helpfulPercent =
        totalVotes > 0 ? Math.round((row.helpfulCount / totalVotes) * 100) : null;

      return {
        ...row,
        revisionNumber: revMap.get(row.id) || 1,
        helpfulPercent,
        organizationSlug: org?.slug || "acme",
      };
    });

    return NextResponse.json({ articles });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load KB articles.",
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
    const tenantDb = getTenantDb(orgId);
    const body = await request.json();

    const requestedStatus = [
      "draft",
      "in_review",
      "approved",
      "published",
      "scheduled",
    ].includes(body.status)
      ? String(body.status)
      : "draft";

    const needsPublishPerm =
      requestedStatus === "published" || requestedStatus === "approved";
    const allowed = await canUserManageKb(
      session.userId,
      orgId,
      needsPublishPerm ? "publish" : "edit"
    );
    if (!allowed) {
      return NextResponse.json(
        {
          error: needsPublishPerm
            ? "Forbidden: kb.publish permission required to publish directly."
            : "Forbidden: kb.edit permission required.",
        },
        { status: 403 }
      );
    }

    const title = String(body.title || "").trim();
    if (!title) {
      return NextResponse.json(
        { error: "Article title is required." },
        { status: 400 }
      );
    }

    let knowledgeBaseId = String(body.knowledgeBaseId || "").trim();
    if (!knowledgeBaseId) {
      const sites = await ensureDefaultKnowledgeBase(orgId, session.userId);
      knowledgeBaseId = sites[0].id;
    }

    // Verify KB belongs to org
    const [kb] = await tenantDb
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

    const baseSlug = slugifyKb(body.slug ? String(body.slug) : title, "article");
    const existingSlugs = await tenantDb
      .select({ slug: kbArticles.slug })
      .from(kbArticles)
      .where(eq(kbArticles.knowledgeBaseId, knowledgeBaseId));
    const taken = new Set(existingSlugs.map((e) => e.slug));
    let finalSlug = baseSlug;
    let counter = 2;
    while (taken.has(finalSlug)) {
      finalSlug = `${baseSlug}-${counter++}`;
    }

    const contentHtml = sanitizePlainOrKbHtml(String(body.contentHtml || "<p></p>"));
    const excerpt = body.excerpt
      ? String(body.excerpt).trim()
      : stripHtmlToExcerpt(contentHtml);
    const visibility = ["public", "private", "internal"].includes(body.visibility)
      ? String(body.visibility)
      : "public";
    const keywords: string[] = Array.isArray(body.keywords)
      ? body.keywords.map((k: unknown) => String(k).trim()).filter(Boolean)
      : typeof body.keywords === "string"
      ? body.keywords
          .split(",")
          .map((k: string) => k.trim())
          .filter(Boolean)
      : [];
    const relatedArticleIds: string[] = Array.isArray(body.relatedArticleIds)
      ? body.relatedArticleIds.map((id: unknown) => String(id))
      : [];

    const created = await tenantDb.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(kbArticles)
        .values({
          organizationId: orgId,
          knowledgeBaseId,
          collectionId: body.collectionId || null,
          categoryId: body.categoryId || null,
          title,
          slug: finalSlug,
          excerpt,
          contentHtml,
          contentJson: body.contentJson || null,
          status: requestedStatus,
          visibility,
          seoTitle: body.seoTitle ? String(body.seoTitle).trim() : title,
          seoDescription: body.seoDescription
            ? String(body.seoDescription).trim()
            : excerpt,
          keywords,
          relatedArticleIds,
          authorUserId: session.userId,
          lastEditorUserId: session.userId,
          approvedByUserId: needsPublishPerm ? session.userId : null,
          scheduledPublishAt: body.scheduledPublishAt
            ? new Date(body.scheduledPublishAt)
            : null,
          publishedAt: requestedStatus === "published" ? new Date() : null,
        })
        .returning();

      await tx.insert(kbArticleRevisions).values({
        organizationId: orgId,
        articleId: inserted.id,
        revisionNumber: 1,
        title: inserted.title,
        contentHtml: inserted.contentHtml,
        contentJson: inserted.contentJson,
        editorUserId: session.userId,
        changeSummary:
          body.changeSummary ||
          (requestedStatus === "published"
            ? "Initial published version (v1)"
            : "Initial draft created (v1)"),
      });

      return inserted;
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "kb.article_created",
      entityType: "kb_article",
      entityId: created.id,
      metadata: {
        title: created.title,
        status: created.status,
        visibility: created.visibility,
      },
    });

    return NextResponse.json({ ok: true, article: created });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to create KB article.",
      },
      { status: 500 }
    );
  }
}
