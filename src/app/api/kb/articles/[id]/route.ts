import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  kbArticleRevisions,
  kbArticles,
  kbAttachments,
  kbCategories,
  kbCollections,
  kbFeedback,
  knowledgeBases,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import {
  DEFAULT_ORG_ID,
  slugifyKb,
  stripHtmlToExcerpt,
} from "@/lib/kb/helpers";
import { getStorageAdapter } from "@/lib/storage/adapter";
import { sanitizePlainOrKbHtml } from "@/lib/security/sanitize-html";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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

    const { id } = await context.params;

    const [articleRow] = await db
      .select({
        article: kbArticles,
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
      .where(
        and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId))
      )
      .limit(1);

    if (!articleRow) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    const [revisions, feedback, rawAttachments] = await Promise.all([
      db
        .select({
          id: kbArticleRevisions.id,
          revisionNumber: kbArticleRevisions.revisionNumber,
          title: kbArticleRevisions.title,
          contentHtml: kbArticleRevisions.contentHtml,
          changeSummary: kbArticleRevisions.changeSummary,
          createdAt: kbArticleRevisions.createdAt,
          editorName: users.name,
        })
        .from(kbArticleRevisions)
        .leftJoin(users, eq(kbArticleRevisions.editorUserId, users.id))
        .where(
          and(
            eq(kbArticleRevisions.articleId, id),
            eq(kbArticleRevisions.organizationId, orgId)
          )
        )
        .orderBy(desc(kbArticleRevisions.revisionNumber)),

      db
        .select()
        .from(kbFeedback)
        .where(
          and(
            eq(kbFeedback.articleId, id),
            eq(kbFeedback.organizationId, orgId)
          )
        )
        .orderBy(desc(kbFeedback.createdAt))
        .limit(20),

      db
        .select()
        .from(kbAttachments)
        .where(
          and(
            eq(kbAttachments.articleId, id),
            eq(kbAttachments.organizationId, orgId)
          )
        )
        .orderBy(desc(kbAttachments.createdAt)),
    ]);

    const adapter = getStorageAdapter();
    const attachments = rawAttachments.map((att) => ({
      ...att,
      signedUrl: adapter.createSignedUrl(att.storageKey, 86400),
    }));

    return NextResponse.json({
      article: {
        ...articleRow.article,
        collectionName: articleRow.collectionName,
        categoryName: articleRow.categoryName,
        siteName: articleRow.siteName,
        siteSlug: articleRow.siteSlug,
        authorName: articleRow.authorName,
      },
      revisions,
      feedback,
      attachments,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to fetch article.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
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
    const { id } = await context.params;
    const body = await request.json();

    const [existing] = await db
      .select()
      .from(kbArticles)
      .where(and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId)))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    const nextStatus =
      body.status &&
      [
        "draft",
        "in_review",
        "approved",
        "published",
        "scheduled",
        "archived",
      ].includes(body.status)
        ? String(body.status)
        : existing.status;

    const transitioningToPublished =
      (nextStatus === "published" || nextStatus === "approved") &&
      existing.status !== nextStatus;

    const allowed = await canUserManageKb(
      session.userId,
      orgId,
      transitioningToPublished ? "publish" : "edit"
    );

    if (!allowed) {
      return NextResponse.json(
        {
          error: transitioningToPublished
            ? "Forbidden: kb.publish permission required to approve or publish."
            : "Forbidden: kb.edit permission required.",
        },
        { status: 403 }
      );
    }

    const nextTitle =
      body.title !== undefined ? String(body.title).trim() : existing.title;
    const nextContentHtml =
      body.contentHtml !== undefined
        ? sanitizePlainOrKbHtml(String(body.contentHtml))
        : existing.contentHtml;
    const nextExcerpt =
      body.excerpt !== undefined
        ? String(body.excerpt).trim() || stripHtmlToExcerpt(nextContentHtml)
        : body.contentHtml !== undefined && !existing.excerpt
        ? stripHtmlToExcerpt(nextContentHtml)
        : existing.excerpt;

    const updates: Partial<typeof kbArticles.$inferInsert> = {
      title: nextTitle,
      contentHtml: nextContentHtml,
      excerpt: nextExcerpt,
      status: nextStatus,
      lastEditorUserId: session.userId,
      updatedAt: new Date(),
    };

    if (body.slug !== undefined && String(body.slug).trim()) {
      updates.slug = slugifyKb(String(body.slug), "article");
    }
    if (body.collectionId !== undefined) {
      updates.collectionId = body.collectionId || null;
    }
    if (body.categoryId !== undefined) {
      updates.categoryId = body.categoryId || null;
    }
    if (
      body.visibility &&
      ["public", "private", "internal"].includes(body.visibility)
    ) {
      updates.visibility = body.visibility;
    }
    if (body.seoTitle !== undefined) {
      updates.seoTitle = body.seoTitle ? String(body.seoTitle).trim() : null;
    }
    if (body.seoDescription !== undefined) {
      updates.seoDescription = body.seoDescription
        ? String(body.seoDescription).trim()
        : null;
    }
    if (body.keywords !== undefined) {
      updates.keywords = Array.isArray(body.keywords)
        ? body.keywords.map((k: unknown) => String(k).trim()).filter(Boolean)
        : typeof body.keywords === "string"
        ? body.keywords
            .split(",")
            .map((k: string) => k.trim())
            .filter(Boolean)
        : [];
    }
    if (Array.isArray(body.relatedArticleIds)) {
      updates.relatedArticleIds = body.relatedArticleIds.map((rid: unknown) =>
        String(rid)
      );
    }
    if (body.contentJson !== undefined) {
      updates.contentJson = body.contentJson;
    }
    if (body.scheduledPublishAt !== undefined) {
      updates.scheduledPublishAt = body.scheduledPublishAt
        ? new Date(body.scheduledPublishAt)
        : null;
    }

    if (nextStatus === "published" && !existing.publishedAt) {
      updates.publishedAt = new Date();
    }
    if (transitioningToPublished) {
      updates.approvedByUserId = session.userId;
    }

    const contentChanged =
      nextTitle !== existing.title || nextContentHtml !== existing.contentHtml;

    const updated = await db.transaction(async (tx) => {
      const [saved] = await tx
        .update(kbArticles)
        .set(updates)
        .where(and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId)))
        .returning();

      if (contentChanged) {
        const [revInfo] = await tx
          .select({
            maxRev: sql<number>`COALESCE(MAX(${kbArticleRevisions.revisionNumber}), 0)`,
          })
          .from(kbArticleRevisions)
          .where(eq(kbArticleRevisions.articleId, id));

        let currentMax = Number(revInfo?.maxRev || 0);

        // If pre-seeded article had no v1 snapshot yet, preserve original content as v1 first
        if (currentMax === 0) {
          await tx.insert(kbArticleRevisions).values({
            organizationId: orgId,
            articleId: id,
            revisionNumber: 1,
            title: existing.title,
            contentHtml: existing.contentHtml,
            contentJson: existing.contentJson,
            editorUserId: existing.authorUserId,
            changeSummary: "Initial baseline version (v1)",
          });
          currentMax = 1;
        }

        const nextRevNum = currentMax + 1;
        await tx.insert(kbArticleRevisions).values({
          organizationId: orgId,
          articleId: id,
          revisionNumber: nextRevNum,
          title: saved.title,
          contentHtml: saved.contentHtml,
          contentJson: saved.contentJson,
          editorUserId: session.userId,
          changeSummary:
            body.changeSummary ||
            `Updated article content (v${nextRevNum})`,
        });
      }

      return saved;
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "kb.article_updated",
      entityType: "kb_article",
      entityId: updated.id,
      metadata: {
        title: updated.title,
        status: updated.status,
        visibility: updated.visibility,
        contentChanged,
      },
    });

    return NextResponse.json({ ok: true, article: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update article.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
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

    const { id } = await context.params;
    const permanent = request.nextUrl.searchParams.get("permanent") === "true";

    if (permanent) {
      await db
        .delete(kbArticles)
        .where(
          and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId))
        );
    } else {
      await db
        .update(kbArticles)
        .set({ status: "archived", updatedAt: new Date() })
        .where(
          and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId))
        );
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: permanent ? "kb.article_deleted" : "kb.article_archived",
      entityType: "kb_article",
      entityId: id,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete article.",
      },
      { status: 500 }
    );
  }
}
