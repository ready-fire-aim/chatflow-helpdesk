import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, ne, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  kbArticles,
  kbCollections,
  kbFeedback,
  kbSearchLogs,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { DEFAULT_ORG_ID, ensureDefaultKnowledgeBase } from "@/lib/kb/helpers";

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

    await ensureDefaultKnowledgeBase(orgId, session.userId);
    const kbId = request.nextUrl.searchParams.get("knowledgeBaseId");

    const articleConds = [
      eq(kbArticles.organizationId, orgId),
      ne(kbArticles.status, "archived"),
    ];
    const colConds = [eq(kbCollections.organizationId, orgId)];
    const searchConds = [
      eq(kbSearchLogs.organizationId, orgId),
      eq(kbSearchLogs.resultsCount, 0),
    ];

    if (kbId && kbId !== "all") {
      articleConds.push(eq(kbArticles.knowledgeBaseId, kbId));
      colConds.push(eq(kbCollections.knowledgeBaseId, kbId));
      searchConds.push(eq(kbSearchLogs.knowledgeBaseId, kbId));
    }

    const [articles, colCountRows, zeroResultRows, recentFeedback] =
      await Promise.all([
        db
          .select({
            status: kbArticles.status,
            visibility: kbArticles.visibility,
            viewsCount: kbArticles.viewsCount,
            helpfulCount: kbArticles.helpfulCount,
            notHelpfulCount: kbArticles.notHelpfulCount,
            linkedInConversationsCount: kbArticles.linkedInConversationsCount,
          })
          .from(kbArticles)
          .where(and(...articleConds)),

        db
          .select({ value: count() })
          .from(kbCollections)
          .where(and(...colConds)),

        db
          .select({
            query: sql<string>`LOWER(TRIM(${kbSearchLogs.query}))`,
            searchCount: count(),
            lastSearchedAt: sql<string>`MAX(${kbSearchLogs.createdAt})`,
          })
          .from(kbSearchLogs)
          .where(and(...searchConds))
          .groupBy(sql`LOWER(TRIM(${kbSearchLogs.query}))`)
          .orderBy(desc(count()))
          .limit(20),

        db
          .select({
            id: kbFeedback.id,
            articleId: kbFeedback.articleId,
            articleTitle: kbArticles.title,
            articleSlug: kbArticles.slug,
            isHelpful: kbFeedback.isHelpful,
            comment: kbFeedback.comment,
            createdAt: kbFeedback.createdAt,
          })
          .from(kbFeedback)
          .innerJoin(kbArticles, eq(kbFeedback.articleId, kbArticles.id))
          .where(
            kbId && kbId !== "all"
              ? and(
                  eq(kbFeedback.organizationId, orgId),
                  eq(kbArticles.knowledgeBaseId, kbId)
                )
              : eq(kbFeedback.organizationId, orgId)
          )
          .orderBy(desc(kbFeedback.createdAt))
          .limit(20),
      ]);

    let publishedCount = 0;
    let internalSopCount = 0;
    let draftOrReviewCount = 0;
    let totalViews = 0;
    let totalHelpful = 0;
    let totalNotHelpful = 0;
    let totalLinkedInInbox = 0;

    for (const a of articles) {
      if (a.status === "published") publishedCount++;
      if (a.visibility === "internal") internalSopCount++;
      if (a.status === "draft" || a.status === "in_review" || a.status === "approved") {
        draftOrReviewCount++;
      }
      totalViews += Number(a.viewsCount || 0);
      totalHelpful += Number(a.helpfulCount || 0);
      totalNotHelpful += Number(a.notHelpfulCount || 0);
      totalLinkedInInbox += Number(a.linkedInConversationsCount || 0);
    }

    const totalVotes = totalHelpful + totalNotHelpful;
    const helpfulScorePercent =
      totalVotes > 0
        ? Math.round((totalHelpful / totalVotes) * 1000) / 10
        : null;

    return NextResponse.json({
      kpis: {
        publishedCount,
        internalSopCount,
        draftOrReviewCount,
        collectionsCount: Number(colCountRows[0]?.value || 0),
        totalViews,
        totalHelpful,
        totalNotHelpful,
        helpfulScorePercent,
        totalLinkedInInbox,
        zeroResultQueriesCount: zeroResultRows.length,
      },
      zeroResultSearches: zeroResultRows.map((r) => ({
        query: r.query,
        count: Number(r.searchCount || 0),
        lastSearchedAt: r.lastSearchedAt,
      })),
      recentFeedback,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to compute KB analytics.",
      },
      { status: 500 }
    );
  }
}
