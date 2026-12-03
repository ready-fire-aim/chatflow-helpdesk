import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticles, kbFeedback } from "@/db/schema";
import { computeVisitorHash, resolvePublicPortal } from "@/lib/kb/helpers";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tenantSlug: string; articleSlug: string }> }
) {
  try {
    const { tenantSlug, articleSlug } = await context.params;
    const body = await request.json();

    if (typeof body.isHelpful !== "boolean") {
      return NextResponse.json(
        { error: "isHelpful boolean is required." },
        { status: 400 }
      );
    }

    const portal = await resolvePublicPortal(tenantSlug, body.kb);
    if (!portal || !portal.site) {
      return NextResponse.json(
        { error: "Help Center not found." },
        { status: 404 }
      );
    }

    const { organization, site } = portal;
    const db = getTenantDb(organization.id);

    // Strictly match published + public article
    const [article] = await db
      .select({
        id: kbArticles.id,
        helpfulCount: kbArticles.helpfulCount,
        notHelpfulCount: kbArticles.notHelpfulCount,
      })
      .from(kbArticles)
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

    if (!article) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    const forwarded = request.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : "127.0.0.1";
    const ua = request.headers.get("user-agent") || "browser";
    const clientToken = body.visitorToken ? String(body.visitorToken).slice(0, 64) : "";
    const visitorHash = computeVisitorHash(`${ip}:${clientToken}`, ua);
    const comment = body.comment ? String(body.comment).trim().slice(0, 2000) : null;

    const updatedCounts = await db.transaction(async (tx) => {
      const [existingVote] = await tx
        .select()
        .from(kbFeedback)
        .where(
          and(
            eq(kbFeedback.organizationId, organization.id),
            eq(kbFeedback.articleId, article.id),
            eq(kbFeedback.visitorHash, visitorHash)
          )
        )
        .limit(1);

      if (existingVote) {
        await tx
          .update(kbFeedback)
          .set({
            isHelpful: body.isHelpful,
            comment: comment !== null ? comment : existingVote.comment,
          })
          .where(eq(kbFeedback.id, existingVote.id));

        // Adjust counters only if vote flipped
        if (existingVote.isHelpful !== body.isHelpful) {
          const [updated] = await tx
            .update(kbArticles)
            .set(
              body.isHelpful
                ? {
                    helpfulCount: sql`${kbArticles.helpfulCount} + 1`,
                    notHelpfulCount: sql`MAX(0, ${kbArticles.notHelpfulCount} - 1)`,
                  }
                : {
                    helpfulCount: sql`MAX(0, ${kbArticles.helpfulCount} - 1)`,
                    notHelpfulCount: sql`${kbArticles.notHelpfulCount} + 1`,
                  }
            )
            .where(eq(kbArticles.id, article.id))
            .returning({
              helpfulCount: kbArticles.helpfulCount,
              notHelpfulCount: kbArticles.notHelpfulCount,
            });
          return updated;
        }

        return {
          helpfulCount: article.helpfulCount,
          notHelpfulCount: article.notHelpfulCount,
        };
      }

      await tx.insert(kbFeedback).values({
        organizationId: organization.id,
        articleId: article.id,
        isHelpful: body.isHelpful,
        comment,
        visitorHash,
      });

      const [updated] = await tx
        .update(kbArticles)
        .set(
          body.isHelpful
            ? { helpfulCount: sql`${kbArticles.helpfulCount} + 1` }
            : { notHelpfulCount: sql`${kbArticles.notHelpfulCount} + 1` }
        )
        .where(eq(kbArticles.id, article.id))
        .returning({
          helpfulCount: kbArticles.helpfulCount,
          notHelpfulCount: kbArticles.notHelpfulCount,
        });

      return updated;
    });

    return NextResponse.json({
      ok: true,
      helpfulCount: updatedCounts.helpfulCount,
      notHelpfulCount: updatedCounts.notHelpfulCount,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to submit feedback.",
      },
      { status: 500 }
    );
  }
}
