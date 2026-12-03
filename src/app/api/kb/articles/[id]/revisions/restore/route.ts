import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticleRevisions, kbArticles } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import { DEFAULT_ORG_ID, stripHtmlToExcerpt } from "@/lib/kb/helpers";

export async function POST(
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
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { id: articleId } = await context.params;
    const body = await request.json();
    const revisionId = String(body.revisionId || "").trim();

    if (!revisionId) {
      return NextResponse.json(
        { error: "revisionId is required." },
        { status: 400 }
      );
    }

    const [targetRev] = await db
      .select()
      .from(kbArticleRevisions)
      .where(
        and(
          eq(kbArticleRevisions.id, revisionId),
          eq(kbArticleRevisions.articleId, articleId),
          eq(kbArticleRevisions.organizationId, orgId)
        )
      )
      .limit(1);

    if (!targetRev) {
      return NextResponse.json(
        { error: "Revision not found." },
        { status: 404 }
      );
    }

    const result = await db.transaction(async (tx) => {
      const [revInfo] = await tx
        .select({
          maxRev: sql<number>`COALESCE(MAX(${kbArticleRevisions.revisionNumber}), 1)`,
        })
        .from(kbArticleRevisions)
        .where(eq(kbArticleRevisions.articleId, articleId));

      const nextRevNum = Number(revInfo?.maxRev || 1) + 1;

      const [updatedArticle] = await tx
        .update(kbArticles)
        .set({
          title: targetRev.title,
          contentHtml: targetRev.contentHtml,
          contentJson: targetRev.contentJson,
          excerpt: stripHtmlToExcerpt(targetRev.contentHtml),
          lastEditorUserId: session.userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(kbArticles.id, articleId),
            eq(kbArticles.organizationId, orgId)
          )
        )
        .returning();

      const [auditRevision] = await tx
        .insert(kbArticleRevisions)
        .values({
          organizationId: orgId,
          articleId,
          revisionNumber: nextRevNum,
          title: targetRev.title,
          contentHtml: targetRev.contentHtml,
          contentJson: targetRev.contentJson,
          editorUserId: session.userId,
          changeSummary: `Restored from v${targetRev.revisionNumber}`,
        })
        .returning();

      return { updatedArticle, auditRevision };
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "kb.article_revision_restored",
      entityType: "kb_article",
      entityId: articleId,
      metadata: {
        restoredFromRevision: targetRev.revisionNumber,
        newRevisionNumber: result.auditRevision.revisionNumber,
      },
    });

    return NextResponse.json({
      ok: true,
      article: result.updatedArticle,
      revision: result.auditRevision,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to restore revision.",
      },
      { status: 500 }
    );
  }
}
