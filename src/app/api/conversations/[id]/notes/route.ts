import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversations, internalNotes, messages } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import { emitDomainEvent } from "@/lib/events/outbox";
import { processNotificationDispatchJob } from "@/workers/notifications";
import { sanitizePlainOrKbHtml } from "@/lib/security/sanitize-html";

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

    const [conv] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    const [canAccess, canNote] = await Promise.all([
      canUserAccessMailbox(session.userId, orgId, conv.mailboxId, "reply"),
      hasPermission(session.userId, orgId, "conversations.note"),
    ]);

    if (!canAccess || !canNote) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions to add internal notes." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const rawBodyHtml = String(body.bodyHtml || "").trim();
    const bodyHtml = sanitizePlainOrKbHtml(rawBodyHtml);
    const bodyText = String(
      body.bodyText || bodyHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
    ).trim();

    if (!bodyHtml && !bodyText) {
      return NextResponse.json(
        { error: "Note content cannot be empty." },
        { status: 400 }
      );
    }

    // 1. Insert message row of type internal_note
    const [noteMsg] = await db
      .insert(messages)
      .values({
        organizationId: orgId,
        conversationId: conv.id,
        mailboxId: conv.mailboxId,
        type: "internal_note",
        state: "published",
        bodyHtml,
        bodyText,
        senderUserId: session.userId,
      })
      .returning();

    // 2. Insert into dedicated internal_notes table
    await db.insert(internalNotes).values({
      organizationId: orgId,
      conversationId: conv.id,
      messageId: noteMsg.id,
      authorUserId: session.userId,
      bodyHtml,
      bodyText,
    });

    // Extract @mentioned teammate IDs from #mention:<uuid> links inside note HTML
    const mentionMatches = Array.from(
      bodyHtml.matchAll(/#mention:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)
    ).map((m) => m[1]);
    const extraMentions = Array.isArray(body.mentionedUserIds)
      ? body.mentionedUserIds.map((id: unknown) => String(id))
      : [];
    const mentionedUserIds = Array.from(
      new Set([...mentionMatches, ...extraMentions])
    ).filter(Boolean);

    // 3. Emit domain event
    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "note.added",
      conversationId: conv.id,
      mailboxId: conv.mailboxId,
      actorType: "user",
      actorId: session.userId,
      payload: {
        conversationId: conv.id,
        conversationNumber: conv.number,
        messageId: noteMsg.id,
        preview: bodyText.slice(0, 120),
        mentionedUserIds,
      },
    });

    // In-process notification dispatch fallback for mentioned teammates / followers
    void processNotificationDispatchJob({
      organizationId: orgId,
      eventType: "note.added",
      conversationId: conv.id,
      conversationNumber: conv.number,
      mailboxId: conv.mailboxId,
      preview: bodyText.slice(0, 120),
      actorId: session.userId,
      mentionedUserIds,
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      note: noteMsg,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to add internal note.",
      },
      { status: 500 }
    );
  }
}

