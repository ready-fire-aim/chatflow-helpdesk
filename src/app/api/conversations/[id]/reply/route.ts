import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversations,
  mailboxes,
  messages,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox } from "@/lib/permissions";
import { emitDomainEvent } from "@/lib/events/outbox";
import { enqueueTenantJob } from "@/workers/boss";
import { scheduleInProcessOutboundDispatch } from "@/workers/email-outbound";
import { QUEUE_NAMES } from "@/workers/queues";
import { recordFirstResponseMet, recordStatusChange } from "@/lib/sla/lifecycle";
import { createCsatSurvey } from "@/lib/csat/service";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";
import { resolvePublicOrigin } from "@/lib/public-origin";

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

    const canReply = await canUserAccessMailbox(
      session.userId,
      orgId,
      conv.mailboxId,
      "reply"
    );

    if (!canReply) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions to reply." },
        { status: 403 }
      );
    }

    const [mailbox] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, conv.mailboxId))
      .limit(1);

    if (!mailbox) {
      return NextResponse.json(
        { error: "Associated mailbox not found." },
        { status: 404 }
      );
    }

    const body = await request.json();
    const rawBodyHtml = String(body.bodyHtml || "").trim();
    const bodyHtml = sanitizeEmailHtml(rawBodyHtml);
    const bodyText = String(
      body.bodyText || bodyHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
    ).trim();

    if (!bodyHtml && !bodyText) {
      return NextResponse.json(
        { error: "Reply body cannot be empty." },
        { status: 400 }
      );
    }

    const toEmails = Array.isArray(body.toEmails) && body.toEmails.length > 0
      ? body.toEmails
      : conv.customerEmail
      ? [conv.customerEmail]
      : [];

    const [agent] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    const fromName =
      mailbox.fromNameMode === "agent" && agent?.name
        ? `${agent.name} (${mailbox.name})`
        : mailbox.name;

    const rawScheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    const isScheduled = Boolean(
      rawScheduledAt &&
      !isNaN(rawScheduledAt.getTime()) &&
      rawScheduledAt.getTime() > Date.now() + 5000
    );
    const sendStatus = isScheduled ? "scheduled" : "queued_undo";
    const scheduledAt = isScheduled ? rawScheduledAt : null;
    const delaySeconds = isScheduled
      ? Math.max(15, Math.floor((rawScheduledAt!.getTime() - Date.now()) / 1000))
      : 15;

    // 1. Insert message with pending_send status (Undo window or Scheduled)
    const [newMsg] = await db
      .insert(messages)
      .values({
        organizationId: orgId,
        conversationId: conv.id,
        mailboxId: mailbox.id,
        type: "agent_reply",
        state: "pending_send",
        sendStatus,
        scheduledAt,
        senderUserId: session.userId,
        fromEmail: mailbox.email,
        fromName,
        toEmails,
        ccEmails: body.ccEmails || [],
        bccEmails: body.bccEmails || [],
        bodyHtml,
        bodyText,
        inReplyTo: conv.gmailThreadId ? `<${conv.gmailThreadId}@mail.gmail.com>` : null,
      })
      .returning();

    // 2. Link attachments if any
    if (Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0) {
      for (const attId of body.attachmentIds) {
        await db
          .update(attachments)
          .set({ messageId: newMsg.id })
          .where(eq(attachments.id, attId));
      }
    }

    // Phase 6: Update conversation metadata & apply status update (e.g. 'closed' on Send & Close)
    const now = new Date();
    const convUpdates: Partial<typeof conversations.$inferInsert> = {
      lastReplyAt: now,
      lastAgentReplyAt: now,
      lastReplyFrom: "user",
      customerWaitingSince: null,
      preview: bodyText.slice(0, 220),
      threadsCount: (conv.threadsCount || 0) + 1,
      hasAttachments:
        conv.hasAttachments ||
        Boolean(Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0),
      ccEmails: Array.isArray(body.ccEmails) ? body.ccEmails : conv.ccEmails || [],
      bccEmails: Array.isArray(body.bccEmails) ? body.bccEmails : conv.bccEmails || [],
      updatedAt: now,
    };

    if (!conv.firstReplyAt) {
      convUpdates.firstReplyAt = now;
    }

    // Honor mailbox.defaultAssigneeMode ('replying_if_unassigned' | 'replying_agent' | 'anyone')
    if (
      mailbox.defaultAssigneeMode === "replying_agent" ||
      (mailbox.defaultAssigneeMode !== "anyone" && !conv.assignedUserId)
    ) {
      convUpdates.assignedUserId = session.userId;
    }

    if (
      body.statusApplied &&
      ["open", "pending", "closed"].includes(body.statusApplied)
    ) {
      convUpdates.status = body.statusApplied;
      if (body.statusApplied === "closed") {
        convUpdates.closedAt = now;
        convUpdates.closedByUserId = session.userId;
        if (mailbox.csatEnabled && !conv.imported) {
          try {
            await createCsatSurvey({
              organizationId: orgId,
              conversationId: conv.id,
              mailboxId: conv.mailboxId,
              customerId: conv.customerId,
              assignedUserId: session.userId,
            });
          } catch (csatErr) {
            console.warn(`[csat] Failed to create survey for ${conv.id}:`, csatErr);
          }
        }
      } else if (body.statusApplied === "open") {
        convUpdates.closedAt = null;
        convUpdates.closedByUserId = null;
      }
    }

    await db
      .update(conversations)
      .set(convUpdates)
      .where(eq(conversations.id, conv.id));

    // Record SLA tracking update
    try {
      await recordFirstResponseMet(conv.id, orgId, now);
      if (convUpdates.status && convUpdates.status !== conv.status) {
        await recordStatusChange(conv.id, orgId, convUpdates.status, now);
      }
    } catch (slaErr) {
      console.warn(`[sla] Failed to record SLA on reply:`, slaErr);
    }

    const appOrigin = resolvePublicOrigin(request);

    // 3. Enqueue delayed background job in pg-boss
    const jobId = await enqueueTenantJob(
      QUEUE_NAMES.EMAIL_OUTBOUND,
      {
        organizationId: orgId,
        messageId: newMsg.id,
        conversationId: conv.id,
        mailboxId: mailbox.id,
        statusApplied: convUpdates.status || conv.status,
        appOrigin,
      },
      {
        startAfter: delaySeconds,
        expireInSeconds: Math.max(300, delaySeconds + 300),
      }
    );

    if (jobId) {
      await db
        .update(messages)
        .set({ scheduledJobId: jobId })
        .where(eq(messages.id, newMsg.id));
    }

    // In-process fallback dispatch (max 24h)
    if (delaySeconds <= 86400) {
      scheduleInProcessOutboundDispatch(
        {
          organizationId: orgId,
          messageId: newMsg.id,
          conversationId: conv.id,
          mailboxId: mailbox.id,
          statusApplied: convUpdates.status || conv.status,
          appOrigin,
        },
        (delaySeconds + 1) * 1000
      );
    }

    // 4. Emit real-time SSE event so sidebar folder counts & Traffic Cop update immediately
    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "conversation.reply_sent",
      conversationId: conv.id,
      mailboxId: mailbox.id,
      actorType: "user",
      actorId: session.userId,
      payload: {
        conversationId: conv.id,
        conversationNumber: conv.number,
        messageId: newMsg.id,
        statusApplied: convUpdates.status || conv.status,
      },
    });

    return NextResponse.json({
      ok: true,
      messageId: newMsg.id,
      scheduledJobId: jobId,
      undoWindowSeconds: isScheduled ? delaySeconds : 15,
      isScheduled,
      scheduledAt: scheduledAt?.toISOString() || null,
      conversationId: conv.id,
      statusApplied: convUpdates.status || conv.status,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create outbound reply.",
      },
      { status: 500 }
    );
  }
}

