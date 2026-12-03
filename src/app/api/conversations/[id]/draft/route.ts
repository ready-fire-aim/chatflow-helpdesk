import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt, ne } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversationDrafts, conversations, users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    // 1. Current user's draft
    const [draft] = await db
      .select()
      .from(conversationDrafts)
      .where(
        and(
          eq(conversationDrafts.organizationId, orgId),
          eq(conversationDrafts.conversationId, conversationId),
          eq(conversationDrafts.userId, session.userId)
        )
      )
      .limit(1);

    // 2. Active drafts by other teammates on this ticket updated in the last 24 hours
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const otherDraftRows = await db
      .select({
        id: conversationDrafts.id,
        userId: conversationDrafts.userId,
        userName: users.name,
        userEmail: users.email,
        userImage: users.image,
        draftType: conversationDrafts.draftType,
        version: conversationDrafts.version,
        updatedAt: conversationDrafts.updatedAt,
      })
      .from(conversationDrafts)
      .leftJoin(users, eq(conversationDrafts.userId, users.id))
      .where(
        and(
          eq(conversationDrafts.organizationId, orgId),
          eq(conversationDrafts.conversationId, conversationId),
          ne(conversationDrafts.userId, session.userId),
          gt(conversationDrafts.updatedAt, since24h)
        )
      );

    return NextResponse.json({
      draft: draft || null,
      activeOtherDrafts: otherDraftRows || [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load draft." },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    // Verify conversation exists in tenant
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!conv) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }

    const body = await request.json();
    const bodyHtml = String(body.bodyHtml || "");
    const draftType = body.draftType === "note" ? "note" : "reply";
    const toEmails: string[] = Array.isArray(body.toEmails) ? body.toEmails : [];
    const ccEmails: string[] = Array.isArray(body.ccEmails) ? body.ccEmails : [];
    const bccEmails: string[] = Array.isArray(body.bccEmails) ? body.bccEmails : [];
    const attachmentIds: string[] = Array.isArray(body.attachmentIds) ? body.attachmentIds : [];
    const expectedVersion: number | undefined =
      typeof body.expectedVersion === "number" ? body.expectedVersion : undefined;
    const forceOverwrite: boolean = Boolean(body.forceOverwrite);

    // Check if draft already exists
    const [existing] = await db
      .select()
      .from(conversationDrafts)
      .where(
        and(
          eq(conversationDrafts.organizationId, orgId),
          eq(conversationDrafts.conversationId, conversationId),
          eq(conversationDrafts.userId, session.userId)
        )
      )
      .limit(1);

    // Optimistic Concurrency Check: If client is behind server version and didn't force overwrite
    if (
      existing &&
      expectedVersion !== undefined &&
      existing.version > expectedVersion &&
      !forceOverwrite
    ) {
      return NextResponse.json(
        {
          error: "Draft was updated in another session.",
          conflict: true,
          serverVersion: existing.version,
          serverDraft: existing,
        },
        { status: 409 }
      );
    }

    let savedDraft;
    if (existing) {
      const [updated] = await db
        .update(conversationDrafts)
        .set({
          draftType,
          toEmails,
          ccEmails,
          bccEmails,
          bodyHtml,
          attachmentIds,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(conversationDrafts.id, existing.id))
        .returning();
      savedDraft = updated;
    } else {
      const [inserted] = await db
        .insert(conversationDrafts)
        .values({
          organizationId: orgId,
          conversationId,
          userId: session.userId,
          draftType,
          toEmails,
          ccEmails,
          bccEmails,
          bodyHtml,
          attachmentIds,
          version: 1,
        })
        .returning();
      savedDraft = inserted;
    }

    return NextResponse.json({ ok: true, draft: savedDraft });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to save draft." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    await db
      .delete(conversationDrafts)
      .where(
        and(
          eq(conversationDrafts.organizationId, orgId),
          eq(conversationDrafts.conversationId, conversationId),
          eq(conversationDrafts.userId, session.userId)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to discard draft." },
      { status: 500 }
    );
  }
}
