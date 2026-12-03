import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticles } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { DEFAULT_ORG_ID } from "@/lib/kb/helpers";

export async function POST(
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
    const { id } = await context.params;

    const [updated] = await db
      .update(kbArticles)
      .set({
        linkedInConversationsCount: sql`${kbArticles.linkedInConversationsCount} + 1`,
      })
      .where(
        and(eq(kbArticles.id, id), eq(kbArticles.organizationId, orgId))
      )
      .returning({
        id: kbArticles.id,
        linkedInConversationsCount: kbArticles.linkedInConversationsCount,
      });

    if (!updated) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      linkedInConversationsCount: updated.linkedInConversationsCount,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to record article link.",
      },
      { status: 500 }
    );
  }
}
