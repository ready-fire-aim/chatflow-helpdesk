import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversationDrafts,
  conversationFollowers,
  conversations,
  conversationTags,
  customers,
  internalNotes,
  messages,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import { DOMAIN_EVENT_TYPES, emitDomainEvent } from "@/lib/events/outbox";
import { recordAuditLog } from "@/lib/audit";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: targetConversationId } = await context.params;
    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const body = await request.json();
    const sourceConversationIdRaw = body.sourceConversationId
      ? String(body.sourceConversationId).trim()
      : "";
    const sourceTicketNumber = body.sourceNumber
      ? parseInt(String(body.sourceNumber).replace(/^#/, ""), 10)
      : NaN;

    if (!sourceConversationIdRaw && isNaN(sourceTicketNumber)) {
      return NextResponse.json(
        {
          error:
            "Please provide either sourceConversationId or sourceNumber to merge.",
        },
        { status: 400 }
      );
    }

    const [target] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, targetConversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!target || target.state === "deleted") {
      return NextResponse.json(
        { error: "Target conversation not found." },
        { status: 404 }
      );
    }

    const [source] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          sourceConversationIdRaw
            ? eq(conversations.id, sourceConversationIdRaw)
            : eq(conversations.number, sourceTicketNumber)
        )
      )
      .limit(1);

    if (!source || source.state === "deleted") {
      return NextResponse.json(
        { error: "Source conversation to merge was not found." },
        { status: 404 }
      );
    }

    if (target.id === source.id) {
      return NextResponse.json(
        { error: "Cannot merge a conversation into itself." },
        { status: 400 }
      );
    }

    const [canMergeRole, canAccessTarget, canAccessSource] = await Promise.all([
      hasPermission(session.userId, orgId, "conversations.merge"),
      canUserAccessMailbox(session.userId, orgId, target.mailboxId, "reply"),
      canUserAccessMailbox(session.userId, orgId, source.mailboxId, "reply"),
    ]);

    if (!canMergeRole || !canAccessTarget || !canAccessSource) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions to merge conversations." },
        { status: 403 }
      );
    }

    const now = new Date();

    const result = await db.transaction(async (tx) => {
      // 1. Move messages from source to target (preserve chronological order, clear isFirst)
      await tx
        .update(messages)
        .set({
          conversationId: target.id,
          isFirst: false,
          updatedAt: now,
        })
        .where(
          and(
            eq(messages.organizationId, orgId),
            eq(messages.conversationId, source.id)
          )
        );

      // 2. Move attachments & internal notes
      await tx
        .update(attachments)
        .set({ conversationId: target.id })
        .where(
          and(
            eq(attachments.organizationId, orgId),
            eq(attachments.conversationId, source.id)
          )
        );

      await tx
        .update(internalNotes)
        .set({ conversationId: target.id, updatedAt: now })
        .where(
          and(
            eq(internalNotes.organizationId, orgId),
            eq(internalNotes.conversationId, source.id)
          )
        );

      // 3. Merge tags cleanly without duplicate violations
      const [targetTags, sourceTags] = await Promise.all([
        tx
          .select({ tagId: conversationTags.tagId })
          .from(conversationTags)
          .where(eq(conversationTags.conversationId, target.id)),
        tx
          .select()
          .from(conversationTags)
          .where(eq(conversationTags.conversationId, source.id)),
      ]);
      const existingTagIds = new Set(targetTags.map((t) => t.tagId));

      for (const st of sourceTags) {
        if (!existingTagIds.has(st.tagId)) {
          await tx
            .insert(conversationTags)
            .values({
              organizationId: orgId,
              conversationId: target.id,
              tagId: st.tagId,
              addedByUserId: st.addedByUserId || session.userId,
            })
            .onConflictDoNothing();
          existingTagIds.add(st.tagId);
        }
      }
      await tx
        .delete(conversationTags)
        .where(eq(conversationTags.conversationId, source.id));

      // 4. Merge followers without duplicates
      const [targetFollowers, sourceFollowers] = await Promise.all([
        tx
          .select({ userId: conversationFollowers.userId })
          .from(conversationFollowers)
          .where(eq(conversationFollowers.conversationId, target.id)),
        tx
          .select()
          .from(conversationFollowers)
          .where(eq(conversationFollowers.conversationId, source.id)),
      ]);
      const existingFollowerIds = new Set(targetFollowers.map((f) => f.userId));

      for (const sf of sourceFollowers) {
        if (!existingFollowerIds.has(sf.userId)) {
          await tx
            .insert(conversationFollowers)
            .values({
              organizationId: orgId,
              conversationId: target.id,
              userId: sf.userId,
            })
            .onConflictDoNothing();
          existingFollowerIds.add(sf.userId);
        }
      }
      await tx
        .delete(conversationFollowers)
        .where(eq(conversationFollowers.conversationId, source.id));

      // Clear any leftover drafts on source
      await tx
        .delete(conversationDrafts)
        .where(eq(conversationDrafts.conversationId, source.id));

      // 5. Insert audit timeline line items on both target & source
      await tx.insert(messages).values({
        organizationId: orgId,
        conversationId: target.id,
        mailboxId: target.mailboxId,
        type: "line_item",
        actionType: "conversation_merged",
        actionData: {
          mergedFromConversationId: source.id,
          mergedFromNumber: source.number,
          mergedFromSubject: source.subject,
          byUserId: session.userId,
        },
        bodyText: `Merged conversation #${source.number} ("${
          source.subject || "(No Subject)"
        }") into this ticket`,
        senderUserId: session.userId,
      });

      await tx.insert(messages).values({
        organizationId: orgId,
        conversationId: source.id,
        mailboxId: source.mailboxId,
        type: "line_item",
        actionType: "conversation_merged_into",
        actionData: {
          mergedIntoConversationId: target.id,
          mergedIntoNumber: target.number,
          byUserId: session.userId,
        },
        bodyText: `Merged into conversation #${target.number}`,
        senderUserId: session.userId,
      });

      // 6. Recalculate target counts & metadata
      const [msgCountRow] = await tx
        .select({ value: count() })
        .from(messages)
        .where(eq(messages.conversationId, target.id));

      const mergedCc = Array.from(
        new Set([...(target.ccEmails || []), ...(source.ccEmails || [])])
      );
      const mergedBcc = Array.from(
        new Set([...(target.bccEmails || []), ...(source.bccEmails || [])])
      );

      const latestReplyAt =
        source.lastReplyAt &&
        (!target.lastReplyAt || source.lastReplyAt > target.lastReplyAt)
          ? source.lastReplyAt
          : target.lastReplyAt;

      const [updatedTarget] = await tx
        .update(conversations)
        .set({
          threadsCount: Number(msgCountRow?.value || target.threadsCount || 1),
          hasAttachments: target.hasAttachments || source.hasAttachments,
          ccEmails: mergedCc,
          bccEmails: mergedBcc,
          lastReplyAt: latestReplyAt,
          updatedAt: now,
        })
        .where(eq(conversations.id, target.id))
        .returning();

      // 7. Archive & close source conversation
      await tx
        .update(conversations)
        .set({
          status: "closed",
          state: "deleted",
          closedAt: now,
          closedByUserId: session.userId,
          updatedAt: now,
        })
        .where(eq(conversations.id, source.id));

      // Adjust customer open count if source was still open/pending
      if (
        source.customerId &&
        (source.status === "open" || source.status === "pending")
      ) {
        await tx
          .update(customers)
          .set({
            openConversationsCount: sql`MAX(0, ${customers.openConversationsCount} - 1)`,
            updatedAt: now,
          })
          .where(eq(customers.id, source.customerId));
      }

      // 8. Emit domain event
      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: DOMAIN_EVENT_TYPES.CONVERSATION_MERGED,
        conversationId: target.id,
        mailboxId: target.mailboxId,
        actorType: "user",
        actorId: session.userId,
        payload: {
          targetConversationId: target.id,
          targetNumber: target.number,
          sourceConversationId: source.id,
          sourceNumber: source.number,
        },
      });

      return updatedTarget;
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "conversation.merged",
      entityType: "conversation",
      entityId: target.id,
      metadata: {
        targetNumber: target.number,
        sourceConversationId: source.id,
        sourceNumber: source.number,
      },
    });

    return NextResponse.json({
      ok: true,
      targetConversation: result,
      mergedSourceNumber: source.number,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to merge conversations.",
      },
      { status: 500 }
    );
  }
}

