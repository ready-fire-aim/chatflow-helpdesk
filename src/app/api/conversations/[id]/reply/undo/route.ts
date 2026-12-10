import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversationDrafts,
  conversations,
  messages,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { emitDomainEvent } from "@/lib/events/outbox";
import { cancelTenantJob } from "@/workers/boss";
import { QUEUE_NAMES } from "@/workers/queues";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const { id: conversationId } = await context.params;
    const body = await request.json();
    const messageId = String(body.messageId || "").trim();

    if (!messageId) {
      return NextResponse.json(
        { error: "messageId is required." },
        { status: 400 }
      );
    }

    const [msg] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, orgId)
        )
      )
      .limit(1);

    if (!msg) {
      return NextResponse.json(
        { error: "Message not found." },
        { status: 404 }
      );
    }

    if (msg.state !== "pending_send") {
      return NextResponse.json(
        {
          error: "Undo window has already expired or message was already sent.",
          currentState: msg.state,
        },
        { status: 400 }
      );
    }

    // 1. Cancel background job in pg-boss
    if (msg.scheduledJobId) {
      await cancelTenantJob(QUEUE_NAMES.EMAIL_OUTBOUND, msg.scheduledJobId);
    }

    // 2. Collect attached file IDs so they remain linked to the restored draft
    const linkedAtts = await db
      .select({ id: attachments.id })
      .from(attachments)
      .where(eq(attachments.messageId, msg.id));

    await db
      .update(attachments)
      .set({ messageId: null })
      .where(eq(attachments.messageId, msg.id));

    // 3. Restore message content into conversation_drafts for this agent
    await db
      .insert(conversationDrafts)
      .values({
        organizationId: orgId,
        conversationId,
        userId: session.userId,
        draftType: "reply",
        toEmails: msg.toEmails || [],
        ccEmails: msg.ccEmails || [],
        bccEmails: msg.bccEmails || [],
        bodyHtml: msg.bodyHtml || "",
        attachmentIds: linkedAtts.map((a) => a.id),
      })
      .onConflictDoUpdate({
        target: [conversationDrafts.conversationId, conversationDrafts.userId],
        set: {
          draftType: "reply",
          toEmails: msg.toEmails || [],
          ccEmails: msg.ccEmails || [],
          bccEmails: msg.bccEmails || [],
          bodyHtml: msg.bodyHtml || "",
          attachmentIds: linkedAtts.map((a) => a.id),
          updatedAt: new Date(),
        },
      });

    // 4. Delete the cancelled pending_send message row from the thread timeline
    await db.delete(messages).where(eq(messages.id, msg.id));

    // 5. Revert conversation status to 'open' if it was closed on send, and adjust threadsCount
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    if (conv) {
      const [prevMsg] = await db
        .select({
          type: messages.type,
          createdAt: messages.createdAt,
          bodyText: messages.bodyText,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, orgId),
            eq(messages.conversationId, conv.id),
            eq(messages.state, "published"),
            inArray(messages.type, ["customer", "agent_reply"])
          )
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      const revertUpdates: Partial<typeof conversations.$inferInsert> = {
        threadsCount: Math.max(1, (conv.threadsCount || 1) - 1),
        updatedAt: new Date(),
      };
      if (prevMsg) {
        revertUpdates.lastReplyAt = prevMsg.createdAt;
        revertUpdates.preview = (prevMsg.bodyText || "").slice(0, 220);
        if (prevMsg.type === "customer") {
          revertUpdates.lastReplyFrom = "customer";
          revertUpdates.customerWaitingSince = prevMsg.createdAt;
        } else {
          revertUpdates.lastReplyFrom = "user";
          revertUpdates.lastAgentReplyAt = prevMsg.createdAt;
          revertUpdates.customerWaitingSince = null;
        }
      } else {
        revertUpdates.lastReplyFrom = null;
        revertUpdates.customerWaitingSince = null;
      }
      if (conv.status === "closed") {
        revertUpdates.status = "open";
        revertUpdates.closedAt = null;
        revertUpdates.closedByUserId = null;
      }
      await db
        .update(conversations)
        .set(revertUpdates)
        .where(eq(conversations.id, conv.id));

      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "conversation.updated",
        conversationId: conv.id,
        mailboxId: conv.mailboxId,
        actorType: "user",
        actorId: session.userId,
        payload: {
          conversationId: conv.id,
          undoneMessageId: msg.id,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      undone: true,
      messageId: msg.id,
      draft: {
        bodyHtml: msg.bodyHtml || "",
        bodyText: msg.bodyText || "",
        ccEmails: msg.ccEmails || [],
        bccEmails: msg.bccEmails || [],
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to undo reply send.",
      },
      { status: 500 }
    );
  }
}
